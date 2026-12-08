//! The daily-challenge leaderboard: the best run each player reported for a day, in one SQLite-
//! compatible file beside the relay. One row per player and day; the sweeper drops the days that
//! have rolled past. A player is an address and a name: everyone behind one VPN or carrier NAT
//! shares an address, and must not overwrite each other's runs.
//!
//! Storage is `turso`, the Rust engine, so the build needs no C for it — the TLS stack is the only
//! part that does. Its API is async, so every call here is: the relay's daily messages are served
//! from the connection task, which can await, rather than from the synchronous room dispatch.
//!
//! A run is reported by the player's own browser, and the relay has no way to fly it again — the
//! score is taken at face value. What the board does hold to is one row per player and day (a later
//! run under the same name only overwrites a worse one), at most `NAMES_PER_CLIENT` names from one
//! address a day, the score range the client also enforces, and the name cleanup in `protocol`; a
//! day's board is then a plain sorted read.
//!
//! Beside the runs sits the shot of the day: the one shot that paid the most of all the runs posted
//! that day, whoever fired it. It is what a run brought along, at the same face value: the aim to fly
//! it again by, and its path to draw without flying it.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use tracing::{info, warn};
use turso::{Connection, Database};

use crate::pseudonym::Pseudonyms;

/// How many runs a day's board hands back.
pub const BOARD_SIZE: usize = 50;
/// Days a run is kept before the sweeper drops it.
pub const DEFAULT_KEEP_DAYS: i64 = 7;
/// The sweeper runs at most this often, however busy the relay is.
const PRUNE_INTERVAL_SECS: i64 = 6 * 60 * 60;

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS daily_scores (
     day    TEXT    NOT NULL,
     player TEXT    NOT NULL,
     name   TEXT    NOT NULL,
     score  INTEGER NOT NULL,
     at     INTEGER NOT NULL,
     PRIMARY KEY (day, player)
 )";

const SHOT_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS daily_shots (
     day     TEXT    NOT NULL PRIMARY KEY,
     name    TEXT    NOT NULL,
     points  INTEGER NOT NULL,
     sector  INTEGER NOT NULL,
     down    TEXT    NOT NULL,
     attempt INTEGER NOT NULL,
     left    INTEGER NOT NULL,
     angle   REAL    NOT NULL,
     power   REAL    NOT NULL,
     trail   TEXT    NOT NULL,
     at      INTEGER NOT NULL
 )";

/// A worse run than the one already posted for that day stays out; a better one takes the score
/// with it. The name is part of the player, so it never changes in place.
const UPSERT: &str =
    "INSERT INTO daily_scores (day, player, name, score, at) VALUES (?1, ?2, ?3, ?4, ?5)
 ON CONFLICT(day, player) DO UPDATE
     SET score = excluded.score, at = excluded.at
     WHERE excluded.score > daily_scores.score";

/// One row per day: a shot only takes the day from one that paid less, so of equals the first stays.
const SHOT_UPSERT: &str =
    "INSERT INTO daily_shots (day, name, points, sector, down, attempt, left, angle, power, trail, at, terrain)
 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
 ON CONFLICT(day) DO UPDATE
     SET name = excluded.name, points = excluded.points, sector = excluded.sector, down = excluded.down,
         attempt = excluded.attempt, left = excluded.left, angle = excluded.angle, power = excluded.power,
         trail = excluded.trail, at = excluded.at, terrain = excluded.terrain
     WHERE excluded.points > daily_shots.points";

const SHOT_OF_DAY: &str =
    "SELECT name, points, sector, down, attempt, left, angle, power, trail, terrain FROM daily_shots WHERE day = ?1";

/// The same total order the caller's own rank is counted with, so the two can never disagree.
const TOP_LIST: &str = "SELECT name, score FROM daily_scores WHERE day = ?1
 ORDER BY score DESC, at ASC, player ASC LIMIT ?2";

const OWN_ENTRY: &str = "SELECT name, score, at FROM daily_scores WHERE day = ?1 AND player = ?2";

const AHEAD: &str = "SELECT COUNT(*) FROM daily_scores WHERE day = ?1 AND (
     score > ?2 OR (score = ?2 AND (at < ?3 OR (at = ?3 AND player < ?4))))";

