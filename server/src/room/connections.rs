//! Who is connected: each connection's outbound queue and client, and the limits on password
//! attempts, scrypt work and room-list requests.

use std::collections::{HashMap, HashSet, VecDeque};
use std::net::IpAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tracing::{info, warn};

use crate::admission::{BrowserId, Who, CEILING};
use crate::codec::{Frame, Outbound, OutboundPool, WireMessage};
use crate::pass::Pass;
use crate::protocol::{is_name_refusal, is_password_refusal};

use super::relay::RelaySlot;

/// Wrong passwords one client may type in `PASSWORD_WINDOW`, over all its connections and rooms.
/// Counted per client, so reconnecting does not start the count over.
pub const MAX_PASSWORD_ATTEMPTS: usize = 10;
pub const PASSWORD_WINDOW: Duration = Duration::from_secs(15 * 60);
/// Password checks one room takes in `ROOM_PASSWORD_WINDOW`, from everybody together: a guesser
/// spread over many addresses gets no further than one, and a friend waits a few seconds at worst.
pub const MAX_ROOM_PASSWORD_CHECKS: usize = 5;
pub const ROOM_PASSWORD_WINDOW: Duration = Duration::from_secs(5);
/// Password derivations one client may start per second.
pub const MAX_SCRYPT_PER_SECOND: usize = 10;
/// Room lists one connection may ask for in `LOBBY_WINDOW`; the relay sends every change anyway.
pub const MAX_LOBBY_REQUESTS: usize = 5;
pub const LOBBY_WINDOW: Duration = Duration::from_secs(10);
/// Passes one connection may show in `PASS_WINDOW`; more are ignored.
pub const MAX_PASSES: usize = 5;
pub const PASS_WINDOW: Duration = Duration::from_secs(60);
/// Requests that read or write the database (the daily board, the statistics page, the menu's
/// facts, replays) one client may make per minute (`DB_REQUESTS_PER_MINUTE`). The client opens a
/// connection per request, so they are counted per client; a page view takes a handful.
pub const DEFAULT_DB_REQUESTS_PER_MINUTE: usize = 120;
pub const DB_WINDOW: Duration = Duration::from_secs(60);
/// How many inputs a spectator may send per second; a bet needs a few clicks, not a stream.
pub const MAX_SPECTATOR_INPUTS_PER_SECOND: usize = 8;
/// How many secrets a seat may send the host per second: an answer to the question of a turn, not a stream.
pub const MAX_SECRETS_PER_SECOND: usize = 8;
/// Chat messages one connection may send in `CHAT_WINDOW`.
pub const MAX_CHAT_MESSAGES: usize = 5;
pub const CHAT_WINDOW: Duration = Duration::from_secs(10);
/// Taunts a host may speak for its CPU seats in `CHAT_WINDOW`: its own chat budget stays its own.
pub const MAX_CPU_CHAT_MESSAGES: usize = 4;
/// Times one connection may walk into the stands in `SPECTATE_WINDOW`: every mid-game arrival costs the host a full frame.
pub const MAX_SPECTATE_JOINS: usize = 3;
pub const SPECTATE_WINDOW: Duration = Duration::from_secs(30);

/// One connection's outbound queue and its byte budget. Shared with the relay of the connection's room,
/// which sends state frames to it without the room manager.
pub struct Sink {
    tx: Outbound,
    bytes: Arc<tokio::sync::Semaphore>,
    slow: tokio::sync::watch::Sender<bool>,
    /// Cleared when the connection closes, so a relay that has not heard yet sends it nothing.
    open: AtomicBool,
}

