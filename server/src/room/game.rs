//! Starting a game, and relaying a running game's input and state.

use std::sync::Arc;

use rand::Rng;
use serde_json::{json, Value};

use crate::command::Parsed;
use crate::protocol::rules_to_value;
use crate::report::{RoundReport, SeatReport, TurnReport};
use crate::stats::{Job, Occupant, RoundFacts, SeatFacts, Stats};
use crate::wire::{CpuLevel, RoomMode};

use super::model::*;
use super::RoomManager;

/// A game begins in `room`, its worlds grown from `seed`: the statistics count it as one of its own.
fn new_game(room: &mut Room, seed: u32) {
    room.game += 1;
    room.seed = seed;
    room.match_id = format!("{:016x}", rand::thread_rng().gen::<u64>());
    room.reported_round = 0;
    room.reported_turn = (0, 0);
    room.seat_change_lost = false;
    room.scores.clear();
}

/// What the statistics need once a report has passed: where to put it and what the room knows.
struct Reporting {
    stats: Arc<Stats>,
    facts: RoundFacts,
    /// The host, whose daily budget the report is written from.
    host: crate::admission::Who,
}

/// What the table had in common beyond the rules, as `game_start` says it (`bonuses`, `planetStyles`, `sunKinds`), for the
/// statistics to keep with the game: a replay builds the same worlds and pays the same extras only with it. None when the table
/// had none of them, which is nearly every game.
fn table_extras(room: &Room) -> Option<serde_json::Value> {
    let mut extras = serde_json::Map::new();
    if !room.extra_bonuses.is_empty() {
        extras.insert("bonuses".into(), json!(room.extra_bonuses));
    }
    for kind in crate::worlds::Kind::ALL {
        let names = &room.extra_worlds[kind as usize];
        if !names.is_empty() {
            extras.insert(kind.field().into(), json!(names));
        }
    }
    (!extras.is_empty()).then_some(serde_json::Value::Object(extras))
}

impl RoomManager {
    pub(super) fn start_game(&mut self, conn: u64) {
        let Some((room_id, is_host)) = self
            .memberships
            .get(&conn)
            .map(|mb| (mb.room_id.clone(), mb.player_id == 0))
        else {
            self.error(conn, "Only the room host can start the game");
            return;
        };
        if !is_host {
            self.error(conn, "Only the room host can start the game");
            return;
        }
        let waiting = self
            .rooms
            .get(&room_id)
            .is_some_and(|room| room.status == RoomStatus::Waiting);
        if !waiting {
            self.error(conn, "Game has already started");
            return;
        }
        let (seats, people, is_match) = self
            .rooms
            .get(&room_id)
            .map(|room| (room.players.len(), humans(room), room.tournament.is_some()))
            .unwrap_or_default();
        if seats < 2 {
            self.error(conn, "At least 2 players are required to start");
            return;
        }
        // A game against CPUs alone is played offline, not on the relay. A tournament match says
        // instead which team lacks its person, below.
        if people < 2 && !is_match {
            self.error(conn, "Play against CPUs alone in the singleplayer lobby");
            return;
        }
        // The host's click counts as its own "ready"; everybody else has to have confirmed.
        let (all_ready, teams_ok) = {
            let room = self.rooms.get(&room_id).unwrap();
            let all_ready = room
                .players
                .iter()
                .all(|p| p.conn == Some(conn) || p.confirmed());
            (all_ready, teams_playable(room))
        };
        if !all_ready {
            self.error(conn, "Not everybody is ready yet");
            return;
        }
        if !teams_ok {
            self.error(
                conn,
                if is_match {
                    "Both teams need at least one person"
                } else {
                    "Both teams need at least one player"
                },
            );
            return;
        }
        self.begin_game(&room_id);
    }