/// The cutoff is a calendar day, so a board from an earlier day goes whether it saw traffic or not.
const PRUNE: &str = "DELETE FROM daily_scores WHERE day < date('now', ?1)";
const PRUNE_SHOTS: &str = "DELETE FROM daily_shots WHERE day < date('now', ?1)";

/// One run on a day's board.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    /// Place on the board, 1 = best.
    pub rank: usize,
    pub name: String,
    pub score: i64,
}

/// The shot a run brought along: what it paid, what the field looked like, and how it was aimed.
#[derive(Clone, Debug, PartialEq)]
pub struct Shot {
    pub points: i64,
    /// The sector it was fired in, from 0.
    pub sector: i64,
    /// The targets already down when it was fired.
    pub down: Vec<i64>,
    /// Shots spent on the target so far, this one included: what the shot's factor is read from.
    pub attempt: i64,
    /// Shots the sector still had after this one.
    pub left: i64,
    pub angle: f64,
    pub power: f64,
    /// Its path, flat `[x0, y0, x1, y1, …]`.
    pub trail: Vec<f64>,
    /// Instabil damage, in the original layout's planet order.
    pub terrain: Vec<i64>,
}

/// The shot of a day, and who fired it.
#[derive(Clone, Debug, PartialEq)]
pub struct ShotOfDay {
    pub name: String,
    pub shot: Shot,
}

/// A day's board as one client sees it: the best runs, the caller's own run if it has one, and the
/// shot of the day.
#[derive(Clone, Debug, PartialEq)]
pub struct Board {
    pub entries: Vec<Entry>,
    pub you: Option<Entry>,
    pub shot: Option<ShotOfDay>,
}

pub struct Leaderboard {
    /// Held with the connection: the database owns the pager behind it.
    _database: Database,
    conn: Connection,
    /// The per-process hashing key: a player is the hash of their address, name and the day, so no
    /// address is ever written down. A restart (a deploy) forgets the key, and with it who posted
    /// what — at worst someone posts a second run for the same day.
    players: Pseudonyms,
    /// How many days a board is kept.
    keep_days: i64,
    last_prune: AtomicI64,
    /// Who has posted under how many names today, in memory only like the key above.
    names: parking_lot::Mutex<Names>,
    /// Each day's top list as last read, handed out for `TOP_FRESH`; a run posted to a day drops it.
    tops: parking_lot::Mutex<HashMap<String, TopList>>,
}

/// What a day's board shows everybody alike.
struct Top {
    entries: Vec<Entry>,
    shot: Option<ShotOfDay>,
}

/// A day's top list and shot, and when they were read.
type TopList = (Instant, Arc<Top>);

/// How long a day's top list is handed out again before it is read anew.
const TOP_FRESH: Duration = Duration::from_secs(1);

/// How many names one client (an address) may post under on one day. The name tells the people
/// behind a shared address apart, so the limit has to leave room for a household or a VPN exit, yet
/// stay well under `BOARD_SIZE`: one address must not be able to fill the board by itself.
pub const NAMES_PER_CLIENT: usize = 10;

/// The players one client has posted as, by day and then client: what `Leaderboard::admit` counts.
type Names = HashMap<String, HashMap<String, HashSet<String>>>;

impl Leaderboard {
    /// Open the board in the relay's database, creating its table. A board that cannot be opened is
    /// a deployment error, not something to run without.
    pub async fn open(database: &Database, keep_days: i64) -> turso::Result<Self> {
        let database = database.clone();
        let conn = database.connect()?;
        conn.execute("PRAGMA synchronous = NORMAL", ()).await?;
        conn.busy_timeout(Duration::from_secs(2))?;
        conn.execute(SCHEMA, ()).await?;
        conn.execute(SHOT_SCHEMA, ()).await?;
        // Upgrade existing boards as well as fresh databases; old shots keep an empty damage map.
        let mut columns = conn.query("PRAGMA table_info(daily_shots)", ()).await?;
        let mut has_terrain = false;
        while let Some(column) = columns.next().await? {
            has_terrain |= column.get::<String>(1)? == "terrain";
        }
        drop(columns);
        if !has_terrain {
            conn.execute(
                "ALTER TABLE daily_shots ADD COLUMN terrain TEXT NOT NULL DEFAULT '[]'",
                (),
            )
            .await?;
        }
        Ok(Self {
            _database: database,
            conn,
            players: Pseudonyms::new(),
            keep_days: keep_days.max(1),
            last_prune: AtomicI64::new(0),
            names: parking_lot::Mutex::new(HashMap::new()),
            tops: parking_lot::Mutex::new(HashMap::new()),
        })
    }