impl Sink {
    /// Queue a frame, or drop the connection as slow if it cannot take it. Every recipient shares the
    /// same bytes.
    pub fn send(&self, conn: u64, bytes: &Frame, pool: &OutboundPool) {
        if !self.open.load(Ordering::Relaxed) {
            return;
        }
        if bytes.len() > crate::codec::OUTBOUND_BYTES {
            let _ = self.slow.send(true);
            warn!(
                conn,
                "outbound frame exceeds byte budget; closing connection"
            );
            return;
        }
        let Some(permits) = pool.reserve(&self.bytes, bytes.len()) else {
            let _ = self.slow.send(true);
            warn!(conn, "outbound byte budget exhausted; closing connection");
            return;
        };
        if self
            .tx
            .try_send(WireMessage::Binary(bytes.clone(), Some(permits)))
            .is_err()
        {
            let _ = self.slow.send(true);
            warn!(
                conn,
                "outbound writer unavailable or queue full; closing connection"
            );
        }
    }
}

/// When each key last did something, within a window: a sliding-window rate limit per key.
struct Windows<K> {
    span: Duration,
    seen: HashMap<K, VecDeque<Instant>>,
}

impl<K: std::hash::Hash + Eq> Windows<K> {
    fn new(span: Duration) -> Self {
        Self {
            span,
            seen: HashMap::new(),
        }
    }

    /// How often `key` did it within the window.
    fn count(&mut self, key: &K, now: Instant) -> usize {
        let span = self.span;
        self.seen.get_mut(key).map_or(0, |window| {
            window.retain(|at| now.duration_since(*at) < span);
            window.len()
        })
    }

    fn record(&mut self, key: K, now: Instant) {
        self.seen.entry(key).or_default().push_back(now);
    }

    /// Record one more unless `key` already did it `max` times within the window.
    fn allow(&mut self, key: K, now: Instant, max: usize) -> bool {
        if self.count(&key, now) >= max {
            return false;
        }
        self.record(key, now);
        true
    }

    fn forget(&mut self, key: &K) {
        self.seen.remove(key);
    }

    fn sweep(&mut self, now: Instant) {
        let span = self.span;
        self.seen.retain(|_, window| {
            window.retain(|at| now.duration_since(*at) < span);
            !window.is_empty()
        });
    }
}

/// A limit per browser (`Who`), under a ceiling of `CEILING` times as much per client: the people
/// behind one shared address each get the limit, and made-up ids get no further than the ceiling.
struct PerBrowser {
    own: Windows<Who>,
    ceiling: Windows<IpAddr>,
}

impl PerBrowser {
    fn new(span: Duration) -> Self {
        Self {
            own: Windows::new(span),
            ceiling: Windows::new(span),
        }
    }

    fn spent(&mut self, who: Who, now: Instant, max: usize) -> bool {
        self.own.count(&who, now) >= max || self.ceiling.count(&who.client, now) >= max * CEILING
    }

    fn record(&mut self, who: Who, now: Instant) {
        self.own.record(who, now);
        self.ceiling.record(who.client, now);
    }

    fn allow(&mut self, who: Who, now: Instant, max: usize) -> bool {
        if self.spent(who, now, max) {
            return false;
        }
        self.record(who, now);
        true
    }

    fn sweep(&mut self, now: Instant) {
        self.own.sweep(now);
        self.ceiling.sweep(now);
    }
}

