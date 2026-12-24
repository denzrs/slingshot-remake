//! The WebSocket relay for online games.
//!
//! It also caps concurrent connections and throttles fresh connections per IP, alongside the
//! per-connection 300 msg/s and 2 MiB/s limits.

mod admission;
mod auth;
mod backup;
mod codec;
mod command;
mod config;
mod connection;
mod cosmetics;
mod db;
mod leaderboard;
mod manifest;
mod pass;
mod protocol;
mod pseudonym;
mod report;
mod room;
mod router;
mod stats;
mod tls;
mod tournament;
mod wire;
mod worlds;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::net::TcpListener;
use tracing::{error, info, warn};

use crate::admission::{client_of, AdmissionGuard};
use crate::auth::{ScryptSlots, MAX_CONCURRENT_SCRYPTS};
use crate::backup::{Backups, DEFAULT_KEEP as DEFAULT_BACKUP_KEEP};
use crate::codec::{OutboundPool, DEFAULT_OUTBOUND_BYTES_TOTAL};
use crate::config::{
    env_flag, env_parse, DEFAULT_CONNECTIONS_PER_IP_PER_SECOND, DEFAULT_MAX_CONNECTIONS,
    DEFAULT_MAX_CONNECTIONS_PER_IP, DEFAULT_PORT, HANDSHAKE_TIMEOUT, MAX_BYTES_PER_SECOND,
    MAX_MESSAGES_PER_SECOND,
};
use crate::connection::{handle_connection, Shared};
use crate::leaderboard::{Leaderboard, DEFAULT_KEEP_DAYS};
use crate::room::{RoomManager, DEFAULT_DB_REQUESTS_PER_MINUTE, LOBBY_INTERVAL};
use crate::stats::{Stats, DEFAULT_KEEP_DAYS as DEFAULT_STATS_KEEP_DAYS, DEFAULT_ROWS_PER_DAY};
use crate::tls::load_tls;

