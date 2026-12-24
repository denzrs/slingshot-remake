//! The lobby and its rooms: who is in which room, and what each client may do there.
//!
//! `RoomManager` owns the rooms and who sits in them; `Connections` owns the sockets. The handlers
//! are split by what they change: the lobby list, a room's roster, its settings, its CPU seats and
//! the running game.

mod chat;
mod connections;
pub use connections::DEFAULT_DB_REQUESTS_PER_MINUTE;
#[cfg(test)]
pub use connections::MAX_PASSWORD_ATTEMPTS;
mod cpu;
mod game;
mod guards;
mod lobby;
mod model;
mod relay;
pub use relay::{Forward, RelaySlot};
mod roster;
mod settings;
mod simulate;
mod spectate;
#[cfg(test)]
mod tests;

#[cfg(test)]
mod cosmetics_tests;
mod tournament;
#[cfg(test)]
mod tournament_tests;

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Arc;

use serde_json::{json, Value};

use crate::auth::Hashed;
use crate::codec::{Frame, Outbound, OutboundPool};
use crate::command::{CreateRoom, JoinRoom, RoomCommand};
use crate::leaderboard::Board;
use crate::pass::{Pass, PassKeys, Refusal};
use crate::stats::{Overview, Stats};

use connections::Connections;
use model::*;

pub struct RoomManager {
    rooms: HashMap<String, Room>,
    next_room_order: u64,
    memberships: HashMap<u64, Membership>,
    /// Connections in the stands. They hold no seat, so they are not in `memberships`: everything
    /// that acts on a seat treats them as outsiders.
    watching: HashMap<u64, Watching>,
    net: Connections,
    /// When each connection last renamed itself, so a rename cannot be repeated at the connection's message rate.
    last_rename: HashMap<u64, std::time::Instant>,
    /// Minimum time between two renames on one connection (`RENAME_COOLDOWN` by default).
    rename_cooldown: std::time::Duration,
    /// Where the host's round reports go; none in the tests that have no business writing files.
    stats: Option<Arc<Stats>>,
    /// The room list goes out at most once per `lobby_interval`; see `broadcast_lobby`.
    lobby: LobbyThrottle,
    /// Connections in a room that asked for the room list there, with the room they asked in: they are sent every change
    /// of the list as a connection outside a room is, until `lobby_stop`, or until they leave that room.
    lobby_followers: HashMap<u64, String>,
    /// Each room's relay for the host's state frames; see `relay`.
    wires: HashMap<String, relay::Wire>,
    /// Which room each seat token belongs to, so `resume` need not look through every room.
    tokens: HashMap<String, String>,
    tournaments: tournament::Tournaments,
    /// A dev relay lets pretend players in; see `with_bots`.
    bots_allowed: bool,
    /// The pretend players connected now, with the level their seat is played at.
    bots: HashMap<u64, crate::wire::CpuLevel>,
    /// The most seats a room may have here (the operator's `MAX_SEATS`); sent with the room list.
    seat_limit: usize,
    /// The most seats of a room opened without a pass (`OPEN_SEATS`); none is the same as `seat_limit`.
    open_seats: Option<usize>,
    /// Whose passes raise a connection's limit; none, and the relay takes no passes.
    pass_keys: PassKeys,
}

/// The shortest time between two room-list broadcasts on the relay (`LOBBY_INTERVAL` in the tests'
/// absence). Every change in the lobby is a broadcast to everyone in it, so churning rooms could
/// otherwise send the whole list as fast as messages arrive.
pub const LOBBY_INTERVAL: std::time::Duration = std::time::Duration::from_millis(250);

#[derive(Default)]
struct LobbyThrottle {
    interval: std::time::Duration,
    last_sent: Option<std::time::Instant>,
    /// Something changed since the last broadcast, which still has to go out.
    pending: bool,
}

/// The shortest time between two renames of one connection.
const RENAME_COOLDOWN: std::time::Duration = std::time::Duration::from_secs(1);