pub struct Connections {
    connected: HashSet<u64>,
    outbounds: HashMap<u64, Arc<Sink>>,
    /// Where each connection's state frames go: its room's relay, while it is in a room.
    relay_slots: HashMap<u64, Arc<RelaySlot>>,
    /// Which client each connection is (`admission::client_of`). The per-client limits below count
    /// by it, and the leaderboard and statistics tell players apart by it.
    ips: HashMap<u64, IpAddr>,
    /// The browser id each connection sent, if it sent one (see `admission::BrowserId`).
    browsers: HashMap<u64, BrowserId>,
    /// The power-ups of extensions each connection's client says it has (and the relay knows): what a room can lay together.
    power_ups: HashMap<u64, Vec<&'static str>>,
    /// The same for anomalies.
    anomalies: HashMap<u64, Vec<&'static str>>,
    /// The same for the rules of extensions.
    extra_rules: HashMap<u64, Vec<&'static str>>,
    /// The game modes of extensions each connection's client says it has (and the relay knows): a room of such a mode is for these clients only.
    game_modes: HashMap<u64, Vec<&'static str>>,
    /// The game modes whose secret state each connection's client can keep (`?s=`): a subset of its game modes. A room of such a mode
    /// whose host's client keeps secrets is for the clients that do too.
    secret_modes: HashMap<u64, Vec<&'static str>>,
    /// The avatars, emblems, room symbols and room colours of extensions each client says it has (of those the relay knows).
    cosmetics: HashMap<u64, crate::cosmetics::Claims>,
    /// The badge each connection's client wears now (`set_badge`); what its seats are made with.
    badges: HashMap<u64, &'static str>,
    /// The extras of extensions each client says it has (of those the relay knows).
    bonuses: HashMap<u64, Vec<&'static str>>,
    /// The planet styles and sun kinds of extensions each connection's client says it has (and the relay knows).
    worlds: HashMap<u64, crate::worlds::Lists>,
    /// Wrong passwords per browser.
    password_failures: PerBrowser,
    /// Password checks per room.
    room_password_checks: Windows<String>,
    /// Password derivations started per browser.
    scrypt_windows: PerBrowser,
    lobby_requests: Windows<u64>,
    /// What the pass each connection showed says, if it was taken. The text itself is not kept.
    passes: HashMap<u64, Pass>,
    pass_requests: Windows<u64>,
    /// Database requests per browser, and how many a minute it may make.
    db_requests: PerBrowser,
    db_requests_per_minute: usize,
    spectator_windows: HashMap<u64, VecDeque<Instant>>,
    secret_windows: HashMap<u64, VecDeque<Instant>>,
    chat_windows: HashMap<u64, VecDeque<Instant>>,
    cpu_chat_windows: HashMap<u64, VecDeque<Instant>>,
    spectate_windows: HashMap<u64, VecDeque<Instant>>,
    /// What all the outbound queues may hold together.
    pool: OutboundPool,
}

impl Default for Connections {
    fn default() -> Self {
        Self {
            connected: HashSet::new(),
            outbounds: HashMap::new(),
            relay_slots: HashMap::new(),
            ips: HashMap::new(),
            browsers: HashMap::new(),
            power_ups: HashMap::new(),
            anomalies: HashMap::new(),
            extra_rules: HashMap::new(),
            game_modes: HashMap::new(),
            secret_modes: HashMap::new(),
            cosmetics: HashMap::new(),
            badges: HashMap::new(),
            bonuses: HashMap::new(),
            worlds: HashMap::new(),
            password_failures: PerBrowser::new(PASSWORD_WINDOW),
            room_password_checks: Windows::new(ROOM_PASSWORD_WINDOW),
            scrypt_windows: PerBrowser::new(Duration::from_secs(1)),
            lobby_requests: Windows::new(LOBBY_WINDOW),
            passes: HashMap::new(),
            pass_requests: Windows::new(PASS_WINDOW),
            db_requests: PerBrowser::new(DB_WINDOW),
            db_requests_per_minute: DEFAULT_DB_REQUESTS_PER_MINUTE,
            spectator_windows: HashMap::new(),
            secret_windows: HashMap::new(),
            chat_windows: HashMap::new(),
            cpu_chat_windows: HashMap::new(),
            spectate_windows: HashMap::new(),
            pool: OutboundPool::default(),
        }
    }
}

impl Connections {
    pub fn with_pool(pool: OutboundPool) -> Self {
        Self {
            pool,
            ..Self::default()
        }
    }

    pub fn open(
        &mut self,
        conn: u64,
        ip: IpAddr,
        tx: Outbound,
        slow: tokio::sync::watch::Sender<bool>,
    ) {
        self.connected.insert(conn);
        self.ips.insert(conn, ip);
        self.outbounds.insert(
            conn,
            Arc::new(Sink {
                tx,
                bytes: Arc::new(tokio::sync::Semaphore::new(crate::codec::OUTBOUND_BYTES)),
                slow,
                open: AtomicBool::new(true),
            }),
        );
        self.relay_slots.insert(conn, Arc::default());
        info!(conn, "connection opened");
    }

