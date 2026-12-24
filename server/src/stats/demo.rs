//! Synthetic match history for inspecting the statistics page locally. This is only reached by
//! the relay's explicit `--stats-demo` flag, which uses a separate database file by default.

use std::net::IpAddr;

use serde_json::json;

use crate::protocol::{
    allow_extra_anomalies, allow_extra_power_ups, rules_to_value, DEFAULT_RULES,
};
use crate::report::{
    BonusRound, PlacementReport, RecordRound, RoundReport, SeatRound, SeatTurn, ShotRound,
    TipRound, TurnReport, RECORD_KEYS,
};

use super::{now_unix, Job, Occupant, RoundFacts, SeatFacts, Stats, DAY_SECS};

const DEMO_TABLES: [&str; 14] = [
    "stat_bonuses",
    "stat_secrets",
    "stat_tips",
    "stat_placements",
    "stat_seat_changes",
    "stat_shots",
    "stat_turns",
    "stat_seats",
    "stat_rounds",
    "stat_matches",
    "stat_day_players",
    "stat_local_day_players",
    "stat_days",
    "stat_local_days",
];

const GAME_MODES: [&str; 3] = ["classic", "horizon", "solar"];
const CPU_LEVELS: [&str; 3] = ["easy", "hawking", "hard"];
const POWER_UPS: [Option<&str>; 5] = [
    Some("plasma"),
    Some("piercing"),
    Some("splitter"),
    Some("preview"),
    None,
];
/// The power-up and the anomaly of an extension the demo's games use, so the page has names of extensions to show. They are the two the
/// game's own examples register (`ghost-shot`, `crosswind`), so with `?ext=ghost-shot,crosswind` the page words them with their names
/// and without, by their ids.
const DEMO_POWER_UP: &str = "ghost-shot:ghost";
const DEMO_ANOMALY: &str = "crosswind:wind";

/// Names the extras the demo's games use as the ones this relay knows, unless the operator named its own (`EXTRA_POWER_UPS`,
/// `EXTRA_ANOMALIES`, which are read first: the first list a relay is given is the one it keeps). Without them the statistics'
/// facts by name would have no name to be made for.
pub fn name_demo_extras() {
    allow_extra_power_ups(vec![DEMO_POWER_UP.to_string()]);
    allow_extra_anomalies(vec![DEMO_ANOMALY.to_string()]);
}

const TITLES: [&str; 6] = [
    "hit",
    "selfHit",
    "swallowed",
    "noneLeft",
    "cleared",
    "outOfShots",
];

impl Stats {
    /// Replaces the demo database's statistics with a year of reproducible sample games.
    pub async fn seed_demo(&self) -> turso::Result<usize> {
        self.clear_demo_rows().await?;

        let now = now_unix();
        let today = now - now.rem_euclid(DAY_SECS);
        // Keep today's synthetic entries in the past even if the relay starts before noon UTC.
        let today_offset = (now - today) * 2 / 3;
        let mut games = 0;

        // A year that looks played: busier towards today, more on weekends, a quiet week now and
        // then, and games of different lengths, so the page's charts have a shape to show. Every
        // third game uses teams; modes and CPU levels vary.
        for age in 0..365_i64 {
            let day_start = today - age * DAY_SECS;
            let span = if age == 0 {
                today_offset
            } else {
                DAY_SECS * 3 / 4
            };
            let count = demo_games_on(age, day_start);
            for k in 0..count {
                let index = games;
                let id = index as u64 + 1;
                let at = day_start + span * (k + 1) / (count + 1);
                let game_mode = GAME_MODES[index % GAME_MODES.len()];
                let team_mode = index % 3 == 0;
                let rounds = 2 + (index % 4) as i64;
                let facts = demo_facts(id, index, game_mode, team_mode, false, rounds);

                for round in 1_i64..=rounds {
                    for turn in 1_i64..=2 {
                        let report = demo_turn(index, round, turn);
                        self.record_at(
                            &Job::Turn(facts.clone(), report),
                            at + (round * 3 + turn) * 60,
                        )
                        .await?;
                    }
                    let report = demo_round(index, round, team_mode, false);
                    self.record_at(
                        &Job::Round(facts.clone(), Box::new(report)),
                        at + round * 5 * 60,
                    )
                    .await?;
                }

                // The sample shots and rounds are useful for the charts and facts, but they do not
                // describe a real deterministic match. Keep their replay buttons disabled.
                self.store
                    .conn
                    .execute(
                        "UPDATE stat_matches SET replayable = 0 WHERE match_id = ?1",
                        (facts.match_id.clone(),),
                    )
                    .await?;
                games += 1;
            }
        }

        // Local games populate the second heatmap and the source switch: fewer of them, mostly
        // on weekends. Their fixture rounds are intentionally summary-only, as actual local-game
        // reports are.
        for age in 1..365_i64 {
            let day_start = today - age * DAY_SECS;
            let count = demo_games_on(age, day_start) / 3;
            for k in 0..count {
                let index = games;
                let id = index as u64 + 1;
                let game_mode = GAME_MODES[index % GAME_MODES.len()];
                let team_mode = index % 4 == 0;
                let rounds = 2 + (index % 3) as i64;
                let facts = demo_facts(id, index, game_mode, team_mode, true, rounds);
                let reports = (1_i64..=rounds)
                    .map(|round| demo_round(index, round, team_mode, true))
                    .collect();
                let at = day_start + DAY_SECS / 2 + k * 3600;
                self.record_at(&Job::Local(facts, reports), at).await?;
                games += 1;
            }
        }

        Ok(games)
    }