    /// The host ends a running game, or sends the room back from its results: everybody lands in the
    /// waiting room again, with the same seats and rules, and nobody is ready.
    pub(super) fn end_game(&mut self, conn: u64) {
        let Some(membership) = self.memberships.get(&conn) else {
            self.error(conn, "Only the room host can end the game");
            return;
        };
        let (room_id, is_host) = (membership.room_id.clone(), membership.player_id == 0);
        if !is_host {
            self.error(conn, "Only the room host can end the game");
            return;
        }
        let playing = self
            .rooms
            .get(&room_id)
            .is_some_and(|room| room.status == RoomStatus::Playing);
        if !playing {
            self.error(conn, "No game is running");
            return;
        }
        self.reset_to_waiting(&room_id);
        self.broadcast_room_update(&room_id, Some("The host ended the game"));
        self.broadcast_lobby();
    }

    /// The host plays the game again from its results, with everybody still at the table: the statistics write it down as a
    /// game of its own, its worlds grown from `seed`. Only the host hears back (`rematch`), and starts it then; the others
    /// follow the host's state as before.
    pub(super) fn rematch(&mut self, conn: u64, seed: Parsed<u32>) {
        let seed = match seed {
            Ok(seed) => seed,
            Err(message) => {
                self.error(conn, message);
                return;
            }
        };
        let Some(room_id) = self
            .memberships
            .get(&conn)
            .filter(|mb| mb.player_id == 0)
            .map(|mb| mb.room_id.clone())
        else {
            self.error(conn, "Only the room host can start a rematch");
            return;
        };
        let Some(room) = self.rooms.get_mut(&room_id) else {
            return;
        };
        if room.status != RoomStatus::Playing {
            self.error(conn, "No game is running");
            return;
        }
        // A tournament's match is decided by its one game.
        if room.tournament.is_some() {
            self.error(conn, "A tournament match has no rematch");
            return;
        }
        // From the results only: every round of the game has been reported (a skipped one too).
        if room.reported_round < room.rules.get("rounds").as_i64().unwrap_or(0) {
            self.error(conn, "The game is not over yet");
            return;
        }
        new_game(room, seed);
        // Whoever left the last game, or dropped out of it and has not come back, sits out this one from its first round.
        for player in room
            .players
            .iter_mut()
            .filter(|p| p.left || p.lost_at.is_some())
        {
            player.left_after_round = -1;
        }
        self.send_value(conn, &json!({ "type": "rematch", "seed": seed }));
    }

    pub(super) fn begin_game(&mut self, room_id: &str) {
        let Some(room) = self.rooms.get_mut(room_id) else {
            return;
        };
        if room.status != RoomStatus::Waiting || humans(room) < 2 {
            return;
        }
        room.status = RoomStatus::Playing;
        new_game(room, rand::thread_rng().gen());
        room.players
            .iter_mut()
            .enumerate()
            .for_each(|(id, player)| player.id = id);
        let common = self.power_ups_in_common(self.rooms.get(room_id).unwrap());
        let anomalies = self.anomalies_in_common(self.rooms.get(room_id).unwrap());
        let rules = self.rules_in_common(self.rooms.get(room_id).unwrap());
        let bonuses = self.bonuses_in_common(self.rooms.get(room_id).unwrap());
        let worlds = self.worlds_in_common(self.rooms.get(room_id).unwrap());
        let secret = self.table_keeps_secrets(self.rooms.get(room_id).unwrap());
        let room = self.rooms.get_mut(room_id).unwrap();
        room.secret = secret;
        room.extra_power_ups = common;
        room.extra_anomalies = anomalies;
        room.extra_rules = rules;
        room.extra_bonuses = bonuses;
        room.extra_worlds = worlds;
        let start = self.game_start_message(self.rooms.get(room_id).unwrap());
        let room = self.rooms.get(room_id).unwrap();
        let recipients: Vec<u64> = room.recipients().collect();
        for recipient in recipients {
            self.send_value(recipient, &start);
        }
        self.broadcast_room_update(room_id, None);
        self.broadcast_lobby();
    }