    pub fn close(&mut self, conn: u64) {
        info!(conn, "connection closed");
        self.connected.remove(&conn);
        if let Some(sink) = self.outbounds.remove(&conn) {
            sink.open.store(false, Ordering::Relaxed);
        }
        self.relay_slots.remove(&conn);
        // The per-client counts outlive the connection: that is what they are for.
        self.lobby_requests.forget(&conn);
        self.pass_requests.forget(&conn);
        self.passes.remove(&conn);
        self.spectator_windows.remove(&conn);
        self.secret_windows.remove(&conn);
        self.chat_windows.remove(&conn);
        self.cpu_chat_windows.remove(&conn);
        self.spectate_windows.remove(&conn);
        self.ips.remove(&conn);
        self.browsers.remove(&conn);
        self.power_ups.remove(&conn);
        self.anomalies.remove(&conn);
        self.extra_rules.remove(&conn);
        self.game_modes.remove(&conn);
        self.secret_modes.remove(&conn);
        self.cosmetics.remove(&conn);
        self.badges.remove(&conn);
        self.bonuses.remove(&conn);
        self.worlds.remove(&conn);
    }

    pub fn set_browser(&mut self, conn: u64, browser: BrowserId) {
        if self.connected.contains(&conn) {
            self.browsers.insert(conn, browser);
        }
    }

    /// What a client says it has of the power-ups the relay was told about; anything else it names is dropped, and the game's own are everybody's.
    pub fn set_power_ups(&mut self, conn: u64, names: &[String]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let extras = crate::protocol::known_power_ups()
            .into_iter()
            .skip(crate::protocol::POWER_UP_KINDS.len());
        let kept: Vec<&'static str> = extras
            .filter(|kind| names.iter().any(|name| name == kind))
            .collect();
        self.power_ups.insert(conn, kept);
    }

    /// The power-ups of extensions a connection's client has: none for one that said nothing (the game's own are everybody's).
    pub fn power_ups(&self, conn: u64) -> &[&'static str] {
        self.power_ups.get(&conn).map_or(&[], Vec::as_slice)
    }

    /// What a client says it has of the anomalies the relay was told about.
    pub fn set_anomalies(&mut self, conn: u64, names: &[String]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let kept: Vec<&'static str> = crate::protocol::extra_anomalies()
            .into_iter()
            .filter(|kind| names.iter().any(|name| name == kind))
            .collect();
        self.anomalies.insert(conn, kept);
    }

    /// The anomalies of extensions a connection's client has.
    pub fn anomalies(&self, conn: u64) -> &[&'static str] {
        self.anomalies.get(&conn).map_or(&[], Vec::as_slice)
    }

    /// What a client says it has of the rules of extensions the relay was told about.
    pub fn set_extra_rules(&mut self, conn: u64, names: &[String]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let kept: Vec<&'static str> = crate::protocol::extra_rules()
            .iter()
            .map(|rule| rule.id)
            .filter(|id| names.iter().any(|name| name == id))
            .collect();
        self.extra_rules.insert(conn, kept);
    }

    /// The rules of extensions a connection's client has.
    pub fn extra_rules(&self, conn: u64) -> &[&'static str] {
        self.extra_rules.get(&conn).map_or(&[], Vec::as_slice)
    }

    /// What a client says it has of the extras of extensions the relay was told about (`EXTRA_BONUSES`).
    pub fn set_bonuses(&mut self, conn: u64, names: &[String]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let kept: Vec<&'static str> = crate::protocol::extra_bonuses()
            .into_iter()
            .filter(|kind| names.iter().any(|name| name == kind))
            .collect();
        self.bonuses.insert(conn, kept);
    }

    /// The extras of extensions a connection's client has: none for one that said nothing (the game's own are everybody's).
    pub fn bonuses(&self, conn: u64) -> &[&'static str] {
        self.bonuses.get(&conn).map_or(&[], Vec::as_slice)
    }

    /// What a client says it has of the planet styles and sun kinds the relay was told about (`EXTRA_PLANET_STYLES`, `EXTRA_SUN_KINDS`).
    pub fn set_worlds(&mut self, conn: u64, lists: &[Vec<String>; 2]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let kept = crate::worlds::Kind::ALL
            .map(|kind| crate::worlds::claimed(kind, &lists[kind as usize]));
        self.worlds.insert(conn, kept);
    }