    async fn clear_demo_rows(&self) -> turso::Result<()> {
        let conn = &self.store.conn;
        conn.execute("BEGIN", ()).await?;
        for table in DEMO_TABLES {
            if let Err(err) = conn.execute(format!("DELETE FROM {table}"), ()).await {
                let _ = conn.execute("ROLLBACK", ()).await;
                return Err(err);
            }
        }
        if let Err(err) = conn.execute("COMMIT", ()).await {
            let _ = conn.execute("ROLLBACK", ()).await;
            return Err(err);
        }
        Ok(())
    }
}

/// How many demo games a day `age` days back (starting at `day_start`) gets: more towards today
/// and on weekends, none in an occasional quiet week, and a reproducible scatter in between.
fn demo_games_on(age: i64, day_start: i64) -> i64 {
    if (age / 7) % 9 == 4 {
        return 0;
    }
    // 1970-01-01 was a Thursday: 2 and 3 are Saturday and Sunday.
    let weekday = (day_start / DAY_SECS).rem_euclid(7);
    let weekend = if weekday == 2 || weekday == 3 {
        2.0
    } else {
        1.0
    };
    let trend = 0.5 + 2.5 * (1.0 - age as f64 / 365.0);
    let scatter = 0.3 + ((age as u64 + 7).wrapping_mul(2_654_435_761) % 100) as f64 / 100.0 * 1.1;
    (trend * weekend * scatter).round() as i64
}

fn demo_facts(
    id: u64,
    index: usize,
    game_mode: &'static str,
    team_mode: bool,
    local: bool,
    rounds: i64,
) -> RoundFacts {
    let mut rules = DEFAULT_RULES
        .clone()
        .with("rounds", rounds.into())
        .with("betting", (!local).into())
        .with("powerUps", true.into());
    // The extension's power-up is laid in every other game and its anomaly is played in every third.
    if index.is_multiple_of(2) {
        let mut kinds = rules
            .get("powerUpKinds")
            .as_array()
            .cloned()
            .unwrap_or_default();
        kinds.push(json!(DEMO_POWER_UP));
        rules = rules.with("powerUpKinds", kinds.into());
    }
    if index.is_multiple_of(3) {
        rules = rules.with("anomalies", json!([DEMO_ANOMALY]));
    }

    let solo = index.is_multiple_of(4);
    let second = if solo {
        SeatFacts {
            occupant: Occupant::Cpu(CPU_LEVELS[(index / 2) % CPU_LEVELS.len()]),
            team: team_mode.then_some(1),
        }
    } else {
        demo_person(index + 1, team_mode.then_some(1))
    };
    let seats = vec![
        demo_person(index, team_mode.then_some(0)),
        second,
        SeatFacts {
            occupant: Occupant::Cpu(CPU_LEVELS[index % CPU_LEVELS.len()]),
            team: team_mode.then_some(0),
        },
    ];

    RoundFacts {
        room_id: format!("{id:032x}"),
        match_id: format!("{id:016x}"),
        seed: id as u32,
        extras: None,
        game_mode,
        mode: if team_mode { "team" } else { "ffa" },
        rules: rules_to_value(&rules),
        spectators: index % 6,
        seats,
        local,
        quick: false,
    }
}