    /// Whether `day` has a board here, seen from `today` (both as days since 1970): one of the days
    /// that are kept, or tomorrow, which is already today for a player east of UTC. A run for any
    /// other day would only be a row the sweeper takes years to reach.
    pub fn keeps(&self, day: &str, today: i64) -> bool {
        day_number(day).is_some_and(|day| (today - self.keep_days..=today + 1).contains(&day))
    }

    /// Whether this address may post under this name today: a name it has posted under already, or
    /// a new one while it is under `NAMES_PER_CLIENT`. A new name is counted at once, so ask only
    /// for a run that is going to be written. Nothing but hashes is held, and only in memory.
    pub fn admit(&self, day: &str, ip: IpAddr, name: &str) -> bool {
        let client = self.players.player(day, ip);
        let player = self.player(day, ip, name);
        let mut names = self.names.lock();
        let posted = names
            .entry(day.to_owned())
            .or_default()
            .entry(client)
            .or_default();
        posted.contains(&player) || (posted.len() < NAMES_PER_CLIENT && posted.insert(player))
    }

    /// A board in memory, for the relay's own tests: they have no business writing files.
    #[cfg(test)]
    pub async fn in_memory() -> Self {
        let database = crate::db::open(":memory:")
            .await
            .expect("an in-memory database opens");
        Self::open(&database, DEFAULT_KEEP_DAYS)
            .await
            .expect("an in-memory board opens")
    }

    /// Post a run and hand back the board it landed on. Its shot goes for the shot of the day on its
    /// own merit: a run that does not beat the player's best can still hold the day's best shot.
    pub async fn submit(
        &self,
        day: &str,
        name: &str,
        score: i64,
        shot: Option<&Shot>,
        ip: IpAddr,
    ) -> turso::Result<Board> {
        let player = self.player(day, ip, name);
        self.conn
            .execute(UPSERT, (day, player.as_str(), name, score, now_unix()))
            .await?;
        // The run is on the board by now: a shot that cannot be kept must not report the post as failed.
        if let Some(shot) = shot {
            if let Err(err) = self.submit_shot(day, name, shot).await {
                warn!(%err, "shot of the day write failed");
            }
        }
        // The poster sees their own run on the list.
        self.tops.lock().remove(day);
        self.board(day, ip, Some(name)).await
    }

    async fn submit_shot(&self, day: &str, name: &str, shot: &Shot) -> turso::Result<()> {
        self.conn
            .execute(
                SHOT_UPSERT,
                (
                    day,
                    name,
                    shot.points,
                    shot.sector,
                    Value::from(shot.down.clone()).to_string(),
                    shot.attempt,
                    shot.left,
                    shot.angle,
                    shot.power,
                    Value::from(shot.trail.clone()).to_string(),
                    now_unix(),
                    Value::from(shot.terrain.clone()).to_string(),
                ),
            )
            .await?;
        Ok(())
    }

    /// A day's board: the best runs, where the caller's own run sits if they gave the name they post
    /// under, and the shot of the day.
    pub async fn board(&self, day: &str, ip: IpAddr, name: Option<&str>) -> turso::Result<Board> {
        let top = self.top(day).await?;
        let you = match name {
            Some(name) => self.own_entry(day, &self.player(day, ip, name)).await?,
            None => None,
        };
        Ok(Board {
            entries: top.entries.clone(),
            you,
            shot: top.shot.clone(),
        })
    }

    /// A day's best runs and best shot, read at most once per `TOP_FRESH` however many look.
    async fn top(&self, day: &str) -> turso::Result<Arc<Top>> {
        let now = Instant::now();
        if let Some((read, top)) = self.tops.lock().get(day) {
            if now.duration_since(*read) < TOP_FRESH {
                return Ok(top.clone());
            }
        }
        let mut rows = self.conn.query(TOP_LIST, (day, BOARD_SIZE as i64)).await?;
        let mut entries = Vec::new();
        while let Some(row) = rows.next().await? {
            entries.push(Entry {
                rank: entries.len() + 1,
                name: row.get::<String>(0)?,
                score: row.get::<i64>(1)?,
            });
        }
        let top = Arc::new(Top {
            entries,
            shot: self.shot_of_day(day).await?,
        });
        let mut tops = self.tops.lock();
        tops.retain(|_, (read, _)| now.duration_since(*read) < TOP_FRESH);
        tops.insert(day.to_owned(), (now, top.clone()));
        Ok(top)
    }