    /// The names of one kind a connection's client has: none for one that said nothing.
    pub fn worlds(&self, conn: u64, kind: crate::worlds::Kind) -> &[&'static str] {
        self.worlds
            .get(&conn)
            .map_or(&[], |lists| lists[kind as usize].as_slice())
    }

    /// What a client says it has of the cosmetics of extensions the relay was told about, one list for each kind (`cosmetics::Kind::ALL`).
    pub fn set_cosmetics(&mut self, conn: u64, lists: &[Vec<String>; crate::cosmetics::COUNT]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let claims = crate::cosmetics::Claims::from_lists(lists);
        self.cosmetics.insert(conn, claims);
    }

    /// The first cosmetic of an extension in `used` that the connection's client did not say it has.
    pub fn unclaimed_cosmetic(
        &self,
        conn: u64,
        used: &[(crate::cosmetics::Kind, &'static str)],
    ) -> Option<crate::cosmetics::Kind> {
        let none = crate::cosmetics::Claims::default();
        let claims = self.cosmetics.get(&conn).unwrap_or(&none);
        used.iter()
            .find(|(kind, name)| !claims.has(*kind, name))
            .map(|(kind, _)| *kind)
    }

    pub fn badge(&self, conn: u64) -> Option<&'static str> {
        self.badges.get(&conn).copied()
    }

    pub fn set_badge(&mut self, conn: u64, badge: Option<&'static str>) {
        match badge {
            Some(badge) if self.connected.contains(&conn) => self.badges.insert(conn, badge),
            _ => self.badges.remove(&conn),
        };
    }

    /// What a client says it has of the game modes the relay was told about.
    pub fn set_game_modes(&mut self, conn: u64, names: &[String]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let kept: Vec<&'static str> = crate::protocol::extra_game_modes()
            .into_iter()
            .filter(|mode| names.iter().any(|name| name == mode))
            .collect();
        self.game_modes.insert(conn, kept);
    }

    /// Whether a connection's client can play a game mode: the game's own are everybody's, a mode of an extension only the clients that said they have it.
    pub fn has_game_mode(&self, conn: u64, mode: crate::wire::GameMode) -> bool {
        match mode {
            crate::wire::GameMode::Extension(name) => self
                .game_modes
                .get(&conn)
                .is_some_and(|modes| modes.contains(&name)),
            _ => true,
        }
    }

    /// What a client says it can keep secret of the game modes the relay was told about: a mode that holds part of its state for one
    /// seat (see `docs/multiplayer.md`, "Secret state"). Only a claim of a mode the client also has counts.
    pub fn set_secret_modes(&mut self, conn: u64, names: &[String]) {
        if !self.connected.contains(&conn) {
            return;
        }
        let kept: Vec<&'static str> = crate::protocol::extra_game_modes()
            .into_iter()
            .filter(|mode| names.iter().any(|name| name == mode))
            .filter(|mode| self.has_game_mode(conn, crate::wire::GameMode::Extension(mode)))
            .collect();
        self.secret_modes.insert(conn, kept);
    }

    /// Whether a connection's client can keep the secret state of a game mode: only a mode of an extension can have any, and only the
    /// clients that said so (a build from before it was asked says nothing, and does not).
    pub fn keeps_secrets(&self, conn: u64, mode: crate::wire::GameMode) -> bool {
        match mode {
            crate::wire::GameMode::Extension(name) => self
                .secret_modes
                .get(&conn)
                .is_some_and(|modes| modes.contains(&name)),
            _ => false,
        }
    }

    /// Counts one more secret from a seat; false when it is sending too many.
    pub fn allow_secret(&mut self, conn: u64) -> bool {
        let now = Instant::now();
        let window = self.secret_windows.entry(conn).or_default();
        while window
            .front()
            .is_some_and(|at| now.duration_since(*at) >= Duration::from_secs(1))
        {
            window.pop_front();
        }
        if window.len() >= MAX_SECRETS_PER_SECOND {
            return false;
        }
        window.push_back(now);
        true
    }

    /// Who a connection counts as for the abuse limits.
    pub fn who(&self, conn: u64) -> Option<Who> {
        Some(Who {
            client: self.peer_ip(conn)?,
            browser: self.browsers.get(&conn).copied(),
        })
    }

    pub fn sink(&self, conn: u64) -> Option<Arc<Sink>> {
        self.outbounds.get(&conn).cloned()
    }

    pub fn relay_slot(&self, conn: u64) -> Option<Arc<RelaySlot>> {
        self.relay_slots.get(&conn).cloned()
    }

    pub fn pool(&self) -> OutboundPool {
        self.pool.clone()
    }

    pub fn is_connected(&self, conn: u64) -> bool {
        self.connected.contains(&conn)
    }

    pub fn connected(&self) -> impl Iterator<Item = u64> + '_ {
        self.connected.iter().copied()
    }