#[tokio::main]
async fn main() {
    use std::io::IsTerminal;
    tracing_subscriber::fmt()
        .with_ansi(std::io::stdout().is_terminal())
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    // What extensions may add: one manifest (`EXTENSIONS_FILE` or `EXTENSIONS`) or, kind by kind, the variables it replaces. A mistake stops
    // the relay. The game's own need no entry for any kind; nothing else is let in.
    let manifest = match manifest::Manifest::from_env() {
        Ok(manifest) => manifest,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    };
    // Power-ups of extensions that rooms may lay (`extension:name`, comma separated).
    if let Some(list) = manifest.list("EXTRA_POWER_UPS") {
        protocol::allow_extra_power_ups(protocol::parse_extra_power_ups(&list));
    }
    // CPU levels of extensions that a room's CPU seats may take (`extension:name`, comma separated): the game's own need no entry.
    if let Some(list) = manifest.list("EXTRA_CPU_LEVELS") {
        protocol::allow_extra_cpu_levels(protocol::parse_extra_cpu_levels(&list));
    }
    if let Some(list) = manifest.list("EXTRA_ANOMALIES") {
        protocol::allow_extra_anomalies(protocol::parse_extra_anomalies(&list));
    }
    // Extras of extensions that games may pay on a kill and reports may name (`extension:name`, comma separated). A table pays the ones every
    // client at it has.
    if let Some(list) = manifest.list("EXTRA_BONUSES") {
        protocol::allow_extra_bonuses(protocol::parse_extra_bonuses(&list));
    }
    // Planet styles and sun kinds of extensions that a table may lay into its worlds (`extension:name`, comma separated). A table uses the
    // ones every client at it has.
    if let Some(list) = manifest.list("EXTRA_PLANET_STYLES") {
        worlds::allow(worlds::Kind::PlanetStyle, worlds::parse(&list));
    }
    if let Some(list) = manifest.list("EXTRA_SUN_KINDS") {
        worlds::allow(worlds::Kind::SunKind, worlds::parse(&list));
    }
    // Game modes of extensions that rooms may play (`extension:name`, comma separated). A mode is a room's identity, so a client plays
    // one only when it has it too.
    if let Some(list) = manifest.list("EXTRA_GAME_MODES") {
        protocol::allow_extra_game_modes(protocol::parse_extra_game_modes(&list));
    }
    // Rules of extensions that rooms may have (`extension:name=flag`, `=choice:a|b`, `=set:a|b`, comma separated). A mistake stops the
    // relay: one that misreads what its rooms may have must not start.
    if let Some(list) = manifest.list("EXTRA_RULES") {
        match protocol::parse_extra_rules(&list) {
            Ok(rules) => protocol::allow_extra_rules(rules),
            Err(error) => {
                eprintln!("EXTRA_RULES: {error}");
                std::process::exit(2);
            }
        }
    }
    // Cosmetics of extensions that players and rooms may use (`extension:name`, comma separated): avatars, tournament emblems, a room's
    // symbols and colours. The game's own need no entry; nothing else is let in.
    for kind in cosmetics::Kind::ALL {
        if let Some(list) = manifest.list(kind.env()) {
            cosmetics::allow(kind, cosmetics::parse_list(&list));
        }
    }
    // PASS_KEYS: the public keys whose passes let a client open bigger rooms. A key that cannot be read stops the relay.
    let pass_keys = match pass::PassKeys::parse(&std::env::var("PASS_KEYS").unwrap_or_default()) {
        Ok(keys) => keys,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    };
    let port = env_parse("PORT", DEFAULT_PORT);
    let max_connections = env_parse("MAX_CONNECTIONS", DEFAULT_MAX_CONNECTIONS);
    let max_per_ip = env_parse("MAX_CONNECTIONS_PER_IP", DEFAULT_MAX_CONNECTIONS_PER_IP);
    let per_ip_per_second = env_parse(
        "CONNECTIONS_PER_IP_PER_SECOND",
        DEFAULT_CONNECTIONS_PER_IP_PER_SECOND,
    );
    let max_messages_per_second = env_parse("MAX_MESSAGES_PER_SECOND", MAX_MESSAGES_PER_SECOND);
    let max_bytes_per_second = env_parse("MAX_BYTES_PER_SECOND", MAX_BYTES_PER_SECOND);
    let max_outbound_bytes = env_parse("MAX_OUTBOUND_BYTES", DEFAULT_OUTBOUND_BYTES_TOTAL);
    // Comma-separated allowlist of Origin header values (e.g. "https://game.example.com"),
    // required unless ALLOW_ALL_ORIGINS=1. Browsers always send Origin on WS handshakes,
    // so the allowlist blocks cross-site WebSocket hijacking; handshakes with no Origin
    // header are rejected too, so scripts cannot bypass the check by omitting it.
    let default_origins = if env_flag("DEV_SERVER") {
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174,http://localhost:4173,http://127.0.0.1:4173"
            .to_string()
    } else {
        String::new()
    };
    let allowed_origins: Vec<String> = std::env::var("ALLOWED_ORIGINS")
        .unwrap_or(default_origins)
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    // Fail closed: without an allowlist every cross-site page may open a WebSocket from a
    // victim's browser (WS handshakes are not same-origin protected). The explicit opt-out
    // is for LAN/dev deployments that know browsers never reach the relay.
    if allowed_origins.is_empty() && !env_flag("ALLOW_ALL_ORIGINS") {
        error!("ALLOWED_ORIGINS is not set; refusing to start (set ALLOW_ALL_ORIGINS=1 for an open relay)");
        std::process::exit(1);
    }
    if allowed_origins.is_empty() {
        warn!("no origin allowlist — cross-site browser connections are NOT restricted");
    } else {
        info!(origins = ?allowed_origins, "origin allowlist active");
    }

    // TLS_CERT/TLS_KEY: PEM certificate chain and private key. They must be set together.
    let tls = match (std::env::var("TLS_CERT"), std::env::var("TLS_KEY")) {
        (Ok(cert), Ok(key)) => Some(load_tls(&cert, &key)),
        (Err(_), Err(_)) => {
            warn!("TLS_CERT/TLS_KEY not set — serving plaintext ws; room passwords travel unencrypted");
            None
        }
        _ => {
            error!("TLS_CERT and TLS_KEY must either both be set or both be unset");
            std::process::exit(1);
        }
    };

    // --stats-demo gets its own database by default so synthetic rows can never land in the real
    // leaderboard or match statistics. STATS_DEMO_DATABASE is the only override for that mode.
    let stats_demo = std::env::args().any(|arg| arg == "--stats-demo");
    // DATABASE: the relay's one data file, for the daily-challenge board and the match statistics
    // alike (LEADERBOARD_DB, its name from when it held only the board, still works). It sits beside
    // the binary and the environment file, which a deploy never replaces — only the binary is flipped.
    let db_path = if stats_demo {
        let demo_path = std::env::var("STATS_DEMO_DATABASE")
            .unwrap_or_else(|_| "slingshot-stats-demo.db".to_string());
        let normal_paths = [
            std::env::var("DATABASE").ok(),
            std::env::var("LEADERBOARD_DB").ok(),
            Some("slingshot.db".to_string()),
        ];
        if normal_paths
            .into_iter()
            .flatten()
            .any(|normal_path| same_database_path(&demo_path, &normal_path))
        {
            error!(%demo_path, "STATS_DEMO_DATABASE must not point at the normal relay database");
            std::process::exit(1);
        }
        demo_path
    } else {
        std::env::var("DATABASE")
            .or_else(|_| std::env::var("LEADERBOARD_DB"))
            .unwrap_or_else(|_| "slingshot.db".to_string())
    };
    let keep_days = env_parse("LEADERBOARD_KEEP_DAYS", DEFAULT_KEEP_DAYS);
    // A database that cannot be opened is a deployment mistake (a bad path, a read-only directory);
    // the relay refusing to start says so, where serving on without one would not.
    let database = match db::open(&db_path).await {
        Ok(database) => database,
        Err(err) => {
            error!(%db_path, %err, "failed to open the database");
            std::process::exit(1);
        }
    };
    let boards = match Leaderboard::open(&database, keep_days).await {
        Ok(boards) => Arc::new(boards),
        Err(err) => {
            error!(%db_path, %err, "failed to open the leaderboard");
            std::process::exit(1);
        }
    };
    info!(%db_path, keep_days, "leaderboard open");

    // Match statistics are opt-in: `--stats` (or STATS=1, for a service that has no arguments to
    // give). --stats-demo implies --stats and fills its isolated database with synthetic data.
    // STATS_KEEP_DAYS is how long they are kept; the data is described in `stats`. Opened
    // like the leaderboard, and for the same reason it stops the relay.
    let stats = if stats_demo || std::env::args().any(|arg| arg == "--stats") || env_flag("STATS") {
        let stats_days = env_parse("STATS_KEEP_DAYS", DEFAULT_STATS_KEEP_DAYS);
        let rows_per_day = env_parse("STATS_ROWS_PER_DAY", DEFAULT_ROWS_PER_DAY);
        match Stats::open(&database, stats_days).await {
            Ok(stats) => {
                info!(stats_days, rows_per_day, "statistics on");
                let stats = stats.with_rows_per_day(rows_per_day);
                if stats_demo {
                    // The demo's games use an extension's power-up and anomaly; the lists the operator gave come first.
                    stats::name_demo_extras();
                    match stats.seed_demo().await {
                        Ok(games) => info!(games, %db_path, "synthetic statistics seeded"),
                        Err(err) => {
                            error!(%db_path, %err, "failed to seed synthetic statistics");
                            std::process::exit(1);
                        }
                    }
                }
                Some(Arc::new(stats))
            }
            Err(err) => {
                error!(%db_path, %err, "failed to open the statistics");
                std::process::exit(1);
            }
        }
    } else {
        info!("statistics off (start with --stats to keep them)");
        None
    };

    // BACKUP_DIR: where a daily snapshot of the database goes, the newest BACKUP_KEEP kept. Unset,
    // there are none (the tests and benchmarks start relays that should not leave files behind).
    let backups = match std::env::var("BACKUP_DIR") {
        Ok(dir) if !dir.is_empty() => {
            let keep = env_parse("BACKUP_KEEP", DEFAULT_BACKUP_KEEP);
            match Backups::open(&database, &dir, keep) {
                Ok(backups) => {
                    info!(%dir, keep, "daily database snapshots on");
                    Some(backups)
                }
                Err(err) => {
                    error!(%dir, %err, "failed to open the backup directory");
                    std::process::exit(1);
                }
            }
        }
        _ => {
            info!("database snapshots off (set BACKUP_DIR to keep them)");
            None
        }
    };

    let listener = match TcpListener::bind(("::", port)).await {
        Ok(listener) => listener,
        Err(err) => {
            error!(%port, %err, "failed to bind");
            std::process::exit(1);
        }
    };
    info!(%port, "relay listening");

    info!(max_bytes_per_second, max_outbound_bytes, "transport limits");
    let mut rooms = RoomManager::new()
        .with_outbound_pool(OutboundPool::new(max_outbound_bytes))
        .with_lobby_interval(LOBBY_INTERVAL)
        .with_rename_cooldown(std::time::Duration::from_millis(env_parse(
            "RENAME_COOLDOWN_MS",
            1000,
        )))
        .with_seat_limit(config::seat_limit_from_env())
        .with_open_seats(config::open_seats_from_env(config::seat_limit_from_env()))
        .with_pass_keys(pass_keys)
        .with_db_requests_per_minute(env_parse(
            "DB_REQUESTS_PER_MINUTE",
            DEFAULT_DB_REQUESTS_PER_MINUTE,
        ));
    if let Some(stats) = &stats {
        rooms = rooms.with_stats(stats.clone());
    }
    if env_flag("DEV_SERVER") {
        rooms = rooms.with_bots();
        info!("pretend players (?bot=) are let in");
    }
    let manager = Arc::new(Mutex::new(rooms));
    let guard = Arc::new(AdmissionGuard::new(
        max_connections,
        max_per_ip,
        per_ip_per_second,
    ));
    let next_id = Arc::new(AtomicUsize::new(1));
    let shared = Arc::new(Shared {
        manager,
        guard,
        boards,
        scrypt: ScryptSlots::new(MAX_CONCURRENT_SCRYPTS),
        allowed_origins: Arc::new(allowed_origins),
        max_messages_per_second,
        max_bytes_per_second,
    });
    // Pruning deletes rows and a snapshot copies the file; both may take a while, so they run in a
    // task of their own and the accept loop below never waits for the database.
    {
        let boards = shared.boards.clone();
        let stats = stats.clone();
        tokio::spawn(async move {
            let mut prune = tokio::time::interval(Duration::from_secs(60));
            prune.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                prune.tick().await;
                boards.prune_if_due().await;
                if let Some(stats) = &stats {
                    stats.prune_if_due().await;
                }
                if let Some(backups) = &backups {
                    backups.snapshot_if_due().await;
                }
            }
        });
    }
    let mut sweep = tokio::time::interval(Duration::from_secs(60));
    sweep.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut seats = tokio::time::interval(Duration::from_secs(2));
    seats.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // Often enough that a held-back room list goes out soon after its interval is over.
    let mut lobby = tokio::time::interval(LOBBY_INTERVAL / 5);
    lobby.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    loop {
        tokio::select! {
            _ = lobby.tick() => {
                shared.manager.lock().flush_lobby();
            }
            _ = seats.tick() => {
                shared.manager.lock().expire_seats();
            }
            _ = sweep.tick() => {
                shared.guard.sweep();
                shared.manager.lock().sweep();
                if let Some(stats) = &stats {
                    stats.sweep(std::time::Instant::now());
                }
            }
            accepted = listener.accept() => {
                let (stream, peer) = match accepted {
                    Ok(accepted) => accepted,
                    Err(err) => {
                        // Usually EMFILE: the process fd limit is below the connection cap. Don't
                        // spin hot while fd-starved. Deployments need `ulimit -n` ≥ MAX_CONNECTIONS.
                        error!(%err, "accept error");
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        continue;
                    }
                };
                // From here on the connection is its client: every per-address limit counts that.
                let client = client_of(peer.ip());
                if !shared.guard.try_admit(client) {
                    warn!("connection refused: at the connection limit");
                    drop(stream);
                    continue;
                }
                if let Err(err) = stream.set_nodelay(true) {
                    warn!(%err, "failed to enable TCP_NODELAY");
                }
                let shared = shared.clone();
                let next_id = next_id.clone();
                let tls = tls.clone();
                tokio::spawn(async move {
                    let conn_id = next_id.fetch_add(1, Ordering::Relaxed) as u64;
                    match tls {
                        Some(acceptor) => {
                            let accepted = tokio::time::timeout(HANDSHAKE_TIMEOUT, acceptor.accept(stream)).await;
                            match accepted {
                                Ok(Ok(tls_stream)) => {
                                    handle_connection(tls_stream, client, shared.as_ref().clone(), conn_id).await;
                                }
                                Ok(Err(err)) => {
                                    warn!(%err, "TLS handshake failed");
                                    shared.guard.release(client);
                                }
                                Err(_) => {
                                    warn!("TLS handshake timed out");
                                    shared.guard.release(client);
                                }
                            }
                        }
                        None => {
                            handle_connection(stream, client, shared.as_ref().clone(), conn_id).await;
                        }
                    }
                });
            }
        }
    }
}

/// Resolve equivalent paths (including symlinks) before the demo mode clears its statistics tables.
fn same_database_path(left: &str, right: &str) -> bool {
    if left == right {
        return true;
    }
    let normalize = |path: &str| {
        let path = std::path::Path::new(path);
        if let Ok(canonical) = std::fs::canonicalize(path) {
            return Some(canonical);
        }
        let parent = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| std::path::Path::new("."));
        Some(std::fs::canonicalize(parent).ok()?.join(path.file_name()?))
    };
    normalize(left)
        .zip(normalize(right))
        .is_some_and(|(left, right)| left == right)
}