    async fn shot_of_day(&self, day: &str) -> turso::Result<Option<ShotOfDay>> {
        let mut rows = self.conn.query(SHOT_OF_DAY, (day,)).await?;
        let Some(row) = rows.next().await? else {
            return Ok(None);
        };
        Ok(Some(ShotOfDay {
            name: row.get::<String>(0)?,
            shot: Shot {
                points: row.get::<i64>(1)?,
                sector: row.get::<i64>(2)?,
                down: serde_json::from_str(&row.get::<String>(3)?).unwrap_or_default(),
                attempt: row.get::<i64>(4)?,
                left: row.get::<i64>(5)?,
                angle: row.get::<f64>(6)?,
                power: row.get::<f64>(7)?,
                trail: serde_json::from_str(&row.get::<String>(8)?).unwrap_or_default(),
                terrain: serde_json::from_str(&row.get::<String>(9)?).unwrap_or_default(),
            },
        }))
    }

    /// The caller's own run, wherever it sits on the board — the top list stops at `BOARD_SIZE`.
    async fn own_entry(&self, day: &str, player: &str) -> turso::Result<Option<Entry>> {
        let mut rows = self.conn.query(OWN_ENTRY, (day, player)).await?;
        let Some(row) = rows.next().await? else {
            return Ok(None);
        };
        let (name, score, at) = (
            row.get::<String>(0)?,
            row.get::<i64>(1)?,
            row.get::<i64>(2)?,
        );
        let rank = self.rank_of(day, player, score, at).await?;
        Ok(Some(Entry { rank, name, score }))
    }

    /// How many runs sort ahead of this one, by the board's own ordering.
    async fn rank_of(&self, day: &str, player: &str, score: i64, at: i64) -> turso::Result<usize> {
        let mut rows = self.conn.query(AHEAD, (day, score, at, player)).await?;
        let ahead = match rows.next().await? {
            Some(row) => row.get::<i64>(0)?,
            None => 0,
        };
        Ok(ahead as usize + 1)
    }

    /// Drop the boards of the days older than `keep_days`; returns how many runs went.
    pub async fn prune(&self, keep_days: i64) -> turso::Result<u64> {
        let cutoff = format!("-{} days", keep_days.max(1));
        let removed = self.conn.execute(PRUNE, (cutoff.as_str(),)).await;
        if let Err(err) = self.conn.execute(PRUNE_SHOTS, (cutoff.as_str(),)).await {
            warn!(%err, "shot of the day prune failed");
        }
        // A list read before the sweep would show runs that are gone.
        self.tops.lock().clear();
        let oldest = today() - keep_days.max(1);
        self.names
            .lock()
            .retain(|day, _| day_number(day).is_some_and(|day| day >= oldest));
        removed
    }

    /// Called from the relay's sweep: prune once in a while, and never let a failure stop the relay.
    pub async fn prune_if_due(&self) {
        let now = now_unix();
        if now - self.last_prune.load(Ordering::Relaxed) < PRUNE_INTERVAL_SECS {
            return;
        }
        self.last_prune.store(now, Ordering::Relaxed);
        match self.prune(self.keep_days).await {
            Ok(0) => {}
            Ok(removed) => info!(removed, "leaderboard pruned"),
            Err(err) => warn!(%err, "leaderboard prune failed"),
        }
    }

    /// Who posted this run: the address, the name and the day, hashed so the address is not kept.
    fn player(&self, day: &str, ip: IpAddr, name: &str) -> String {
        self.players.player((day, name), ip)
    }
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|since| since.as_secs() as i64)
        .unwrap_or(0)
}

/// Today in UTC, as days since 1970-01-01.
pub fn today() -> i64 {
    now_unix().div_euclid(24 * 60 * 60)
}

/// A `YYYY-MM-DD` day as days since 1970-01-01 (the proleptic Gregorian calendar), or None when it
/// is not one.
pub fn day_number(day: &str) -> Option<i64> {
    let bytes = day.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: i64 = day[0..4].parse().ok()?;
    let month: i64 = day[5..7].parse().ok()?;
    let date: i64 = day[8..10].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&date) {
        return None;
    }
    // Howard Hinnant's days_from_civil.
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + date - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * 146_097 + day_of_era - 719_468)
}