impl RoomManager {
    pub fn new() -> Self {
        Self {
            rooms: HashMap::new(),
            next_room_order: 0,
            memberships: HashMap::new(),
            watching: HashMap::new(),
            net: Connections::default(),
            last_rename: HashMap::new(),
            rename_cooldown: RENAME_COOLDOWN,
            stats: None,
            // Unthrottled unless asked for: the tests read every broadcast as it happens.
            lobby: LobbyThrottle::default(),
            lobby_followers: HashMap::new(),
            wires: HashMap::new(),
            tokens: HashMap::new(),
            tournaments: tournament::Tournaments::default(),
            bots_allowed: false,
            bots: HashMap::new(),
            seat_limit: crate::config::DEFAULT_SEATS,
            open_seats: None,
            pass_keys: PassKeys::default(),
        }
    }

    /// The most seats a room may have here.
    pub fn seat_limit(&self) -> usize {
        self.seat_limit
    }

    /// Sets the most seats a room may have, from 2 to `SEAT_CEILING`.
    pub fn with_seat_limit(mut self, limit: usize) -> Self {
        self.seat_limit = limit.clamp(2, crate::config::SEAT_CEILING);
        self
    }

    /// Sets the most seats of a room opened without a pass; kept from 2 to the seat limit.
    pub fn with_open_seats(mut self, seats: usize) -> Self {
        self.open_seats = Some(seats);
        self
    }

    pub fn with_pass_keys(mut self, keys: PassKeys) -> Self {
        self.pass_keys = keys;
        self
    }

    /// The most seats of a room opened without a pass.
    fn open_seats(&self) -> usize {
        self.open_seats
            .map_or(self.seat_limit, |seats| seats.clamp(2, self.seat_limit))
    }

    /// The most seats a pass lets its bearer open: never more than the relay seats, never fewer than without one.
    fn seats_of_pass(&self, pass: &Pass) -> usize {
        usize::try_from(pass.max_seats)
            .unwrap_or(usize::MAX)
            .clamp(self.open_seats(), self.seat_limit)
    }

    /// The most seats a room this connection opens at `now` (unix seconds) may have.
    fn seats_for(&self, conn: u64, now: u64) -> usize {
        self.net
            .pass(conn)
            .filter(|pass| !pass.is_expired(now))
            .map_or(self.open_seats(), |pass| self.seats_of_pass(&pass))
    }

    /// A connection shows its pass. The new one takes the place of the one before, also when it is refused. The text is
    /// read here and dropped: only what it says is kept, and only as long as the connection lasts.
    fn show_pass(&mut self, conn: u64, pass: Option<&str>) {
        if self.pass_keys.is_empty() || !self.net.allow_pass(conn) {
            return;
        }
        let checked = pass
            .ok_or(Refusal::Invalid)
            .and_then(|pass| self.pass_keys.check(pass, crate::pass::now()));
        self.net.set_pass(conn, checked.ok());
        let answer = match checked {
            Ok(pass) => json!({ "type": "pass", "maxSeats": self.seats_of_pass(&pass) }),
            Err(refusal) => json!({ "type": "pass_refused", "reason": refusal.as_str() }),
        };
        self.send_value(conn, &answer);
    }

    /// Send the room list at most once per `interval`, the last change always included.
    pub fn with_lobby_interval(mut self, interval: std::time::Duration) -> Self {
        self.lobby.interval = interval;
        self
    }

    /// Shortest allowed interval between two renames of one connection.
    pub fn with_rename_cooldown(mut self, cooldown: std::time::Duration) -> Self {
        self.rename_cooldown = cooldown;
        self
    }

    pub fn with_stats(mut self, stats: Arc<Stats>) -> Self {
        self.stats = Some(stats);
        self
    }

    /// Bound what all the outbound queues hold together. Set before the first connection.
    pub fn with_outbound_pool(mut self, pool: OutboundPool) -> Self {
        self.net = Connections::with_pool(pool);
        self
    }

    pub fn connect(
        &mut self,
        conn: u64,
        ip: IpAddr,
        tx: Outbound,
        slow: tokio::sync::watch::Sender<bool>,
    ) {
        self.net.open(conn, ip, tx, slow);
        self.send_lobby(conn);
    }

    pub fn disconnect(&mut self, conn: u64) {
        let before = self.room_of(conn);
        let from = self.net.peer_ip(conn);
        self.net.close(conn);
        self.last_rename.remove(&conn);
        self.lobby_followers.remove(&conn);
        self.bots.remove(&conn);
        self.tournament_disconnect(conn);
        // A dropped connection in a running game keeps its seat for a while: it may come back.
        if !self.hold_seat(conn, from) {
            self.remove_from_room(conn, "A player disconnected");
        }
        self.resync(before, conn);
        self.sync_tournament_rooms(std::time::Instant::now());
    }