    /// Where a connection came from, so the board can tell one player from another.
    pub fn peer_ip(&self, conn: u64) -> Option<IpAddr> {
        self.ips.get(&conn).copied()
    }

    /// Prune expired password and scrypt timestamps without disturbing active lockouts.
    pub fn sweep(&mut self) {
        let now = Instant::now();
        self.scrypt_windows.sweep(now);
        self.password_failures.sweep(now);
        self.room_password_checks.sweep(now);
        self.lobby_requests.sweep(now);
        self.pass_requests.sweep(now);
        self.db_requests.sweep(now);
        self.spectator_windows.retain(|_, window| {
            window.retain(|at| now.duration_since(*at) < Duration::from_secs(1));
            !window.is_empty()
        });
        self.chat_windows.retain(|_, window| {
            window.retain(|at| now.duration_since(*at) < CHAT_WINDOW);
            !window.is_empty()
        });
        self.cpu_chat_windows.retain(|_, window| {
            window.retain(|at| now.duration_since(*at) < CHAT_WINDOW);
            !window.is_empty()
        });
        self.spectate_windows.retain(|_, window| {
            window.retain(|at| now.duration_since(*at) < SPECTATE_WINDOW);
            !window.is_empty()
        });
    }

    /// Counts one more walk into the stands; false when a connection keeps coming and going.
    pub fn allow_spectate_join(&mut self, conn: u64) -> bool {
        let now = Instant::now();
        let window = self.spectate_windows.entry(conn).or_default();
        while window
            .front()
            .is_some_and(|at| now.duration_since(*at) >= SPECTATE_WINDOW)
        {
            window.pop_front();
        }
        if window.len() >= MAX_SPECTATE_JOINS {
            return false;
        }
        window.push_back(now);
        true
    }

    /// Counts one more chat message from a connection; false when it is talking too much.
    pub fn allow_chat(&mut self, conn: u64) -> bool {
        Self::admit_chat(
            self.chat_windows.entry(conn).or_default(),
            MAX_CHAT_MESSAGES,
        )
    }

    /// Counts one more taunt a host speaks for a CPU seat; false when the CPUs are talking too much.
    pub fn allow_cpu_chat(&mut self, conn: u64) -> bool {
        Self::admit_chat(
            self.cpu_chat_windows.entry(conn).or_default(),
            MAX_CPU_CHAT_MESSAGES,
        )
    }

    fn admit_chat(window: &mut VecDeque<Instant>, most: usize) -> bool {
        let now = Instant::now();
        while window
            .front()
            .is_some_and(|at| now.duration_since(*at) >= CHAT_WINDOW)
        {
            window.pop_front();
        }
        if window.len() >= most {
            return false;
        }
        window.push_back(now);
        true
    }

    /// Counts one more input from a spectator; false when they are sending too many.
    pub fn allow_spectator_input(&mut self, conn: u64) -> bool {
        let now = Instant::now();
        let window = self.spectator_windows.entry(conn).or_default();
        while window
            .front()
            .is_some_and(|at| now.duration_since(*at) >= Duration::from_secs(1))
        {
            window.pop_front();
        }
        if window.len() >= MAX_SPECTATOR_INPUTS_PER_SECOND {
            return false;
        }
        window.push_back(now);
        true
    }