    /// The power-ups of extensions that every client at the table has: the smallest set, so a table of players with an extension
    /// and players without it plays with what the others can. The game's own are everybody's and are not listed.
    pub(super) fn power_ups_in_common(&self, room: &Room) -> Vec<&'static str> {
        let conns: Vec<u64> = room.recipients().collect();
        crate::protocol::known_power_ups()
            .into_iter()
            .skip(crate::protocol::POWER_UP_KINDS.len())
            .filter(|kind| {
                !conns.is_empty()
                    && conns
                        .iter()
                        .all(|conn| self.net.power_ups(*conn).contains(kind))
            })
            .collect()
    }

    /// The same for the anomalies of extensions.
    pub(super) fn anomalies_in_common(&self, room: &Room) -> Vec<&'static str> {
        let conns: Vec<u64> = room.recipients().collect();
        crate::protocol::extra_anomalies()
            .into_iter()
            .filter(|kind| {
                !conns.is_empty()
                    && conns
                        .iter()
                        .all(|conn| self.net.anomalies(*conn).contains(kind))
            })
            .collect()
    }

    /// What the table could not play of the host's choice if the game started now, for the lobby to say: per kind of extension, the
    /// chosen ones that somebody present lacks, with their names. Live from who is in the room (players with a connection and
    /// the stands; CPUs have none), so it follows every join, leave and change of seat. `None` when nothing falls away, which is
    /// always for a room that chose only the game's own. It does not touch what `game_start` sends: that cuts the same way.
    pub(super) fn table_cuts(&self, room: &Room) -> Option<Value> {
        if room.status != RoomStatus::Waiting {
            return None;
        }
        let present: Vec<(u64, &str)> = room
            .players
            .iter()
            .filter_map(|p| p.conn.map(|conn| (conn, p.name.as_str())))
            .chain(room.spectators.iter().map(|s| (s.conn, s.name.as_str())))
            .collect();
        let cuts =
            |chosen: &Value, has: &dyn Fn(u64, &str) -> bool, known: &[&str]| -> Vec<Value> {
                chosen
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .filter(|kind| known.contains(kind))
                    .filter_map(|kind| {
                        let lacking: Vec<&str> = present
                            .iter()
                            .filter(|(conn, _)| !has(*conn, kind))
                            .map(|(_, name)| *name)
                            .collect();
                        (!lacking.is_empty()).then(|| json!({ "kind": kind, "lacking": lacking }))
                    })
                    .collect()
            };
        let power_ups = if room.rules.get("powerUps").as_bool() == Some(true) {
            cuts(
                room.rules.get("powerUpKinds"),
                &|conn, kind| self.net.power_ups(conn).contains(&kind),
                &crate::protocol::extra_power_ups(),
            )
        } else {
            Vec::new()
        };
        let anomalies = cuts(
            room.rules.get("anomalies"),
            &|conn, kind| self.net.anomalies(conn).contains(&kind),
            &crate::protocol::extra_anomalies(),
        );
        // The rules of extensions the host gave a value other than the default: a rule is chosen by being in `extra`.
        let chosen_rules = Value::Array(
            room.rules
                .extra()
                .into_iter()
                .flat_map(|extra| extra.keys().map(|id| json!(id)))
                .collect(),
        );
        let known_rules: Vec<&str> = crate::protocol::extra_rules()
            .iter()
            .map(|rule| rule.id)
            .collect();
        let rules = cuts(
            &chosen_rules,
            &|conn, id| self.net.extra_rules(conn).contains(&id),
            &known_rules,
        );
        // The extras the host chooses nothing of (a bonus on a kill, a planet style, a sun kind) play when every client at the table has
        // them: so they fall away for those who lack them as soon as somebody here has them, and are no news while nobody does.
        let held = |known: Vec<&'static str>, has: &dyn Fn(u64, &str) -> bool| -> Value {
            Value::Array(
                known
                    .into_iter()
                    .filter(|name| present.iter().any(|(conn, _)| has(*conn, name)))
                    .map(|name| json!(name))
                    .collect(),
            )
        };
        let has_bonus = |conn: u64, kind: &str| self.net.bonuses(conn).contains(&kind);
        let bonuses = cuts(
            &held(crate::protocol::extra_bonuses(), &has_bonus),
            &has_bonus,
            &crate::protocol::extra_bonuses(),
        );
        let worlds: Vec<(crate::worlds::Kind, Vec<Value>)> = crate::worlds::Kind::ALL
            .into_iter()
            .map(|kind| {
                let has = move |conn: u64, name: &str| self.net.worlds(conn, kind).contains(&name);
                let known = crate::worlds::known(kind);
                (kind, cuts(&held(known.clone(), &has), &has, &known))
            })
            .collect();
        if power_ups.is_empty()
            && anomalies.is_empty()
            && rules.is_empty()
            && bonuses.is_empty()
            && worlds.iter().all(|(_, list)| list.is_empty())
        {
            return None;
        }
        let mut table = json!({});
        if !bonuses.is_empty() {
            table["bonuses"] = Value::Array(bonuses);
        }
        for (kind, list) in worlds {
            if !list.is_empty() {
                table[kind.field()] = Value::Array(list);
            }
        }
        if !power_ups.is_empty() {
            table["powerUps"] = Value::Array(power_ups);
        }
        if !anomalies.is_empty() {
            table["anomalies"] = Value::Array(anomalies);
        }
        if !rules.is_empty() {
            table["rules"] = Value::Array(rules);
        }
        Some(table)
    }

    /// The same for the extras of extensions (bonuses on a kill): the host pays them, so every client at the table (the stands too) has
    /// to be able to read what they were called, and the relay has to know them by name.
    pub(super) fn bonuses_in_common(&self, room: &Room) -> Vec<&'static str> {
        let conns: Vec<u64> = room.recipients().collect();
        crate::protocol::extra_bonuses()
            .into_iter()
            .filter(|kind| {
                !conns.is_empty()
                    && conns
                        .iter()
                        .all(|conn| self.net.bonuses(*conn).contains(kind))
            })
            .collect()
    }

    /// The same for the planet styles and sun kinds of extensions: every client builds the worlds itself from the seed, so all of them have
    /// to know a style by name for the table to lay it.
    pub(super) fn worlds_in_common(&self, room: &Room) -> crate::worlds::Lists {
        let conns: Vec<u64> = room.recipients().collect();
        crate::worlds::Kind::ALL.map(|kind| {
            crate::worlds::known(kind)
                .into_iter()
                .filter(|name| {
                    !conns.is_empty()
                        && conns
                            .iter()
                            .all(|conn| self.net.worlds(*conn, kind).contains(name))
                })
                .collect()
        })
    }

    /// The same for the rules of extensions.
    pub(super) fn rules_in_common(&self, room: &Room) -> Vec<&'static str> {
        let conns: Vec<u64> = room.recipients().collect();
        crate::protocol::extra_rules()
            .iter()
            .map(|rule| rule.id)
            .filter(|id| {
                !conns.is_empty()
                    && conns
                        .iter()
                        .all(|conn| self.net.extra_rules(*conn).contains(id))
            })
            .collect()
    }

    /// What a client needs to build the match of a running room.
    pub(super) fn game_start_message(&self, room: &Room) -> Value {
        let mut start = json!({
            "type": "game_start",
            "roomId": room.id,
            "mode": room.mode.as_str(),
            "gameMode": room.game_mode.as_str(),
            "rules": crate::protocol::rules_for_table_with_rules(&room.rules, &room.extra_power_ups, &room.extra_anomalies, &room.extra_rules),
            "hostId": 0,
            "seed": room.seed,
            "players": room
                .players
                .iter()
                .map(|p| json!({ "id": p.id, "name": p.name, "avatar": p.avatar.as_str(), "team": p.team, "cpu": self.played_level(p).map(CpuLevel::as_str) }))
                .collect::<Vec<_>>(),
        });
        // The extras of extensions the table pays; none (the usual) is not said.
        if !room.extra_bonuses.is_empty() {
            start["bonuses"] = json!(room.extra_bonuses);
        }
        // The same for the kinds of world the table lays.
        for kind in crate::worlds::Kind::ALL {
            let names = &room.extra_worlds[kind as usize];
            if !names.is_empty() {
                start[kind.field()] = json!(names);
            }
        }
        start
    }

    pub(super) fn relay_input(&mut self, conn: u64, input: Parsed<&Value>) {
        if self.watching.contains_key(&conn) {
            return self.relay_spectator_input(conn, input);
        }
        let (room_id, my_id, host_conn) = {
            let Some(membership) = self.memberships.get(&conn) else {
                self.error(conn, "You are not in a running game");
                return;
            };
            let room_id = membership.room_id.clone();
            let my_id = membership.player_id;
            let Some(room) = self.rooms.get(&room_id) else {
                self.error(conn, "You are not in a running game");
                return;
            };
            if room.status != RoomStatus::Playing {
                self.error(conn, "You are not in a running game");
                return;
            }
            let host_conn = room.players.iter().find(|p| p.id == 0).and_then(|p| p.conn);
            (room_id, my_id, host_conn)
        };
        if my_id == 0 {
            self.error(conn, "Host input is not accepted");
            return;
        }
        let Some(input) = self.accept(conn, input) else {
            return;
        };
        if let Some(host_conn) = host_conn {
            let from = my_id;
            let _ = room_id;
            self.send_value(
                host_conn,
                &json!({ "type": "input", "from": from, "input": input }),
            );
        }
    }

    /// Whether the room plays a mode that keeps part of its state for one seat: the host's client says it can keep that mode's
    /// secrets (`?s=`). Asked of the host alone: the host chose the mode, and everybody else at the table has to be able to keep
    /// what the host's client keeps (`lacks_secret_state`), or is not let in.
    pub(super) fn table_keeps_secrets(&self, room: &Room) -> bool {
        room.players
            .iter()
            .find(|p| p.id == 0)
            .and_then(|p| p.conn)
            .is_some_and(|host| self.net.keeps_secrets(host, room.game_mode))
    }

    /// Whether the room keeps secrets that this connection's client cannot: it would be given the whole state, or none it can read.
    pub(super) fn lacks_secret_state(&self, room: &Room, conn: u64) -> bool {
        self.table_keeps_secrets(room) && !self.net.keeps_secrets(conn, room.game_mode)
    }

    /// A seat's answer for the host alone. The host gets it as `secret` with the seat it came from; nobody else at the table, the stands
    /// included, is told that it was sent, and the relay does not look into it or keep it. It is the host's mode that decides what
    /// to do with it and what, much later, to make public.
    pub(super) fn relay_secret(&mut self, conn: u64, value: Parsed<&Value>) {
        if self.watching.contains_key(&conn) {
            self.error(conn, "The stands have no secrets to send");
            return;
        }
        let Some((my_id, host_conn, secret)) = self.memberships.get(&conn).and_then(|mb| {
            let room = self.rooms.get(&mb.room_id)?;
            (room.status == RoomStatus::Playing).then(|| {
                let host = room.players.iter().find(|p| p.id == 0).and_then(|p| p.conn);
                (mb.player_id, host, room.secret)
            })
        }) else {
            self.error(conn, "You are not in a running game");
            return;
        };
        if !secret {
            self.error(conn, "This game keeps no secrets");
            return;
        }
        // The host has the whole game; its own answer does not need the relay.
        if my_id == 0 {
            self.error(conn, "Host input is not accepted");
            return;
        }
        let Some(value) = self.accept(conn, value) else {
            return;
        };
        if !self.net.allow_secret(conn) {
            return;
        }
        if let Some(host) = host_conn {
            self.send_value(
                host,
                &json!({ "type": "secret", "from": my_id, "value": value }),
            );
        }
    }

    /// The checks every report from the host has to pass: it comes from the host of a running game
    /// and has one entry per seat. Gives the room, and what the statistics need to know about
    /// `round` in it (nothing, when they are off, or when somebody has just left a seat).
    fn reporter(
        &mut self,
        conn: u64,
        seats: Option<usize>,
        round: i64,
    ) -> Option<(String, Option<Reporting>)> {
        let Some(membership) = self.memberships.get(&conn) else {
            self.error(conn, "You are not in a running game");
            return None;
        };
        let (room_id, my_id) = (membership.room_id.clone(), membership.player_id);
        let Some(room) = self.rooms.get(&room_id) else {
            self.error(conn, "You are not in a running game");
            return None;
        };
        if room.status != RoomStatus::Playing {
            self.error(conn, "You are not in a running game");
            return None;
        }
        if my_id != 0 {
            self.error(conn, "Only the room host can report stats");
            return None;
        }
        if seats.is_some_and(|seats| seats != room.players.len()) {
            self.error(conn, "Stats do not match the seats");
            return None;
        }
        let reporting = self.stats.clone().and_then(|stats| {
            let seats: Option<Vec<SeatFacts>> = room
                .players
                .iter()
                .map(|player| {
                    let occupant = match (player.cpu, player.conn) {
                        (Some(level), _) => Occupant::Cpu(level.as_str()),
                        // Left or dropped out in an earlier round: nobody played this one in the seat.
                        (None, None)
                            if (player.left || player.lost_at.is_some())
                                && round > player.left_after_round + 1 =>
                        {
                            Occupant::Empty
                        }
                        (None, Some(conn)) => Occupant::Person {
                            ip: self.net.peer_ip(conn)?,
                            name: player.name.clone(),
                        },
                        // Whoever dropped out, or left during this round, is still the one who played the seat;
                        // without an address to name them by, the seat is written as nobody's rather than the round lost.
                        (None, None) if player.left || player.lost_at.is_some() => {
                            match player.came_from {
                                Some(ip) => Occupant::Person {
                                    ip,
                                    name: player.name.clone(),
                                },
                                None => Occupant::Empty,
                            }
                        }
                        (None, None) => return None,
                    };
                    Some(SeatFacts {
                        occupant,
                        team: (room.mode == RoomMode::Team).then_some(player.team),
                    })
                })
                .collect();
            Some(Reporting {
                stats,
                host: self.net.who(conn)?,
                facts: RoundFacts {
                    room_id: room.uid.clone(),
                    match_id: room.match_id.clone(),
                    seed: room.seed,
                    extras: table_extras(room),
                    game_mode: room.game_mode.as_str(),
                    mode: room.mode.as_str(),
                    rules: rules_to_value(&room.rules),
                    spectators: room.spectators.len(),
                    seats: seats?,
                    local: false,
                    quick: false,
                },
            })
        });
        Some((room_id, reporting))
    }

    /// The host says how a round went. It is written down once per round, in order.
    pub(super) fn report_round(&mut self, conn: u64, report: Parsed<RoundReport>) {
        let Some(report) = self.accept(conn, report) else {
            return;
        };
        let Some((room_id, reporting)) =
            self.reporter(conn, Some(report.seats.len()), report.round)
        else {
            return;
        };
        let room = self.rooms.get_mut(&room_id).unwrap();
        if report.round <= room.reported_round {
            self.error(conn, "That round was already reported");
            return;
        }
        room.reported_round = report.round;
        room.scores = report.seats.iter().map(|seat| seat.score).collect();
        let tournament = room.tournament.as_ref().map(|m| m.code.clone());
        // The same as for a turn: a game that keeps secrets is no replay, even when it has no turn to report.
        let withhold = room.secret && !room.seat_change_lost;
        // Queued for the writer: the dispatch is synchronous, the database is not.
        if let Some(Reporting { stats, facts, host }) = reporting {
            if stats.admit(host, report.rows(), std::time::Instant::now()) {
                if withhold {
                    room.seat_change_lost = true;
                    stats.submit(Job::Unreplayable(facts.clone()));
                }
                stats.submit(Job::Round(facts, report));
            }
        }
        // A match's round is news for its whole tournament: the arena shows how it stands.
        if let Some(code) = tournament {
            self.broadcast_tournament(&code);
        }
    }

    /// The host says how a turn went: the shots just flown. A turn is written down once, in order,
    /// and only while its round is still on (the round's own report closes it).
    pub(super) fn report_turn(&mut self, conn: u64, report: Parsed<TurnReport>) {
        let Some(report) = self.accept(conn, report) else {
            return;
        };
        let Some((room_id, reporting)) =
            self.reporter(conn, Some(report.seats.len()), report.round)
        else {
            return;
        };
        let room = self.rooms.get_mut(&room_id).unwrap();
        if report.round <= room.reported_round {
            self.error(conn, "That round is already over");
            return;
        }
        if (report.round, report.turn) <= room.reported_turn {
            self.error(conn, "That turn was already reported");
            return;
        }
        room.reported_turn = (report.round, report.turn);
        // A game that keeps secrets is not offered as a replay: it is flown again from the seed, the rules and the shots, and what a
        // seat answered in secret is none of them. The reports hold only what every client saw.
        let withhold = room.secret && !room.seat_change_lost;
        if let Some(Reporting { stats, facts, host }) = reporting {
            if stats.admit(host, report.rows(), std::time::Instant::now()) {
                if withhold {
                    room.seat_change_lost = true;
                    stats.submit(Job::Unreplayable(facts.clone()));
                }
                stats.submit(Job::Turn(facts, report));
            }
        }
    }

    /// The host says a person at the table dropped out, came back or left, and the turn it came at, so that the game
    /// can be flown again as it was played. It is kept in the order it came, and only while its round is still on.
    pub(super) fn report_seat(&mut self, conn: u64, report: Parsed<SeatReport>) {
        let Some(report) = self.accept(conn, report) else {
            return;
        };
        let Some((room_id, reporting)) = self.reporter(conn, None, report.round) else {
            return;
        };
        let room = self.rooms.get(&room_id).unwrap();
        let refused = if report.seat >= room.players.len() {
            Some("Stats do not match the seats")
        } else if report.round <= room.reported_round {
            Some("That round is already over")
        } else {
            None
        };
        if let Some(refused) = refused {
            self.error(conn, refused);
        }
        let Some(Reporting { stats, facts, host }) = reporting else {
            return;
        };
        if refused.is_none() && stats.admit(host, report.rows(), std::time::Instant::now()) {
            stats.submit(Job::Seat(facts, report));
            return;
        }
        // Without it a replay would deal turns to a seat that was not at the table, or none to one that was: the game is
        // not offered as a replay. Once a game is enough.
        let room = self.rooms.get_mut(&room_id).unwrap();
        if !room.seat_change_lost {
            room.seat_change_lost = true;
            stats.submit(Job::Unreplayable(facts));
        }
    }

    /// Relay a client-encoded state frame after validating its readable envelope header.
    pub fn handle_state_envelope(&mut self, conn: u64, seq: u64, bytes: &[u8]) {
        let Some((room_id, my_id)) = self
            .memberships
            .get(&conn)
            .map(|mb| (mb.room_id.clone(), mb.player_id))
        else {
            self.error(conn, "You are not in a running game");
            return;
        };
        // A frame for a room that waits was still on its way when the game ended (the host ended it, or
        // somebody left): there is no game left to give it to, and nothing for the host to be told.
        if !self
            .rooms
            .get(&room_id)
            .is_some_and(|room| room.status == RoomStatus::Playing)
        {
            return;
        }
        if my_id != 0 {
            self.error(conn, "Only the room host can send state");
            return;
        }
        let Some(relay) = self.relay_of(&room_id) else {
            self.error(conn, "You are not in a running game");
            return;
        };
        let forwarded = match crate::codec::state_frame_kind(bytes) {
            Some(crate::codec::StateFrame::Seat { seq, seat }) => {
                relay.forward_seat(conn, seq, seat, bytes)
            }
            _ => relay.forward(conn, seq, bytes),
        };
        match forwarded {
            super::Forward::Sent => {}
            super::Forward::Refused(reason) => self.error(conn, reason),
            super::Forward::NotHost => self.error(conn, "Only the room host can send state"),
        }
    }
}