/// The `YYYY-MM-DD` of a day since 1970-01-01: `day_number` the other way round.
pub fn day_key(days: i64) -> String {
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * day_of_year + 2) / 153;
    let date = day_of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{date:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(last: u8) -> IpAddr {
        IpAddr::from([10, 0, 0, last])
    }

    const DAY: &str = "2026-10-19";

    #[test]
    fn days_count_from_1970_and_back() {
        assert_eq!(day_number("1970-01-01"), Some(0));
        assert_eq!(day_number("2000-03-01"), Some(11_017));
        assert_eq!(day_number("2026-10-19"), Some(20_745));
        assert_eq!(day_number("2026-13-01"), None);
        assert_eq!(day_number("today"), None);
        for days in [0, 11_016, 11_017, 20_745, 59, 60, 425] {
            assert_eq!(day_number(&day_key(days)), Some(days));
        }
        assert_eq!(day_key(20_745), "2026-10-19");
    }

    #[tokio::test]
    async fn a_board_is_open_for_the_days_it_keeps_and_tomorrow() {
        let board = Leaderboard::in_memory().await;
        let today = day_number(DAY).unwrap();
        assert!(board.keeps(DAY, today));
        assert!(board.keeps("2026-10-20", today), "tomorrow east of UTC");
        assert!(!board.keeps("2026-10-21", today));
        assert!(board.keeps("2026-10-12", today), "the oldest day kept");
        assert!(!board.keeps("2026-10-11", today));
        assert!(!board.keeps("2999-12-31", today));
    }

    #[tokio::test]
    async fn a_posted_run_is_on_the_list_at_once_though_the_list_is_kept_a_moment() {
        let board = Leaderboard::in_memory().await;
        board.submit(DAY, "Ada", 1200, None, ip(1)).await.unwrap();
        // Read and kept …
        assert_eq!(
            board.board(DAY, ip(9), None).await.unwrap().entries.len(),
            1
        );
        // … yet the next run shows up straight away.
        let posted = board.submit(DAY, "Grace", 3400, None, ip(2)).await.unwrap();
        assert_eq!(posted.entries[0].name, "Grace");
        assert_eq!(
            board.board(DAY, ip(9), None).await.unwrap().entries.len(),
            2
        );
    }

    #[tokio::test]
    async fn a_board_ranks_the_best_run_first() {
        let board = Leaderboard::in_memory().await;
        board.submit(DAY, "Ada", 1200, None, ip(1)).await.unwrap();
        board.submit(DAY, "Grace", 3400, None, ip(2)).await.unwrap();
        board.submit(DAY, "Alan", 800, None, ip(3)).await.unwrap();

        let seen = board.board(DAY, ip(1), None).await.unwrap();
        let names: Vec<&str> = seen.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Grace", "Ada", "Alan"]);
        assert_eq!(
            seen.entries.iter().map(|e| e.rank).collect::<Vec<_>>(),
            [1, 2, 3]
        );
    }

    #[tokio::test]
    async fn the_same_player_keeps_only_their_best_run_that_day() {
        let board = Leaderboard::in_memory().await;
        board.submit(DAY, "Ada", 1200, None, ip(1)).await.unwrap();
        board.submit(DAY, "Ada", 900, None, ip(1)).await.unwrap();

        // A worse run does not overwrite the one already posted.
        let seen = board.board(DAY, ip(1), None).await.unwrap();
        assert_eq!(seen.entries.len(), 1);
        assert_eq!(seen.entries[0].score, 1200);

        // A better one does.
        board.submit(DAY, "Ada", 2000, None, ip(1)).await.unwrap();
        let seen = board.board(DAY, ip(1), Some("Ada")).await.unwrap();
        assert_eq!(seen.entries.len(), 1);
        assert_eq!(seen.entries[0].score, 2000);
        assert_eq!(seen.you.unwrap().score, 2000);
    }

    #[tokio::test]
    async fn one_address_may_post_under_only_so_many_names_a_day() {
        let board = Leaderboard::in_memory().await;
        for n in 0..NAMES_PER_CLIENT {
            assert!(board.admit(DAY, ip(1), &format!("Player {n}")));
        }
        // An eleventh name is turned away, a name already posted under is not.
        assert!(!board.admit(DAY, ip(1), "One too many"));
        assert!(board.admit(DAY, ip(1), "Player 0"));
        // Another address, and another day, have their own count.
        assert!(board.admit(DAY, ip(2), "One too many"));
        assert!(board.admit("2026-10-18", ip(1), "One too many"));
    }

    #[tokio::test]
    async fn the_sweep_forgets_the_names_of_days_it_drops() {
        let board = Leaderboard::in_memory().await;
        let today = day_key(today());
        assert!(board.admit("2020-01-01", ip(1), "Ada"));
        assert!(board.admit(&today, ip(1), "Ada"));
        board.prune(DEFAULT_KEEP_DAYS).await.unwrap();
        let names = board.names.lock();
        assert!(!names.contains_key("2020-01-01"));
        assert!(names.contains_key(&today));
    }

    #[tokio::test]
    async fn two_names_behind_one_address_are_two_players() {
        // One VPN exit, two people: the better run must not take the other's row.
        let board = Leaderboard::in_memory().await;
        board.submit(DAY, "Ada", 1200, None, ip(1)).await.unwrap();
        board.submit(DAY, "Grace", 3400, None, ip(1)).await.unwrap();
        board.submit(DAY, "Alan", 800, None, ip(1)).await.unwrap();

        let seen = board.board(DAY, ip(1), Some("Ada")).await.unwrap();
        let names: Vec<&str> = seen.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Grace", "Ada", "Alan"]);
        assert_eq!(seen.you.unwrap().score, 1200);
        // Only the name a player posts under finds their run; a look without one finds none.
        assert!(board.board(DAY, ip(1), None).await.unwrap().you.is_none());
        assert!(board
            .board(DAY, ip(1), Some("Edsger"))
            .await
            .unwrap()
            .you
            .is_none());
    }

    #[tokio::test]
    async fn a_player_sees_their_own_rank_even_from_outside_the_top_list() {
        let board = Leaderboard::in_memory().await;
        board.submit(DAY, "Ada", 10, None, ip(1)).await.unwrap();
        for last in 2..=BOARD_SIZE as u8 + 2 {
            board
                .submit(DAY, &format!("p{last}"), 100 + last as i64, None, ip(last))
                .await
                .unwrap();
        }

        let seen = board.board(DAY, ip(1), Some("Ada")).await.unwrap();
        assert_eq!(seen.entries.len(), BOARD_SIZE);
        assert_eq!(
            seen.you,
            Some(Entry {
                rank: BOARD_SIZE + 2,
                name: "Ada".into(),
                score: 10,
            })
        );
        // The caller's rank is the one the board would put them at.
        assert!(seen.entries.iter().all(|e| e.score > 10));
    }

    #[tokio::test]
    async fn a_day_without_runs_is_empty_and_a_visitor_has_no_rank() {
        let board = Leaderboard::in_memory().await;
        board.submit(DAY, "Ada", 1200, None, ip(1)).await.unwrap();
        let other_day = board.board("2026-10-18", ip(1), Some("Ada")).await.unwrap();
        assert!(other_day.entries.is_empty());
        assert!(other_day.you.is_none());
    }

    fn shot(points: i64) -> Shot {
        Shot {
            points,
            sector: 2,
            down: vec![1, 3],
            attempt: 2,
            left: 1,
            angle: 123.25,
            power: 61.5,
            trail: vec![10.5, 20.0, 30.0, 40.5],
            terrain: vec![0, 2, 5],
        }
    }

    #[tokio::test]
    async fn old_boards_gain_terrain_without_losing_their_shot() {
        let database = crate::db::open(":memory:").await.unwrap();
        let conn = database.connect().unwrap();
        conn.execute(SHOT_SCHEMA, ()).await.unwrap();
        conn.execute("INSERT INTO daily_shots VALUES (?1, 'Ada', 800, 2, '[1,3]', 2, 1, 123.25, 61.5, '[10.5,20,30,40.5]', 1)", (DAY,)).await.unwrap();
        let board = Leaderboard::open(&database, DEFAULT_KEEP_DAYS)
            .await
            .unwrap();
        let old = board
            .board(DAY, ip(1), None)
            .await
            .unwrap()
            .shot
            .unwrap()
            .shot;
        let mut expected = shot(800);
        expected.terrain.clear();
        assert_eq!(old, expected);
        let damaged = shot(900);
        let seen = board
            .submit(DAY, "Ada", 1000, Some(&damaged), ip(1))
            .await
            .unwrap();
        assert_eq!(seen.shot.unwrap().shot, damaged);
        // Opening an upgraded database again is harmless.
        let reopened = Leaderboard::open(&database, DEFAULT_KEEP_DAYS)
            .await
            .unwrap();
        assert_eq!(
            reopened
                .board(DAY, ip(2), None)
                .await
                .unwrap()
                .shot
                .unwrap()
                .shot,
            damaged
        );
    }

    #[tokio::test]
    async fn a_day_keeps_one_best_shot_whoever_fired_it() {
        let board = Leaderboard::in_memory().await;
        assert!(board.board(DAY, ip(1), None).await.unwrap().shot.is_none());

        let seen = board
            .submit(DAY, "Ada", 1200, Some(&shot(500)), ip(1))
            .await
            .unwrap();
        assert_eq!(
            seen.shot,
            Some(ShotOfDay {
                name: "Ada".into(),
                shot: shot(500)
            })
        );

        // Another player's weaker shot stays out, and so does a run with none; of equals the first stays.
        board
            .submit(DAY, "Grace", 9000, Some(&shot(400)), ip(2))
            .await
            .unwrap();
        board.submit(DAY, "Alan", 9500, None, ip(3)).await.unwrap();
        board
            .submit(DAY, "Edsger", 100, Some(&shot(500)), ip(4))
            .await
            .unwrap();
        assert_eq!(
            board
                .board(DAY, ip(9), None)
                .await
                .unwrap()
                .shot
                .unwrap()
                .name,
            "Ada"
        );

        // A better one takes the day, even from a run that is no better than the one its player posted.
        board.submit(DAY, "Ada", 3000, None, ip(1)).await.unwrap();
        let seen = board
            .submit(DAY, "Ada", 10, Some(&shot(900)), ip(1))
            .await
            .unwrap();
        assert_eq!(seen.shot.unwrap().shot.points, 900);
        assert_eq!(seen.you.unwrap().score, 3000);

        let count: i64 = {
            let mut rows = board
                .conn
                .query("SELECT COUNT(*) FROM daily_shots", ())
                .await
                .unwrap();
            rows.next().await.unwrap().unwrap().get::<i64>(0).unwrap()
        };
        assert_eq!(count, 1);
        // Another day has a shot of its own.
        assert!(board
            .board("2026-10-18", ip(1), None)
            .await
            .unwrap()
            .shot
            .is_none());
    }

    #[tokio::test]
    async fn a_shot_that_cannot_be_written_does_not_fail_the_run() {
        let board = Leaderboard::in_memory().await;
        board
            .conn
            .execute(
                "CREATE TRIGGER no_shots BEFORE INSERT ON daily_shots BEGIN SELECT RAISE(ABORT, 'no'); END",
                (),
            )
            .await
            .unwrap();

        let seen = board
            .submit(DAY, "Ada", 1200, Some(&shot(500)), ip(1))
            .await
            .unwrap();
        assert_eq!(seen.you.unwrap().score, 1200);
        assert!(seen.shot.is_none());
    }

    #[tokio::test]
    async fn the_sweeper_drops_the_boards_of_past_days() {
        let board = Leaderboard::in_memory().await;
        let today: String = {
            let mut rows = board.conn.query("SELECT date('now')", ()).await.unwrap();
            rows.next()
                .await
                .unwrap()
                .unwrap()
                .get::<String>(0)
                .unwrap()
        };
        board
            .submit(&today, "Ada", 1200, None, ip(1))
            .await
            .unwrap();
        board
            .submit("2020-01-01", "Ada", 900, Some(&shot(50)), ip(1))
            .await
            .unwrap();

        // Only the board of a day older than the window goes.
        let removed = board.prune(DEFAULT_KEEP_DAYS).await.unwrap();
        assert_eq!(removed, 1);
        assert!(board
            .board("2020-01-01", ip(1), None)
            .await
            .unwrap()
            .shot
            .is_none());
        assert_eq!(
            board
                .board(&today, ip(1), None)
                .await
                .unwrap()
                .entries
                .len(),
            1
        );
        assert!(board
            .board("2020-01-01", ip(1), None)
            .await
            .unwrap()
            .entries
            .is_empty());
    }
}