    /// A spectator is gone from their room: their budget goes with them.
    pub fn forget_spectator(&mut self, conn: u64) {
        self.spectator_windows.remove(&conn);
    }

    /// Counts one more derivation for the connection's browser; false when it has started too many.
    pub fn scrypt_budget_available(&mut self, conn: u64) -> bool {
        let Some(who) = self.who(conn) else {
            return false;
        };
        self.scrypt_windows
            .allow(who, Instant::now(), MAX_SCRYPT_PER_SECOND)
    }

    pub fn password_attempts_exhausted(&mut self, conn: u64) -> bool {
        let Some(who) = self.who(conn) else {
            return true;
        };
        self.password_failures
            .spent(who, Instant::now(), MAX_PASSWORD_ATTEMPTS)
    }

    pub fn password_failed(&mut self, conn: u64) {
        if let Some(who) = self.who(conn) {
            self.password_failures.record(who, Instant::now());
        }
    }

    /// Counts one more password check against a room; false when the room has had its share.
    pub fn allow_room_password_check(&mut self, room_id: &str) -> bool {
        self.room_password_checks.allow(
            room_id.to_owned(),
            Instant::now(),
            MAX_ROOM_PASSWORD_CHECKS,
        )
    }

    /// Counts one more request for the room list; false when the connection keeps asking.
    pub fn allow_lobby_request(&mut self, conn: u64) -> bool {
        self.lobby_requests
            .allow(conn, Instant::now(), MAX_LOBBY_REQUESTS)
    }

    /// Counts one more pass shown; false when the connection keeps showing them.
    pub fn allow_pass(&mut self, conn: u64) -> bool {
        self.pass_requests.allow(conn, Instant::now(), MAX_PASSES)
    }

    pub fn pass(&self, conn: u64) -> Option<Pass> {
        self.passes.get(&conn).copied()
    }

    pub fn set_pass(&mut self, conn: u64, pass: Option<Pass>) {
        match pass {
            Some(pass) if self.connected.contains(&conn) => self.passes.insert(conn, pass),
            _ => self.passes.remove(&conn),
        };
    }

    pub fn set_db_requests_per_minute(&mut self, requests: usize) {
        self.db_requests_per_minute = requests;
    }

    /// Counts one more database request for the connection's browser; false when it has made its share.
    pub fn allow_db_request(&mut self, conn: u64) -> bool {
        let Some(who) = self.who(conn) else {
            return false;
        };
        let limit = self.db_requests_per_minute;
        self.db_requests.allow(who, Instant::now(), limit)
    }

    pub fn send_value(&self, conn: u64, value: &Value) {
        let Ok(bytes) = rmp_serde::to_vec_named(value) else {
            return;
        };
        self.send_fast(conn, &Frame::from(bytes));
    }

    /// The fast path: an already-serialized frame that may be fanned out to several players. Every
    /// recipient shares the same bytes.
    pub fn send_fast(&self, conn: u64, bytes: &Frame) {
        if let Some(sink) = self.outbounds.get(&conn) {
            sink.send(conn, bytes, &self.pool);
        }
    }

    /// A name that somebody already holds: the error about the name, with a free name close to it to offer in its place.
    pub fn name_taken_error(&self, conn: u64, message: &str, suggestion: Option<String>) {
        let mut value = json!({ "type": "error", "message": message, "field": "name" });
        if let Some(suggestion) = suggestion {
            value["suggestion"] = json!(suggestion);
        }
        self.send_value(conn, &value);
    }

    pub fn error(&self, conn: u64, message: &str) {
        // An error about the name says so, so the client can show it under the name field and nowhere else.
        let value = if is_name_refusal(message) {
            json!({ "type": "error", "message": message, "field": "name" })
        } else if is_password_refusal(message) {
            json!({ "type": "error", "message": message, "field": "password" })
        } else {
            json!({ "type": "error", "message": message })
        };
        self.send_value(conn, &value);
    }
}