    /// Where a connection's state frames go; the connection's task holds on to it.
    pub fn relay_slot(&self, conn: u64) -> Option<Arc<RelaySlot>> {
        self.net.relay_slot(conn)
    }

    /// The room a connection is in, in a seat or in the stands.
    fn room_of(&self, conn: u64) -> Option<String> {
        self.memberships
            .get(&conn)
            .map(|m| m.room_id.clone())
            .or_else(|| self.watching.get(&conn).map(|w| w.room_id.clone()))
    }

    /// Bring the rooms a step may have changed up to date with their relays: the room the connection
    /// was in before the step, and the one it is in now. A step only ever changes those.
    fn resync(&mut self, before: Option<String>, conn: u64) {
        let after = self.room_of(conn);
        if let Some(room) = &before {
            self.sync_room(room);
        }
        if let Some(room) = after.filter(|room| before.as_ref() != Some(room)) {
            self.sync_room(&room);
        }
    }

    /// Tells a client that used a cosmetic of an extension it did not say it has; true when it did.
    fn refuses_cosmetics(
        &mut self,
        conn: u64,
        used: &[(crate::cosmetics::Kind, &'static str)],
    ) -> bool {
        match self.net.unclaimed_cosmetic(conn, used) {
            Some(kind) => {
                self.error(conn, kind.refusal());
                true
            }
            None => false,
        }
    }

    pub fn create_room(&mut self, conn: u64, create: CreateRoom, prehashed: Option<Hashed>) {
        if self.refuses_cosmetics(conn, &create.extension_cosmetics()) {
            return;
        }
        let before = self.room_of(conn);
        self.open_room(conn, create, prehashed);
        self.resync(before, conn);
    }

    pub fn join_room(&mut self, conn: u64, join: JoinRoom, preverified: Option<bool>) {
        if self.refuses_cosmetics(conn, &join.extension_cosmetics()) {
            return;
        }
        let before = self.room_of(conn);
        self.enter_room(conn, join, preverified);
        self.resync(before, conn);
    }

    /// Prune expired password and scrypt timestamps without disturbing active lockouts.
    pub fn sweep(&mut self) {
        self.net.sweep();
    }

    pub fn scrypt_budget_available(&mut self, conn: u64) -> bool {
        self.net.scrypt_budget_available(conn)
    }

    pub fn can_create_room(&self, conn: u64) -> bool {
        self.net.is_connected(conn) && !self.is_placed(conn)
    }

    /// Whether a connection already sits in a room, in a seat or in the stands.
    pub(super) fn is_placed(&self, conn: u64) -> bool {
        self.memberships.contains_key(&conn) || self.watching.contains_key(&conn)
    }

    pub fn password_attempts_exhausted(&mut self, conn: u64) -> bool {
        self.net.password_attempts_exhausted(conn)
    }

    pub fn allow_room_password_check(&mut self, room_id: &str) -> bool {
        self.net.allow_room_password_check(room_id)
    }

    /// A dev relay's pretend players: a connection that asks with `?bot=<level>` counts as a person everywhere a
    /// person is wanted (joining, ready, a team's person in a tournament match), but its seat goes into the game as a
    /// CPU of that level, so the host plays it. Only for testing online play alone; a public relay never lets them in.
    pub fn with_bots(mut self) -> Self {
        self.bots_allowed = true;
        self
    }

    /// A connection says it is a pretend player; ignored unless the relay lets them in.
    pub fn mark_bot(&mut self, conn: u64, level: crate::wire::CpuLevel) {
        if self.bots_allowed && self.net.is_connected(conn) {
            self.bots.insert(conn, level);
        }
    }

    /// The level a seat is played at in the game: its CPU's, or its pretend player's.
    fn played_level(&self, player: &Player) -> Option<crate::wire::CpuLevel> {
        player
            .cpu
            .or_else(|| player.conn.and_then(|conn| self.bots.get(&conn).copied()))
    }

    /// How many database requests one client may make per minute.
    pub fn with_db_requests_per_minute(mut self, requests: usize) -> Self {
        self.net.set_db_requests_per_minute(requests);
        self
    }

    pub fn allow_db_request(&mut self, conn: u64) -> bool {
        self.net.allow_db_request(conn)
    }

    pub fn join_password_salt(&self, conn: u64, room_id: &str, spectate: bool) -> Option<Hashed> {
        if !self.net.is_connected(conn) || self.is_placed(conn) {
            return None;
        }
        let room = self.rooms.get(room_id)?;
        // The stands of a waiting room take a password like a seat does; a running game has none.
        if room.status != RoomStatus::Waiting || (!spectate && !can_take_human(room)) {
            return None;
        }
        room.password.clone()
    }

    /// Read a raw message and carry it out, for the tests that speak the wire format.
    #[cfg(test)]
    pub fn handle(&mut self, conn: u64, message: &Value) {
        self.dispatch(conn, RoomCommand::parse(message));
    }

    /// Carry out a command. Password work and the daily board are done first, by the router.
    pub fn dispatch(&mut self, conn: u64, command: RoomCommand<'_>) {
        if !self.net.is_connected(conn) {
            return;
        }
        // A symbol, emblem or colour of an extension is let in only from a client that said it has it.
        if self.refuses_cosmetics(conn, &command.extension_cosmetics()) {
            return;
        }
        let before = self.room_of(conn);
        let concerns_tournament = self.concerns_tournament(conn, before.as_deref());
        self.carry_out(conn, command);
        self.resync(before, conn);
        // A match's room changes only by what its members do, or by what is said to the tournament.
        if concerns_tournament || self.concerns_tournament(conn, self.room_of(conn).as_deref()) {
            self.sync_tournament_rooms(std::time::Instant::now());
        }
    }

    fn carry_out(&mut self, conn: u64, command: RoomCommand<'_>) {
        // A tournament match plays the setup its tournament gave it; its host may still fill free seats with CPUs.
        let changes_setup = matches!(
            command,
            RoomCommand::SetRules { .. }
                | RoomCommand::SetRoom(_)
                | RoomCommand::SetMode(_)
                | RoomCommand::SetTeam(_)
                | RoomCommand::ResetTeams
        );
        if changes_setup && self.in_match_room(conn) {
            self.error(conn, tournament::KEEPS_ITS_SETUP);
            return;
        }
        match command {
            RoomCommand::Malformed => self.error(conn, "Malformed message"),
            RoomCommand::Unknown(other) => {
                self.error(conn, &format!("Unknown message type: {other}"))
            }
            // Every change is sent anyway: a client asking over and over is only refused the copies.
            RoomCommand::Pass(pass) => self.show_pass(conn, pass),
            RoomCommand::Lobby => {
                if self.net.allow_lobby_request(conn) {
                    self.answer_lobby_request(conn);
                }
            }
            RoomCommand::LobbyStop => self.stop_lobby(conn),
            RoomCommand::CreateRoom(create) => self.create_room(conn, create, None),
            RoomCommand::JoinRoom(join) => self.join_room(conn, join, None),
            RoomCommand::Ready(ready) => self.set_ready(conn, ready),
            RoomCommand::SetRules { rules, game_mode } => self.set_rules(conn, rules, game_mode),
            RoomCommand::SetRoom(look) => self.set_room(conn, look),
            RoomCommand::SetMode(mode) => self.set_mode(conn, mode),
            RoomCommand::SetAvatar(avatar) => self.set_avatar(conn, avatar),
            RoomCommand::SetBadge(badge) => self.set_badge(conn, badge),
            RoomCommand::SetName(name) => self.set_name(conn, name),
            RoomCommand::SetTeam(team) => self.set_team(conn, team),
            RoomCommand::ResetTeams => self.reset_teams(conn),
            RoomCommand::AddCpu { level, team } => self.add_cpu(conn, level, team),
            RoomCommand::SetCpu { seat, level, team } => self.set_cpu(conn, seat, level, team),
            RoomCommand::RemoveCpu { seat } => self.remove_cpu(conn, seat),
            RoomCommand::StartGame => self.start_game(conn),
            RoomCommand::EndGame => self.end_game(conn),
            RoomCommand::Rematch(seed) => self.rematch(conn, seed),
            RoomCommand::Input(input) => self.relay_input(conn, input),
            RoomCommand::Secret(value) => self.relay_secret(conn, value),
            RoomCommand::Chat(text) => self.chat(conn, text),
            RoomCommand::CpuChat { seat, text } => self.cpu_chat(conn, seat, text),
            RoomCommand::RoundStats(report) => self.report_round(conn, *report),
            RoomCommand::TurnStats(report) => self.report_turn(conn, report),
            RoomCommand::SeatStats(report) => self.report_seat(conn, report),
            RoomCommand::LeaveRoom => self.leave_room(conn),
            RoomCommand::Resume(token) => self.resume(conn, token),
            RoomCommand::Tournament(command) => self.tournament_command(conn, command),
        }
    }

    /// Where a connection came from. The board itself is reached from the async dispatch, which can
    /// await it; the room dispatch cannot.
    pub fn peer_ip(&self, conn: u64) -> Option<IpAddr> {
        self.net.peer_ip(conn)
    }

    /// Who a connection counts as for the abuse limits: its client, and its browser if it said.
    pub fn who(&self, conn: u64) -> Option<crate::admission::Who> {
        self.net.who(conn)
    }

    pub fn set_power_ups(&mut self, conn: u64, names: &[String]) {
        self.net.set_power_ups(conn, names);
    }

    pub fn set_anomalies(&mut self, conn: u64, names: &[String]) {
        self.net.set_anomalies(conn, names);
    }

    /// What a client says it has of the rules the relay was told about.
    pub fn set_extra_rules(&mut self, conn: u64, names: &[String]) {
        self.net.set_extra_rules(conn, names);
    }

    /// What a client says it has of the extras of extensions the relay was told about.
    pub fn set_bonuses(&mut self, conn: u64, names: &[String]) {
        self.net.set_bonuses(conn, names);
    }

    /// What a client says it has of the planet styles and sun kinds the relay was told about.
    pub fn set_worlds(&mut self, conn: u64, lists: &[Vec<String>; 2]) {
        self.net.set_worlds(conn, lists);
    }

    /// What a client says it has of the game modes the relay was told about.
    /// What a client says it has of the cosmetics of extensions (avatars, emblems, room symbols and colours, badges).
    pub fn set_cosmetics(&mut self, conn: u64, lists: &[Vec<String>; crate::cosmetics::COUNT]) {
        self.net.set_cosmetics(conn, lists);
    }

    pub fn set_game_modes(&mut self, conn: u64, names: &[String]) {
        self.net.set_game_modes(conn, names);
    }

    /// What a client says it can keep secret of the game modes the relay was told about (set after `set_game_modes`).
    pub fn set_secret_modes(&mut self, conn: u64, names: &[String]) {
        self.net.set_secret_modes(conn, names);
    }

    pub fn set_browser(&mut self, conn: u64, browser: crate::admission::BrowserId) {
        self.net.set_browser(conn, browser);
    }

    /// One day's board as it goes on the wire: the top runs, and the caller's own run if it posted one.
    pub fn daily_board(&mut self, conn: u64, day: &str, board: &Board) {
        fn entry(e: &crate::leaderboard::Entry) -> Value {
            json!({ "rank": e.rank, "name": e.name, "score": e.score })
        }
        self.send_value(
            conn,
            &json!({
                "type": "daily_board",
                "day": day,
                "entries": board.entries.iter().map(entry).collect::<Vec<_>>(),
                "you": board.you.as_ref().map(entry),
                "shot": board.shot.as_ref().map(|s| {
                    let mut value = json!({
                    "name": s.name, "points": s.shot.points, "sector": s.shot.sector, "down": s.shot.down,
                    "attempt": s.shot.attempt, "left": s.shot.left, "angle": s.shot.angle, "power": s.shot.power,
                    "trail": s.shot.trail,
                    });
                    if !s.shot.terrain.is_empty() { value["terrain"] = json!(s.shot.terrain); }
                    value
                }),
            }),
        );
    }

    /// The statistics, to await outside the room lock.
    pub fn stats(&self) -> Option<Arc<Stats>> {
        self.stats.clone()
    }

    /// The stats page's numbers as they go on the wire; `None` when the relay keeps no statistics.
    pub fn stats_overview(
        &mut self,
        conn: u64,
        overview: Option<(&Overview, &crate::stats::SharedFacts)>,
    ) {
        let value = match overview {
            None => {
                json!({ "type": "stats_overview", "enabled": false, "days": [], "localDays": [], "games": [], "betting": null, "facts": [], "localFacts": [] })
            }
            Some((overview, facts)) => json!({
                "type": "stats_overview",
                "enabled": true,
                "betting": overview.betting.as_ref().map(|b| json!({
                    "shotTips": b.shot_tips, "shotRight": b.shot_right,
                    "roundTips": b.round_tips, "roundRight": b.round_right,
                    "underdogs": b.underdogs, "stands": b.stands,
                    "bets": b.bets, "staked": b.staked, "paid": b.paid, "won": b.won,
                    "biggestWin": b.biggest_win, "biggestStake": b.biggest_stake,
                })),
                "days": overview.days.iter().map(day_json).collect::<Vec<_>>(),
                "localDays": overview.local_days.iter().map(day_json).collect::<Vec<_>>(),
                "games": overview.games.iter().map(|g| json!({
                    "id": g.id, "at": g.at, "gameMode": g.game_mode, "mode": g.mode,
                    "humans": g.humans, "cpus": g.cpus, "rounds": g.rounds, "points": g.points,
                    "replay": g.replay,
                    "local": g.local,
                })).collect::<Vec<_>>(),
                "facts": facts.online.iter().map(crate::stats::Fact::json).collect::<Vec<_>>(),
                "localFacts": facts.local.iter().map(crate::stats::Fact::json).collect::<Vec<_>>(),
            }),
        };
        self.send_value(conn, &value);
    }

    /// The menu's facts and favourites as they go on the wire; `None` when the relay keeps no statistics.
    pub fn stats_facts(&mut self, conn: u64, menu: Option<&crate::stats::MenuStats>) {
        let value = match menu {
            None => {
                json!({ "type": "stats_facts", "enabled": false, "facts": [], "favorites": [] })
            }
            Some(menu) => json!({
                "type": "stats_facts",
                "enabled": true,
                "facts": menu.facts.iter().map(crate::stats::Fact::json).collect::<Vec<_>>(),
                "favorites": menu.favorites.iter().map(|f| json!({
                    "gameMode": f.game_mode, "rules": f.rules, "games": f.games,
                })).collect::<Vec<_>>(),
            }),
        };
        self.send_value(conn, &value);
    }

    /// One game as the client flies it again; `None` when there is no such game, or not the whole of it.
    pub fn stats_replay(&mut self, conn: u64, id: &str, replay: Option<&Value>) {
        self.send_value(
            conn,
            &json!({ "type": "stats_replay", "id": id, "replay": replay }),
        );
    }

    fn send_value(&self, conn: u64, value: &Value) {
        self.net.send_value(conn, value);
    }

    fn send_fast(&self, conn: u64, bytes: &Frame) {
        self.net.send_fast(conn, bytes);
    }

    pub fn error(&self, conn: u64, message: &str) {
        self.net.error(conn, message);
    }

    /// `message` about a name somebody holds, with a free one to offer instead.
    pub fn name_taken_error(&self, conn: u64, message: &str, suggestion: Option<String>) {
        self.net.name_taken_error(conn, message, suggestion);
    }
}

fn day_json(d: &crate::stats::DayTotals) -> Value {
    json!({ "day": d.day, "rounds": d.rounds, "players": d.players, "points": d.points })
}

/// The raw-message entry points the tests use to give a room a prehashed password or a verdict.
#[cfg(test)]
impl RoomManager {
    pub fn handle_create_room(&mut self, conn: u64, message: &Value, prehashed: Option<Hashed>) {
        let RoomCommand::CreateRoom(create) = RoomCommand::parse(message) else {
            panic!("not a create_room message: {message}");
        };
        self.create_room(conn, create, prehashed);
    }

    pub fn handle_join_room(&mut self, conn: u64, message: &Value, preverified: Option<bool>) {
        let RoomCommand::JoinRoom(join) = RoomCommand::parse(message) else {
            panic!("not a join_room message: {message}");
        };
        self.join_room(conn, join, preverified);
    }
}