fn demo_person(index: usize, team: Option<u8>) -> SeatFacts {
    // TEST-NET-1 is reserved for documentation and cannot identify a real player.
    let address = [192, 0, 2, (index % 200 + 1) as u8];
    SeatFacts {
        occupant: Occupant::Person {
            ip: IpAddr::from(address),
            name: format!("Demo pilot {}", index % 8 + 1),
        },
        team,
    }
}

fn demo_turn(index: usize, round: i64, turn: i64) -> TurnReport {
    let shots = (0..3)
        .map(|seat| {
            // The extension's power-up is laid in half of the games and rides on every fifth of their shots; those that carry it
            // hit twice as often as the others.
            let ghost = index.is_multiple_of(2) && (index + seat + turn as usize).is_multiple_of(5);
            let mut sample = (index + round as usize + turn as usize + seat) % 5;
            if ghost && !(index + round as usize).is_multiple_of(3) {
                sample = 0;
            }
            let (resolution, hit_kind, hits, hit_seat, points) = match sample {
                0 => ("ship", Some("enemy"), 1, Some((seat + 1) % 3), 240),
                1 => ("planet", None, 0, None, 0),
                2 => ("ship", Some("self"), 1, Some(seat), -50),
                3 => ("lost", None, 0, None, 0),
                _ => ("clash", None, 0, None, 0),
            };
            let mut power_up = POWER_UPS[(index + seat + turn as usize) % POWER_UPS.len()];
            if ghost {
                power_up = Some(DEMO_POWER_UP);
            }
            ShotRound {
                n: (turn - 1) * 3 + seat as i64 + 1,
                turn,
                seat,
                angle: -145.0 + ((index * 13 + seat * 47) % 290) as f64,
                power: 15.0 + ((index + seat * 5 + turn as usize * 3) % 18) as f64 * 5.0,
                power_up,
                fork: false,
                rider: match power_up {
                    Some("preview") => Some("preview"),
                    Some("piercing") => Some("piercing"),
                    Some("plasma") => Some("plasma"),
                    Some(DEMO_POWER_UP) => Some(DEMO_POWER_UP),
                    _ => None,
                },
                fan: (power_up == Some("splitter")).then_some(seat as i64 + 1),
                split_at: (power_up == Some("splitter")).then_some(90),
                resolution: Some(resolution),
                hits,
                hit_seat,
                hit_kind,
                points,
            }
        })
        .collect();

    let placements = ["blackhole", "wormhole", "nebula", "planetkiller"]
        .into_iter()
        .enumerate()
        .map(|(n, kind)| PlacementReport {
            seat: (index + n) % 3,
            kind,
            x: Some(160.0 + (index * 17 + n * 37) as f64),
            y: Some(100.0 + (index * 11 + n * 29) as f64),
            x2: (kind == "wormhole").then_some(500.0),
            y2: (kind == "wormhole").then_some(260.0),
            planet: (kind == "planetkiller").then_some((index % 5) as i64),
        })
        .collect();

    TurnReport {
        round,
        turn,
        seats: (0..3)
            .map(|seat| SeatTurn {
                score: (round - 1) * 1_000 + turn * 200 + seat as i64 * 90,
                alive: true,
            })
            .collect(),
        shots,
        placements: Some(placements),
    }
}

fn demo_round(index: usize, round: i64, team_mode: bool, local: bool) -> RoundReport {
    let winning_seat = (index + round as usize) % 3;
    let winning_team = ((index + round as usize) % 2) as u8;
    let seats = (0..3)
        .map(|seat| {
            let won = if team_mode {
                (seat == 0 || seat == 2) == (winning_team == 0)
            } else {
                seat == winning_seat
            };
            SeatRound {
                score: round * 1_000 + seat as i64 * 220 + (index % 17) as i64 * 11,
                shots: 4,
                kills: if won {
                    1 + ((index + seat) % 3) as i64
                } else {
                    0
                },
                swingbys: ((index + seat) % 4) as i64,
                grazes: ((index + round as usize) % 3) as i64,
                own_goals: if (index + seat + round as usize).is_multiple_of(13) {
                    1
                } else {
                    0
                },
                pickups: ((index + seat) % 3) as i64,
                saves: if (index + seat + round as usize).is_multiple_of(11) {
                    1
                } else {
                    0
                },
                missiles: Some(((index + seat) % 5) as i64),
                intercepts: Some(((index + seat) % 5 / 2) as i64),
                stray_kills: Some(if (index + seat + round as usize).is_multiple_of(17) {
                    1
                } else {
                    0
                }),
                // The demo's games play by no anomalies.
                shatters: None,
                bumps: None,
                arms: None,
                loops: None,
                returns: None,
                alive: won,
            }
        })
        .collect();

    let mut records: [Option<RecordRound>; RECORD_KEYS.len()] = [None; RECORD_KEYS.len()];
    records[0] = Some(RecordRound {
        seat: winning_seat,
        value: 4_000.0 + (index % 80) as f64 * 31.0,
    });
    records[1] = Some(RecordRound {
        seat: winning_seat,
        value: 6.0 + (index % 40) as f64 * 0.7,
    });
    records[2] = Some(RecordRound {
        seat: winning_seat,
        value: 180.0 + (index % 50) as f64 * 23.0,
    });
    records[3] = Some(RecordRound {
        seat: winning_seat,
        value: 0.3 + (index % 90) as f64 * 0.8,
    });
    records[4] = Some(RecordRound {
        seat: winning_seat,
        value: 7_000.0 + (index % 60) as f64 * 97.0,
    });

    let tips = if local {
        Vec::new()
    } else {
        vec![
            TipRound {
                kind: "round",
                right: !index.is_multiple_of(3),
                stake: 100 + (index % 8) as i64 * 50,
                payout: if !index.is_multiple_of(3) {
                    180 + (index % 8) as i64 * 90
                } else {
                    0
                },
                underdog: index.is_multiple_of(4),
                stands: index.is_multiple_of(5),
            },
            TipRound {
                kind: "shot",
                right: index.is_multiple_of(2),
                stake: 0,
                payout: 0,
                underdog: index.is_multiple_of(3),
                stands: index.is_multiple_of(4),
            },
        ]
    };

    // The round's winner drew first blood and opened with it; now and then a bounty, a revenge or a comeback on top.
    let mut bonuses = vec![BonusRound {
        seat: winning_seat,
        kind: "firstBlood",
        points: 100,
    }];
    for (kind, every, points) in [
        ("opener", 3, 100),
        ("bounty", 5, 50 + (index % 19) as i64 * 40),
        ("revenge", 7, 200),
        ("domination", 23, 300),
        ("comeback", 13, 300),
    ] {
        if (index + round as usize).is_multiple_of(every) {
            bonuses.push(BonusRound {
                seat: winning_seat,
                kind,
                points,
            });
        }
    }

    RoundReport {
        round,
        title: if team_mode {
            "teamWin"
        } else {
            TITLES[(index + round as usize) % TITLES.len()]
        },
        survivor: (!team_mode).then_some(winning_seat),
        team: team_mode.then_some(winning_team),
        seconds: 22.0 + ((index * 7 + round as usize * 19) % 230) as f64,
        planets: (index % 7 + 1) as i64,
        seats,
        turns: Some(2),
        tips,
        bonuses: Some(bonuses),
        secrets: None,
        field: None,
        records,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The whole seeding takes minutes in a debug build, so this reads the games it is made of.
    #[test]
    fn the_demo_plays_with_the_power_up_and_the_anomaly_of_an_extension() {
        let games = 200;
        let riders = (0..games)
            .flat_map(|index| demo_turn(index, 1, 1).shots)
            .filter(|shot| shot.rider == Some(DEMO_POWER_UP))
            .inspect(|shot| assert_eq!(shot.power_up, Some(DEMO_POWER_UP)))
            .count();
        assert!(riders > 20 && riders < games, "{riders}");
        let rules = |index| demo_facts(index as u64 + 1, index, "classic", false, false, 2).rules;
        let lists = |key: &str, name: &str| {
            (0..games)
                .filter(|index| {
                    rules(*index)[key]
                        .as_array()
                        .is_some_and(|list| list.iter().any(|kind| kind == name))
                })
                .count()
        };
        for (key, name) in [("powerUpKinds", DEMO_POWER_UP), ("anomalies", DEMO_ANOMALY)] {
            let with = lists(key, name);
            assert!(with > 30 && with < games / 2 + 1, "{key}: {with}");
        }
    }
}
