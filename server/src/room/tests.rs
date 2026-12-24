use super::connections::{
    MAX_LOBBY_REQUESTS, MAX_PASSWORD_ATTEMPTS, MAX_ROOM_PASSWORD_CHECKS, MAX_SCRYPT_PER_SECOND,
};
use super::*;
use crate::auth::{check_password, hash_password, password_length};
use crate::command::RoomCommand;
use crate::protocol::DEFAULT_RULES;

fn valid_create_room_message(message: &Value) -> bool {
    matches!(RoomCommand::parse(message), RoomCommand::CreateRoom(create) if create.is_valid())
}
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr};
use tokio::sync::mpsc;

fn connect(manager: &mut RoomManager, id: u64) -> mpsc::Receiver<crate::codec::WireMessage> {
    let (tx, rx) = mpsc::channel(128);
    let (slow, _) = tokio::sync::watch::channel(false);
    manager.connect(id, IpAddr::V4(Ipv4Addr::LOCALHOST), tx, slow);
    rx
}

fn drain_json(rx: &mut mpsc::Receiver<crate::codec::WireMessage>) -> Vec<Value> {
    let mut messages = Vec::new();
    while let Ok(crate::codec::WireMessage::Binary(bytes, _permit)) = rx.try_recv() {
        if let Some((seq, payload)) = crate::codec::state_header(&bytes) {
            let mut message: Value = rmp_serde::from_slice(payload).unwrap();
            message["type"] = json!("state");
            message["seq"] = json!(seq);
            messages.push(message);
        } else if let Some((seq, seat, payload)) = crate::codec::seat_header(&bytes) {
            let mut message: Value = rmp_serde::from_slice(payload).unwrap();
            message["type"] = json!("seat_state");
            message["seq"] = json!(seq);
            message["seat"] = json!(seat);
            messages.push(message);
        } else {
            messages.push(rmp_serde::from_slice(&bytes).unwrap());
        }
    }
    messages
}

fn take_type(messages: &[Value], ty: &str) -> Value {
    messages
        .iter()
        .rev()
        .find(|message| message["type"] == ty)
        .unwrap()
        .clone()
}

fn create(name: &str, password: Option<&str>) -> Value {
    let mut message = json!({
        "type":"create_room","name":name,"mode":"ffa","gameMode":"classic","maxPlayers":4
    });
    if let Some(password) = password {
        message["password"] = json!(password);
    }
    message
}

#[test]
fn room_flow_authorizes_host_and_relays_guest_input_and_host_state() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle(1, &create("Host", None));
    let room_update = take_type(&drain_json(&mut host_rx), "room_update");
    let room_id = room_update["room"]["id"].as_str().unwrap().to_owned();

    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    let guest_update = take_type(&drain_json(&mut guest_rx), "room_update");
    assert_eq!(guest_update["you"]["playerId"], 1);
    assert_eq!(guest_update["room"]["players"].as_array().unwrap().len(), 2);

    rooms.handle(1, &json!({"type":"start_game"}));
    let not_ready = drain_json(&mut host_rx);
    assert_eq!(
        take_type(&not_ready, "error")["message"],
        "Not everybody is ready yet"
    );
    assert!(!not_ready
        .iter()
        .any(|message| message["type"] == "game_start"));

    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "game_start")["hostId"],
        0
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "game_start")["players"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    rooms.handle(
        2,
        &json!({"type":"input","input":{"kind":"aim","angle":15,"power":55}}),
    );
    let input = take_type(&drain_json(&mut host_rx), "input");
    assert_eq!(input["from"], 1);
    assert_eq!(input["input"]["angle"], 15);

    let payload =
        rmp_serde::to_vec_named(&json!({"patch":{"phase":"aiming"},"events":[]})).unwrap();
    let state = crate::codec::state_frame(1, &payload);
    rooms.handle_state_envelope(1, 1, &state);
    let relayed = take_type(&drain_json(&mut guest_rx), "state");
    assert_eq!(relayed["seq"], 1);
    assert_eq!(relayed["patch"]["phase"], "aiming");

    let guest_state = crate::codec::state_frame(2, &payload);
    rooms.handle_state_envelope(2, 2, &guest_state);
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can send state"
    );
    rooms.handle_state_envelope(1, 1, &state);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "State sequence must increase monotonically"
    );

    rooms.disconnect(1);
    // The host's seat is held, not given up: the room is still there.
    assert!(
        take_type(&drain_json(&mut guest_rx), "room_update")["notice"]
            .as_str()
            .unwrap()
            .contains("lost the connection")
    );
    rooms.expire_seats_at(std::time::Instant::now() + SEAT_GRACE);
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "room_closed")["message"],
        "The host left the room"
    );
}

fn connect_from(
    manager: &mut RoomManager,
    id: u64,
    client: &str,
) -> mpsc::Receiver<crate::codec::WireMessage> {
    let (tx, rx) = mpsc::channel(128);
    let (slow, _) = tokio::sync::watch::channel(false);
    manager.connect(id, client.parse().unwrap(), tx, slow);
    rx
}

#[test]
fn password_attempts_lock_out_the_client_and_reconnecting_does_not_start_over() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let create = create("Host", Some("secret"));
    rooms.handle_create_room(1, &create, Some((vec![1; 16], vec![2; 32])));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let join = |password: &str| json!({"type":"join_room","roomId":room_id,"name":"Guest","password":password});

    let mut guest_rx = connect_from(&mut rooms, 2, "198.51.100.9");
    drain_json(&mut guest_rx);
    for _ in 0..MAX_PASSWORD_ATTEMPTS {
        rooms.handle_join_room(2, &join("wrong"), Some(false));
        assert_eq!(
            take_type(&drain_json(&mut guest_rx), "error")["message"],
            "Wrong password"
        );
    }
    rooms.handle_join_room(2, &join("secret"), Some(true));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        crate::auth::PASSWORDS_EXHAUSTED
    );
    assert_eq!(
        drain_json(&mut guest_rx)
            .iter()
            .filter(|m| m["type"] == "room_update")
            .count(),
        0
    );

    // A new connection from the same client is still locked out.
    rooms.disconnect(2);
    let mut again_rx = connect_from(&mut rooms, 3, "198.51.100.9");
    drain_json(&mut again_rx);
    rooms.handle_join_room(3, &join("secret"), Some(true));
    assert_eq!(
        take_type(&drain_json(&mut again_rx), "error")["message"],
        crate::auth::PASSWORDS_EXHAUSTED
    );

    // Somebody else is not.
    let mut other_rx = connect_from(&mut rooms, 4, "203.0.113.4");
    drain_json(&mut other_rx);
    rooms.handle_join_room(4, &join("secret"), Some(true));
    assert_eq!(
        take_type(&drain_json(&mut other_rx), "room_update")["room"]["players"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn password_hash_round_trip_uses_the_real_scrypt_path() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let (salt, hash) = hash_password("secret");
    rooms.handle_create_room(
        1,
        &create("Host", Some("secret")),
        Some((salt.clone(), hash.clone())),
    );
    let created = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(created["you"]["host"], true);
    assert_eq!(created["room"]["locked"], true);
    let room_id = created["room"]["id"].as_str().unwrap().to_owned();

    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    let join = |password: &str| json!({"type":"join_room","roomId":room_id,"name":"Guest","password":password});
    rooms.handle_join_room(
        2,
        &join("incorrect"),
        Some(check_password("incorrect", &salt, &hash)),
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Wrong password"
    );
    rooms.handle_join_room(
        2,
        &join("secret"),
        Some(check_password("secret", &salt, &hash)),
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "room_update")["room"]["players"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn lobby_rooms_keep_creation_order_and_password_lock_flags() {
    let mut rooms = RoomManager::new();
    let mut host = connect(&mut rooms, 1);
    let mut watcher = connect(&mut rooms, 2);
    let mut second_host = connect(&mut rooms, 3);
    drain_json(&mut host);
    drain_json(&mut watcher);
    drain_json(&mut second_host);
    rooms.handle_create_room(
        1,
        &create("First", Some("secret")),
        Some((vec![1; 16], vec![2; 32])),
    );
    rooms.handle(3, &create("Second", None));
    let lobby = take_type(&drain_json(&mut watcher), "lobby_update");
    let listed = lobby["rooms"].as_array().unwrap();
    assert_eq!(listed[0]["host"], "First");
    assert_eq!(listed[0]["locked"], true);
    assert_eq!(listed[1]["host"], "Second");
    assert_eq!(listed[1]["locked"], false);
}

#[test]
fn password_limits_match_javascript_utf16_lengths() {
    assert_eq!(password_length(&"ü".repeat(64)), 64);
    assert_eq!(password_length(&"😀".repeat(32)), 64);
    assert_eq!(password_length(&"😀".repeat(33)), 66);
    assert!(valid_create_room_message(&create(
        "Host",
        Some(&"ü".repeat(64))
    )));
    assert!(!valid_create_room_message(&create(
        "Host",
        Some(&"😀".repeat(33))
    )));
}

#[test]
fn open_rooms_ignore_password_failures_and_password_success_does_not_reset_them() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle_create_room(
        1,
        &create("Host", Some("secret")),
        Some((vec![1; 16], vec![2; 32])),
    );
    let locked_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut open_host_rx = connect(&mut rooms, 3);
    drain_json(&mut open_host_rx);
    rooms.handle_create_room(3, &create("Open", None), None);
    let open_id = take_type(&drain_json(&mut open_host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    for _ in 0..MAX_PASSWORD_ATTEMPTS - 1 {
        rooms.handle_join_room(
            2,
            &json!({"type":"join_room","roomId":locked_id,"name":"Guest","password":"wrong"}),
            Some(false),
        );
        assert_eq!(
            take_type(&drain_json(&mut guest_rx), "error")["message"],
            "Wrong password"
        );
    }
    // The last allowed miss cannot be cleared by successfully joining a different open room.
    rooms.handle_join_room(
        2,
        &json!({"type":"join_room","roomId":open_id,"name":"Guest"}),
        None,
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "room_update")["room"]["locked"],
        false
    );
    rooms.leave_room(2);
    drain_json(&mut guest_rx);
    rooms.handle_join_room(
        2,
        &json!({"type":"join_room","roomId":locked_id,"name":"Guest","password":"wrong"}),
        Some(false),
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Wrong password"
    );
    rooms.handle_join_room(
        2,
        &json!({"type":"join_room","roomId":locked_id,"name":"Guest","password":"secret"}),
        Some(true),
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        crate::auth::PASSWORDS_EXHAUSTED
    );
}

#[test]
fn state_envelope_sequence_must_be_a_safe_integer() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    let oversized_seq = 9_007_199_254_740_992_u64;
    rooms.handle_state_envelope(1, oversized_seq, &[]);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Invalid state sequence"
    );
}

#[test]
fn state_envelopes_require_a_playing_room_host_and_monotonic_sequence() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    let payload = rmp_serde::to_vec_named(&json!({"patch":{},"events":[]})).unwrap();
    let seq1 = crate::codec::state_frame(1, &payload);
    // Before the game, or when a late frame arrives after it: dropped without a word, and not passed on.
    rooms.handle_state_envelope(1, 1, &seq1);
    assert!(drain_json(&mut host_rx).is_empty());
    assert!(drain_json(&mut guest_rx)
        .iter()
        .all(|message| message["type"] != "state"));

    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.handle_state_envelope(2, 1, &seq1);
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can send state"
    );

    rooms.handle_state_envelope(1, 1, &seq1);
    assert_eq!(take_type(&drain_json(&mut guest_rx), "state")["seq"], 1);
    rooms.handle_state_envelope(1, 1, &seq1);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "State sequence must increase monotonically"
    );
}

#[test]
fn behind_one_address_a_lockout_is_one_browsers_until_the_address_ceiling() {
    use crate::admission::{BrowserId, CEILING};
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle_create_room(
        1,
        &create("Host", Some("secret")),
        Some((vec![1; 16], vec![2; 32])),
    );
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let join = |name: &str, password: &str| json!({"type":"join_room","roomId":room_id,"name":name,"password":password});
    let miss = |rooms: &mut RoomManager, conn: u64, browser: u8, times: usize| {
        let mut rx = connect_from(rooms, conn, "198.51.100.9");
        rooms.set_browser(conn, BrowserId::of(browser));
        drain_json(&mut rx);
        for _ in 0..times {
            rooms.handle_join_room(conn, &join("Guest", "wrong"), Some(false));
        }
        rx
    };

    // One person mistypes until locked out …
    let mut typo_rx = miss(&mut rooms, 2, 1, MAX_PASSWORD_ATTEMPTS);
    drain_json(&mut typo_rx);
    rooms.handle_join_room(2, &join("Guest", "secret"), Some(true));
    assert_eq!(
        take_type(&drain_json(&mut typo_rx), "error")["message"],
        crate::auth::PASSWORDS_EXHAUSTED
    );
    // … and their neighbour behind the same address still gets in.
    let mut neighbour_rx = miss(&mut rooms, 3, 2, 0);
    rooms.handle_join_room(3, &join("Neighbour", "secret"), Some(true));
    assert!(drain_json(&mut neighbour_rx)
        .iter()
        .any(|m| m["type"] == "room_update"));

    // Made-up ids end at the address's ceiling: with the first browser's misses, CEILING browsers'
    // worth of them.
    let mut conn = 10;
    for browser in 0..CEILING as u8 - 1 {
        drop(miss(&mut rooms, conn, 100 + browser, MAX_PASSWORD_ATTEMPTS));
        conn += 1;
    }
    let mut fresh_rx = miss(&mut rooms, conn, 250, 0);
    rooms.handle_join_room(conn, &join("Fresh", "secret"), Some(true));
    assert_eq!(
        take_type(&drain_json(&mut fresh_rx), "error")["message"],
        crate::auth::PASSWORDS_EXHAUSTED
    );
}

#[test]
fn create_room_validates_before_hashing_and_password_budget_is_per_client() {
    let mut rooms = RoomManager::new();
    let mut rx = connect_from(&mut rooms, 1, "198.51.100.9");
    let mut same_rx = connect_from(&mut rooms, 2, "198.51.100.9");
    let mut other_rx = connect_from(&mut rooms, 3, "203.0.113.4");
    for rx in [&mut rx, &mut same_rx, &mut other_rx] {
        drain_json(rx);
    }
    assert!(!valid_create_room_message(
        &json!({"type":"create_room","password":"secret"})
    ));
    for _ in 0..MAX_SCRYPT_PER_SECOND {
        assert!(rooms.scrypt_budget_available(1));
    }
    assert!(!rooms.scrypt_budget_available(1));
    assert!(
        !rooms.scrypt_budget_available(2),
        "another connection of the same client shares the budget"
    );
    assert!(rooms.scrypt_budget_available(3));
    assert!(
        !rooms.scrypt_budget_available(4),
        "no budget for a connection that is not there"
    );
}

#[test]
fn a_room_takes_only_so_many_password_checks_from_everybody_together() {
    let mut rooms = RoomManager::new();
    for _ in 0..MAX_ROOM_PASSWORD_CHECKS {
        assert!(rooms.allow_room_password_check("abc"));
    }
    assert!(!rooms.allow_room_password_check("abc"));
    assert!(rooms.allow_room_password_check("other"));
}

#[test]
fn lobby_changes_within_the_interval_go_out_once_with_the_latest_list() {
    // Long enough that the test itself never takes it.
    let interval = std::time::Duration::from_secs(10);
    let mut rooms = RoomManager::new().with_lobby_interval(interval);
    let mut watcher = connect(&mut rooms, 1);
    let mut host = connect(&mut rooms, 2);
    drain_json(&mut watcher);
    drain_json(&mut host);
    let lists = |rx: &mut mpsc::Receiver<crate::codec::WireMessage>| -> Vec<usize> {
        drain_json(rx)
            .iter()
            .filter(|m| m["type"] == "lobby_update")
            .map(|m| m["rooms"].as_array().unwrap().len())
            .collect()
    };

    // The first change goes out at once.
    rooms.handle(2, &create("Host", None));
    assert_eq!(lists(&mut watcher), vec![1]);
    let start = std::time::Instant::now();
    // Changes inside the interval are held back …
    rooms.handle(2, &json!({"type":"leave_room"}));
    rooms.handle(2, &create("Second", None));
    rooms.flush_lobby_at(start);
    assert_eq!(lists(&mut watcher), Vec::<usize>::new());
    // … and go out together once it is over, as the list is then.
    rooms.flush_lobby_at(start + interval);
    let latest = drain_json(&mut watcher);
    let updates: Vec<&Value> = latest
        .iter()
        .filter(|m| m["type"] == "lobby_update")
        .collect();
    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0]["rooms"][0]["host"], "Second");
    // Nothing changed since: nothing more goes out.
    rooms.flush_lobby_at(start + interval * 3);
    assert_eq!(lists(&mut watcher), Vec::<usize>::new());
}

#[test]
fn asking_for_the_room_list_over_and_over_gets_only_a_few_answers() {
    let mut rooms = RoomManager::new();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    for _ in 0..MAX_LOBBY_REQUESTS * 3 {
        rooms.handle(1, &json!({"type":"lobby"}));
    }
    let answers = drain_json(&mut rx)
        .iter()
        .filter(|m| m["type"] == "lobby_update")
        .count();
    assert_eq!(answers, MAX_LOBBY_REQUESTS);
}

/// How many room lists a connection was sent, and the rooms of the last one.
fn lists(rx: &mut mpsc::Receiver<crate::codec::WireMessage>) -> Vec<Value> {
    drain_json(rx)
        .into_iter()
        .filter(|m| m["type"] == "lobby_update")
        .collect()
}

/// A player in a waiting room of their own, and a second connection outside any room.
fn player_in_a_waiting_room() -> (
    RoomManager,
    mpsc::Receiver<crate::codec::WireMessage>,
    mpsc::Receiver<crate::codec::WireMessage>,
) {
    let mut rooms = RoomManager::new();
    let mut player = connect(&mut rooms, 1);
    let mut other = connect(&mut rooms, 2);
    drain_json(&mut player);
    drain_json(&mut other);
    rooms.handle(1, &create("Ada", None));
    drain_json(&mut player);
    drain_json(&mut other);
    (rooms, player, other)
}

#[test]
fn a_player_in_a_waiting_room_who_asked_for_the_list_gets_every_change_of_it() {
    let (mut rooms, mut player, mut other) = player_in_a_waiting_room();
    rooms.handle(1, &json!({"type":"lobby"}));
    let answer = lists(&mut player);
    assert_eq!(answer.len(), 1);
    assert_eq!(answer[0]["rooms"].as_array().unwrap().len(), 1);
    // The answer says the list follows from now on, so a client knows it has to say when it is done.
    assert_eq!(answer[0]["live"], true);

    rooms.handle(2, &create("Grace", None));
    drain_json(&mut other);
    let pushed = lists(&mut player);
    assert_eq!(pushed.len(), 1);
    assert_eq!(pushed[0]["rooms"].as_array().unwrap().len(), 2);
    // A push carries no `live`: it is the answer that says so.
    assert!(pushed[0].get("live").is_none());
}

#[test]
fn a_player_in_a_room_who_never_asked_for_the_list_gets_none() {
    let (mut rooms, mut player, mut other) = player_in_a_waiting_room();
    rooms.handle(2, &create("Grace", None));
    assert_eq!(lists(&mut player).len(), 0);
    assert_eq!(lists(&mut other).len(), 0);
}

#[test]
fn lobby_stop_ends_the_list_in_a_room_and_asking_again_brings_it_back() {
    let (mut rooms, mut player, mut other) = player_in_a_waiting_room();
    rooms.handle(1, &json!({"type":"lobby"}));
    drain_json(&mut player);
    rooms.handle(1, &json!({"type":"lobby_stop"}));
    // It is no error to stop, and nothing is answered.
    assert!(drain_json(&mut player).is_empty());
    rooms.handle(2, &create("Grace", None));
    drain_json(&mut other);
    assert_eq!(lists(&mut player).len(), 0);
    // A second stop is no error either.
    rooms.handle(1, &json!({"type":"lobby_stop"}));
    assert!(drain_json(&mut player).is_empty());

    rooms.handle(1, &json!({"type":"lobby"}));
    assert_eq!(lists(&mut player).len(), 1);
    rooms.handle(2, &json!({"type":"leave_room"}));
    drain_json(&mut other);
    assert_eq!(lists(&mut player).len(), 1);
}

#[test]
fn a_player_who_leaves_the_room_is_sent_the_list_as_any_outsider_and_asks_again_in_the_next_room() {
    let (mut rooms, mut player, mut other) = player_in_a_waiting_room();
    rooms.handle(2, &create("Grace", None));
    drain_json(&mut other);
    drain_json(&mut player);
    rooms.handle(1, &json!({"type":"lobby"}));
    drain_json(&mut player);
    rooms.handle(1, &json!({"type":"leave_room"}));
    // Outside a room the list is sent as ever.
    assert!(!lists(&mut player).is_empty());
    rooms.handle(2, &json!({"type":"leave_room"}));
    drain_json(&mut other);
    assert!(!lists(&mut player).is_empty());

    // The new room was not asked in: the earlier request ended with the earlier room.
    rooms.handle(1, &create("Ada again", None));
    drain_json(&mut player);
    rooms.handle(2, &create("Linus", None));
    drain_json(&mut other);
    assert_eq!(lists(&mut player).len(), 0);
}

#[test]
fn a_player_whose_connection_dropped_is_not_sent_the_list() {
    let (mut rooms, mut player, mut other) = player_in_a_waiting_room();
    rooms.handle(1, &json!({"type":"lobby"}));
    drain_json(&mut player);
    rooms.disconnect(1);
    rooms.handle(2, &create("Grace", None));
    drain_json(&mut other);
    assert_eq!(lists(&mut player).len(), 0);
    assert!(rooms.lobby_followers.is_empty());
}

#[test]
fn the_list_stops_while_the_room_plays_and_comes_back_when_it_waits_again() {
    let (mut rooms, mut host, mut other) = player_in_a_waiting_room();
    let mut guest = connect(&mut rooms, 3);
    drain_json(&mut guest);
    rooms.handle(1, &json!({"type":"lobby"}));
    let id = {
        let listed = lists(&mut host);
        listed[0]["rooms"][0]["id"].as_str().unwrap().to_owned()
    };
    rooms.handle(3, &json!({"type":"join_room","roomId":id,"name":"Guest"}));
    rooms.handle(3, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host);
    drain_json(&mut guest);

    rooms.handle(2, &create("Grace", None));
    drain_json(&mut other);
    assert_eq!(lists(&mut host).len(), 0, "no list during a game");

    rooms.handle(1, &json!({"type":"end_game"}));
    drain_json(&mut host);
    rooms.handle(2, &json!({"type":"leave_room"}));
    drain_json(&mut other);
    assert!(
        !lists(&mut host).is_empty(),
        "the list is back once the room waits"
    );
}

#[test]
fn asking_for_the_list_in_a_running_game_is_answered_once_and_not_followed() {
    let (mut rooms, mut host, mut other) = player_in_a_waiting_room();
    let mut guest = connect(&mut rooms, 3);
    drain_json(&mut guest);
    rooms.handle(1, &json!({"type":"lobby"}));
    let id = lists(&mut host)[0]["rooms"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(1, &json!({"type":"lobby_stop"}));
    rooms.handle(3, &json!({"type":"join_room","roomId":id,"name":"Guest"}));
    rooms.handle(3, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host);
    drain_json(&mut guest);

    rooms.handle(1, &json!({"type":"lobby"}));
    let answer = lists(&mut host);
    assert_eq!(answer.len(), 1);
    assert!(answer[0].get("live").is_none());
    rooms.handle(2, &create("Grace", None));
    drain_json(&mut other);
    assert_eq!(lists(&mut host).len(), 0);
}

#[test]
fn the_list_in_a_room_is_throttled_and_limited_as_everywhere() {
    let interval = std::time::Duration::from_secs(10);
    let mut rooms = RoomManager::new().with_lobby_interval(interval);
    let mut player = connect(&mut rooms, 1);
    let mut other = connect(&mut rooms, 2);
    drain_json(&mut player);
    drain_json(&mut other);
    rooms.handle(1, &create("Ada", None));
    drain_json(&mut player);
    for _ in 0..MAX_LOBBY_REQUESTS * 3 {
        rooms.handle(1, &json!({"type":"lobby"}));
    }
    assert_eq!(lists(&mut player).len(), MAX_LOBBY_REQUESTS);

    let start = std::time::Instant::now();
    rooms.handle(2, &create("Grace", None));
    rooms.handle(2, &json!({"type":"leave_room"}));
    rooms.handle(2, &create("Linus", None));
    rooms.flush_lobby_at(start);
    assert_eq!(lists(&mut player).len(), 0);
    rooms.flush_lobby_at(start + interval);
    let held = lists(&mut player);
    assert_eq!(held.len(), 1);
    assert_eq!(held[0]["rooms"].as_array().unwrap().len(), 2);
}

#[test]
fn outbound_queue_overflow_signals_immediate_disconnect_without_dropping_silently() {
    let mut rooms = RoomManager::new();
    let (tx, mut rx) = mpsc::channel(crate::codec::OUTBOUND_QUEUE);
    let (slow_tx, slow_rx) = tokio::sync::watch::channel(false);
    rooms.connect(1, IpAddr::V4(Ipv4Addr::LOCALHOST), tx, slow_tx);
    let _ = rx.try_recv(); // initial lobby update
    for _ in 0..=crate::codec::OUTBOUND_QUEUE {
        rooms.error(1, "a message nobody reads");
    }
    assert!(*slow_rx.borrow());
    let mut queued = 0;
    while rx.try_recv().is_ok() {
        queued += 1;
    }
    assert_eq!(queued, crate::codec::OUTBOUND_QUEUE);
}

#[test]
fn oversized_outbound_payload_signals_immediate_disconnect() {
    let mut rooms = RoomManager::new();
    let (tx, _rx) = mpsc::channel(crate::codec::OUTBOUND_QUEUE);
    let (slow_tx, slow_rx) = tokio::sync::watch::channel(false);
    rooms.connect(1, IpAddr::V4(Ipv4Addr::LOCALHOST), tx, slow_tx);
    rooms.send_fast(
        1,
        &crate::codec::Frame::from(vec![b'x'; crate::codec::OUTBOUND_BYTES + 1]),
    );
    assert!(*slow_rx.borrow());
}

#[test]
fn the_relay_wide_outbound_budget_drops_whoever_would_overflow_it() {
    let pool = crate::codec::OutboundPool::new(1000);
    let mut rooms = RoomManager::new().with_outbound_pool(pool.clone());
    let (tx_a, _rx_a) = mpsc::channel(crate::codec::OUTBOUND_QUEUE);
    let (slow_a, slow_rx_a) = tokio::sync::watch::channel(false);
    let (tx_b, _rx_b) = mpsc::channel(crate::codec::OUTBOUND_QUEUE);
    let (slow_b, slow_rx_b) = tokio::sync::watch::channel(false);
    rooms.connect(1, IpAddr::V4(Ipv4Addr::LOCALHOST), tx_a, slow_a);
    rooms.connect(2, IpAddr::V4(Ipv4Addr::LOCALHOST), tx_b, slow_b);
    let used = 1000 - pool.available();
    // Each connection's own budget is far from spent; together they pass the relay's.
    let frame = crate::codec::Frame::from(vec![b'x'; (1000 - used) / 2 + 1]);
    rooms.send_fast(1, &frame);
    assert!(!*slow_rx_a.borrow());
    rooms.send_fast(2, &frame);
    assert!(*slow_rx_b.borrow());
}

#[test]
fn a_state_frame_is_shared_by_its_recipients_not_copied_for_each() {
    let mut rooms = RoomManager::new();
    let mut receivers: Vec<_> = (1..=3).map(|id| connect(&mut rooms, id)).collect();
    for receiver in &mut receivers {
        drain_json(receiver);
    }
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut receivers[0]), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for (conn, name) in [(2, "B"), (3, "C")] {
        rooms.handle(
            conn,
            &json!({"type":"join_room","roomId":room_id,"name":name}),
        );
        rooms.handle(conn, &json!({"type":"ready","ready":true}));
    }
    rooms.handle(1, &json!({"type":"start_game"}));
    for receiver in &mut receivers {
        drain_json(receiver);
    }
    let frame = crate::codec::state_frame(1, &[0x80]);
    rooms.handle_state_envelope(1, 1, &frame);
    let delivered: Vec<crate::codec::Frame> = receivers[1..]
        .iter_mut()
        .map(|rx| match rx.try_recv() {
            Ok(crate::codec::WireMessage::Binary(bytes, _)) => bytes,
            _ => panic!("no state frame delivered"),
        })
        .collect();
    assert_eq!(&*delivered[0], frame.as_slice());
    assert!(std::sync::Arc::ptr_eq(&delivered[0], &delivered[1]));
}

#[test]
fn team_assignment_balances_and_empty_teams_block_start_even_when_ready() {
    let mut rooms = RoomManager::new();
    let mut receivers: Vec<_> = (1..=5).map(|id| connect(&mut rooms, id)).collect();
    for receiver in &mut receivers {
        drain_json(receiver);
    }
    let mut team_create = create("A", None);
    team_create["mode"] = json!("team");
    team_create["maxPlayers"] = json!(6);
    rooms.handle(1, &team_create);
    let room_id = take_type(&drain_json(&mut receivers[0]), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for (index, name) in ["B", "C", "D", "E"].iter().enumerate() {
        rooms.handle(
            2 + index as u64,
            &json!({"type":"join_room","roomId":room_id,"name":name}),
        );
        let _ = drain_json(&mut receivers[0]);
    }
    let players = rooms
        .rooms
        .get(&room_id)
        .unwrap()
        .players
        .iter()
        .map(|player| player.team)
        .collect::<Vec<_>>();
    assert_eq!(players, [0, 1, 0, 1, 0]);

    let mut small = RoomManager::new();
    let mut host_rx = connect(&mut small, 10);
    let mut guest_rx = connect(&mut small, 11);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    small.handle(10, &team_create);
    let id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    small.handle(11, &json!({"type":"join_room","roomId":id,"name":"B"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    small.handle(11, &json!({"type":"set_team","team":0}));
    small.handle(11, &json!({"type":"ready","ready":true}));
    small.handle(10, &json!({"type":"ready","ready":true}));
    assert!(!drain_json(&mut host_rx)
        .iter()
        .any(|message| message["type"] == "game_start"));
    small.handle(10, &json!({"type":"start_game"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Both teams need at least one player"
    );
}

#[test]
fn host_cannot_change_rules_after_start_and_invalid_rule_types_are_rejected() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    let mut invalid = create("Host", None);
    invalid["rules"] = json!({"rounds":1.5});
    rooms.handle(1, &invalid);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed game rules"
    );

    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    let host_update = rooms.rooms.get(&room_id).unwrap();
    assert_eq!(host_update.rules.get("rounds"), DEFAULT_RULES.get("rounds"));
    assert_eq!(
        host_update.rules.get("maxPlanets"),
        DEFAULT_RULES.get("maxPlanets")
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"set_rules","rules":{}}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "The rules cannot change while a game is running"
    );
}

#[test]
fn the_host_can_change_the_game_with_the_rules_and_nobody_else_can() {
    let rules = json!({
        "rounds":5,"maxPlanets":4,"invisiblePlanets":false,"edges":"void",
        "fixedPower":false,"fixedPowerLevel":55,"maxPower":100,"shotTime":20,
        "styleBonuses":false,"neighborGrace":0,"simultaneousShots":false,
        "hiddenAim":false,"fadingTrails":0
    });
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.handle(
        2,
        &json!({"type":"set_rules","gameMode":"horizon","rules":rules}),
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can change the rules"
    );

    rooms.handle(
        1,
        &json!({"type":"set_rules","gameMode":"nonsense","rules":rules}),
    );
    take_type(&drain_json(&mut host_rx), "error");

    rooms.handle(
        1,
        &json!({"type":"set_rules","gameMode":"horizon","rules":rules}),
    );
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["gameMode"], "horizon");
    assert!(update["room"]["players"]
        .as_array()
        .unwrap()
        .iter()
        .all(|p| p["ready"] == false));

    rooms.handle(
        1,
        &json!({"type":"set_rules","gameMode":"solar","rules":rules}),
    );
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["gameMode"], "solar");
    rooms.handle(
        1,
        &json!({"type":"set_rules","gameMode":"horizon","rules":rules}),
    );
    take_type(&drain_json(&mut host_rx), "room_update");

    // Without a gameMode the room keeps the one it has.
    rooms.handle(1, &json!({"type":"set_rules","rules":rules}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["gameMode"], "horizon");
}

#[test]
fn the_host_switches_between_free_for_all_and_teams_and_nobody_else_can() {
    let (mut rooms, mut host_rx, room_id) = host_room("ffa", 4);
    let mut guest_rx = join(&mut rooms, 2, &room_id, "Guest");
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.handle(2, &json!({"type":"set_mode","mode":"team"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can change the mode"
    );
    rooms.handle(1, &json!({"type":"set_mode","mode":"nonsense"}));
    take_type(&drain_json(&mut host_rx), "error");

    rooms.handle(1, &json!({"type":"set_mode","mode":"team"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["mode"], "team");
    assert_eq!(update["room"]["players"][0]["team"], 0);
    assert_eq!(update["room"]["players"][1]["team"], 1);
    assert!(update["room"]["players"]
        .as_array()
        .unwrap()
        .iter()
        .all(|p| p["ready"] == false));

    rooms.handle(1, &json!({"type":"set_mode","mode":"ffa"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["mode"], "ffa");
}

#[test]
fn leaving_running_game_returns_room_to_waiting_and_reindexes_players() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.disconnect(2);
    rooms.expire_seats_at(std::time::Instant::now() + SEAT_GRACE);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "waiting");
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 1);
    assert_eq!(update["room"]["players"][0]["id"], 0);
    assert_eq!(update["you"]["playerId"], 0);
    assert!(update["room"]["players"][0]["ready"] == false);
}

#[test]
fn private_rooms_stay_out_of_the_lobby_but_open_with_their_code() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let mut message = create("Host", None);
    message["visibility"] = json!("private");
    message["symbol"] = json!("ufo");
    message["color"] = json!("#ff6f9f");
    rooms.handle(1, &message);
    let created = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(created["number"], 1);
    assert_eq!(created["visibility"], "private");
    assert_eq!(created["symbol"], "ufo");
    assert_eq!(created["color"], "#ff6f9f");
    let room_id = created["id"].as_str().unwrap().to_owned();

    let mut watcher = connect(&mut rooms, 2);
    drain_json(&mut watcher);
    rooms.handle(2, &json!({"type":"lobby"}));
    let lobby = take_type(&drain_json(&mut watcher), "lobby_update");
    assert!(lobby["rooms"].as_array().unwrap().is_empty());

    let mut guest_rx = connect(&mut rooms, 3);
    drain_json(&mut guest_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "room_update")["room"]["players"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn rooms_name_their_symbol_and_colour_in_the_lobby_and_refuse_unknown_ones() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut watcher = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut watcher);
    let mut message = create("Host", None);
    message["symbol"] = json!("comet");
    rooms.handle(1, &message);
    let listed = take_type(&drain_json(&mut watcher), "lobby_update")["rooms"][0].clone();
    assert_eq!(listed["symbol"], "comet");
    assert_eq!(listed["color"], "#ff8660");
    assert_eq!(listed["number"], 1);

    let mut bad = create("Second", None);
    bad["symbol"] = json!("dragon");
    rooms.handle(2, &bad);
    assert_eq!(
        take_type(&drain_json(&mut watcher), "error")["message"],
        "Malformed room settings"
    );
}

#[test]
fn only_the_host_changes_the_lobby_and_only_while_waiting() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    let change = json!({"type":"set_room","look":{"visibility":"private","symbol":"moon","color":"#c6e86a"}});
    rooms.handle(2, &change);
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can change the lobby"
    );

    rooms.handle(1, &change);
    let update = take_type(&drain_json(&mut guest_rx), "room_update")["room"].clone();
    assert_eq!(update["visibility"], "private");
    assert_eq!(update["symbol"], "moon");
    assert_eq!(update["color"], "#c6e86a");

    rooms.handle(1, &json!({"type":"set_room","look":{"symbol":"dragon"}}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed room settings"
    );

    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &change);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "The lobby cannot change while a game is running"
    );
}

#[test]
fn players_pick_a_symbol_that_the_game_and_the_room_both_see() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let mut message = create("Host", None);
    message["avatar"] = json!("gem");
    rooms.handle(1, &message);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest","avatar":"alien"}),
    );
    let update = take_type(&drain_json(&mut guest_rx), "room_update");
    assert_eq!(update["room"]["players"][0]["avatar"], "gem");
    assert_eq!(update["room"]["players"][1]["avatar"], "alien");

    // A room symbol is not a player symbol.
    rooms.handle(2, &json!({"type":"set_avatar","avatar":"planet"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Malformed player symbol"
    );
    rooms.handle(2, &json!({"type":"set_avatar","avatar":"bolt"}));
    let changed = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(changed["room"]["players"][1]["avatar"], "bolt");

    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = take_type(&drain_json(&mut guest_rx), "game_start");
    assert_eq!(start["players"][0]["avatar"], "gem");
    assert_eq!(start["players"][1]["avatar"], "bolt");

    rooms.handle(2, &json!({"type":"set_avatar","avatar":"robot"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "The symbol cannot change while a game is running"
    );
}

type Inbox = mpsc::Receiver<crate::codec::WireMessage>;

/// A room with its host on connection 1, and the room's id.
fn host_room(mode: &str, max_players: i64) -> (RoomManager, Inbox, String) {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle(
        1,
        &json!({"type":"create_room","name":"Host","mode":mode,"gameMode":"classic","maxPlayers":max_players}),
    );
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    (rooms, host_rx, room_id)
}

fn join(rooms: &mut RoomManager, conn: u64, room_id: &str, name: &str) -> Inbox {
    let mut rx = connect(rooms, conn);
    drain_json(&mut rx);
    rooms.handle(
        conn,
        &json!({"type":"join_room","roomId":room_id,"name":name}),
    );
    rx
}

fn add_cpu(level: &str) -> Value {
    json!({"type":"add_cpu","level":level})
}

/// A room on a relay that seats `limit`, asked for `wanted` seats; what the host heard, and the relay's list.
fn ask_for_seats(limit: usize, wanted: i64) -> (Vec<Value>, Value) {
    let mut rooms = RoomManager::new().with_seat_limit(limit);
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle(
        1,
        &json!({"type":"create_room","name":"Host","mode":"team","gameMode":"classic","maxPlayers":wanted}),
    );
    let heard = drain_json(&mut host_rx);
    let mut lobby_rx = connect(&mut rooms, 2);
    drain_json(&mut lobby_rx);
    rooms.handle(2, &json!({"type":"lobby"}));
    (heard, take_type(&drain_json(&mut lobby_rx), "lobby_update"))
}

#[test]
fn a_room_seats_six_unless_the_operator_raises_it() {
    let (heard, lobby) = ask_for_seats(6, 7);
    assert_eq!(
        take_type(&heard, "error")["message"],
        "This relay seats at most 6 players in a room"
    );
    assert!(!heard.iter().any(|message| message["type"] == "room_update"));
    assert_eq!(lobby["maxSeats"], 6);
    assert_eq!(lobby["rooms"].as_array().unwrap().len(), 0);

    let (heard, lobby) = ask_for_seats(6, 6);
    assert_eq!(take_type(&heard, "room_update")["room"]["maxPlayers"], 6);
    assert_eq!(lobby["rooms"][0]["maxPlayers"], 6);
}

#[test]
fn a_raised_limit_seats_a_team_game_of_ten_and_no_more() {
    let (heard, lobby) = ask_for_seats(10, 10);
    assert_eq!(take_type(&heard, "room_update")["room"]["maxPlayers"], 10);
    assert_eq!(lobby["maxSeats"], 10);

    let (heard, _) = ask_for_seats(10, 11);
    assert!(take_type(&heard, "error")["message"]
        .as_str()
        .unwrap()
        .contains(&format!("from 2 to {}", crate::config::SEAT_CEILING)));

    // The limit never goes past what the wire's seat lists hold, nor below a duel.
    assert_eq!(RoomManager::new().with_seat_limit(50).seat_limit(), 10);
    assert_eq!(RoomManager::new().with_seat_limit(0).seat_limit(), 2);

    let (mut rooms, mut host_rx, _room_id) = {
        let mut rooms = RoomManager::new().with_seat_limit(10);
        let mut host_rx = connect(&mut rooms, 1);
        drain_json(&mut host_rx);
        rooms.handle(
            1,
            &json!({"type":"create_room","name":"Host","mode":"team","gameMode":"classic","maxPlayers":10}),
        );
        let id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        (rooms, host_rx, id)
    };
    for _ in 0..9 {
        rooms.handle(1, &add_cpu("easy"));
    }
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    let players = update["room"]["players"].as_array().unwrap();
    assert_eq!(players.len(), 10);
    let on_team = |team: u64| players.iter().filter(|p| p["team"] == team).count();
    assert_eq!((on_team(0), on_team(1)), (5, 5));
    rooms.handle(1, &add_cpu("easy"));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Room is full"
    );
}

#[test]
fn cpu_seats_have_no_connection_are_always_ready_and_get_their_own_names_and_symbols() {
    let (mut rooms, mut host_rx, _room_id) = host_room("ffa", 4);
    rooms.handle(1, &add_cpu("easy"));
    rooms.handle(1, &add_cpu("easy"));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    let players = update["room"]["players"].as_array().unwrap();
    assert_eq!(players.len(), 3);
    assert!(players[0]["cpu"].is_null());
    assert_eq!(players[1]["cpu"], "easy");
    assert_eq!(players[1]["name"], "Kepler");
    assert_eq!(players[2]["name"], "Kepler 2");
    assert_eq!(players[1]["ready"], true);
    assert_ne!(players[1]["avatar"], players[0]["avatar"]);
    assert_ne!(players[2]["avatar"], players[1]["avatar"]);

    // The lobby counts the seats, CPUs included, and tells them apart.
    let mut lobby_rx = connect(&mut rooms, 9);
    drain_json(&mut lobby_rx);
    rooms.handle(9, &json!({"type":"lobby"}));
    let lobby = take_type(&drain_json(&mut lobby_rx), "lobby_update");
    assert_eq!(lobby["rooms"][0]["players"], 3);
    assert_eq!(lobby["rooms"][0]["cpus"], 2);
}

#[test]
fn only_the_host_seats_and_changes_cpus_and_a_change_makes_the_humans_confirm_again() {
    let (mut rooms, mut host_rx, room_id) = host_room("team", 4);
    let mut guest_rx = join(&mut rooms, 2, &room_id, "Ben");
    drain_json(&mut host_rx);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut guest_rx);

    // A CPU changes the game, so Ben has to confirm again. The smaller team takes it: team 0.
    rooms.handle(1, &add_cpu("medium"));
    let update = take_type(&drain_json(&mut guest_rx), "room_update");
    assert_eq!(update["room"]["players"][1]["ready"], false);
    assert_eq!(update["room"]["players"][2]["cpu"], "medium");
    assert_eq!(update["room"]["players"][2]["team"], 0);

    // Guests have no say over the CPUs.
    rooms.handle(2, &add_cpu("easy"));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can change the CPU seats"
    );

    // The host changes a CPU's level (and with it the name) and its team.
    rooms.handle(
        1,
        &json!({"type":"set_cpu","playerId":2,"level":"hawking","team":1}),
    );
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][2]["cpu"], "hawking");
    assert_eq!(update["room"]["players"][2]["name"], "Hawking");
    assert_eq!(update["room"]["players"][2]["team"], 1);

    rooms.handle(1, &json!({"type":"remove_cpu","playerId":2}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 2);
}

#[test]
fn a_cpu_seat_can_take_a_level_of_an_extension_the_operator_named_and_no_other() {
    crate::protocol::allow_test_power_ups();
    let (mut rooms, mut host_rx, _room_id) = host_room("ffa", 4);
    rooms.handle(1, &add_cpu("mine:careful"));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][1]["cpu"], "mine:careful");
    assert_eq!(update["room"]["players"][1]["name"], "Careful");
    rooms.handle(1, &add_cpu("mine:unnamed"));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed CPU level"
    );
    rooms.handle(1, &json!({"type":"set_cpu","playerId":1,"level":"hard"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][1]["cpu"], "hard");
}

#[test]
fn cpu_seat_changes_refuse_malformed_levels_seats_and_teams() {
    let (mut rooms, mut host_rx, _room_id) = host_room("ffa", 2);
    rooms.handle(1, &json!({"type":"add_cpu"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed CPU level"
    );
    rooms.handle(1, &add_cpu("einstein"));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed CPU level"
    );

    rooms.handle(1, &add_cpu("easy"));
    drain_json(&mut host_rx);
    // Full: host and one CPU.
    rooms.handle(1, &add_cpu("hard"));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Room is full"
    );

    // The host's own seat is not a CPU, and free-for-all rooms have no teams.
    rooms.handle(1, &json!({"type":"set_cpu","playerId":0,"level":"easy"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "No CPU sits in that seat"
    );
    rooms.handle(1, &json!({"type":"set_cpu","playerId":1,"team":1}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Teams only exist in team rooms"
    );
}

#[test]
fn a_team_name_is_0_or_1() {
    let (mut rooms, mut host_rx, _room_id) = host_room("team", 4);
    rooms.handle(1, &json!({"type":"add_cpu","level":"easy","team":2}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "team must be 0 or 1"
    );
}

#[test]
fn a_cpu_alone_with_the_host_is_refused_and_two_people_with_a_cpu_play() {
    let (mut rooms, mut host_rx, room_id) = host_room("ffa", 4);
    rooms.handle(1, &add_cpu("hawking"));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Play against CPUs alone in the singleplayer lobby"
    );

    let mut guest_rx = join(&mut rooms, 2, &room_id, "Ben");
    drain_json(&mut host_rx);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = take_type(&drain_json(&mut host_rx), "game_start");
    assert_eq!(start["players"].as_array().unwrap().len(), 3);
    assert_eq!(start["players"][1]["cpu"], "hawking");
    assert_eq!(start["players"][1]["name"], "Hawking");
    assert!(start["players"][2]["cpu"].is_null());
    // Only the people are sent the game, a CPU has nobody to send it to.
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "game_start")["players"][1]["cpu"],
        "hawking"
    );
}

#[test]
fn a_full_room_gives_its_newest_cpu_seat_to_a_joining_human_and_refuses_when_there_is_none() {
    let (mut rooms, mut host_rx, room_id) = host_room("ffa", 3);
    rooms.handle(1, &add_cpu("easy"));
    rooms.handle(1, &add_cpu("hard"));
    drain_json(&mut host_rx);

    let mut guest_rx = join(&mut rooms, 2, &room_id, "Ben");
    let update = take_type(&drain_json(&mut guest_rx), "room_update");
    let players = update["room"]["players"].as_array().unwrap();
    assert_eq!(players.len(), 3);
    assert_eq!(players[1]["cpu"], "easy", "the older CPU keeps its seat");
    assert_eq!(players[2]["name"], "Ben");
    assert_eq!(players[2]["id"], 2);

    // The older CPU gives its seat up next, and once the room is all people there is none left.
    let mut third_rx = join(&mut rooms, 3, &room_id, "Cy");
    let update = take_type(&drain_json(&mut third_rx), "room_update");
    let names: Vec<&str> = update["room"]["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Host", "Ben", "Cy"]);
    let mut fourth_rx = join(&mut rooms, 4, &room_id, "Di");
    assert_eq!(
        take_type(&drain_json(&mut fourth_rx), "error")["message"],
        "Room is full"
    );
}
#[test]
fn a_room_is_called_what_its_host_typed_or_after_the_host() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let mut message = create("Ada", None);
    message["roomName"] = json!("  Friday night  ");
    rooms.handle(1, &message);
    let created = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(created["name"], "Friday night");

    let mut other_rx = connect(&mut rooms, 2);
    drain_json(&mut other_rx);
    let mut blank = create("Bob", None);
    blank["roomName"] = json!("   ");
    rooms.handle(2, &blank);
    let created = take_type(&drain_json(&mut other_rx), "room_update")["room"].clone();
    assert_eq!(created["name"], "Bob's room");

    let mut third_rx = connect(&mut rooms, 3);
    drain_json(&mut third_rx);
    rooms.handle(3, &create("Cy", None));
    let created = take_type(&drain_json(&mut third_rx), "room_update")["room"].clone();
    assert_eq!(created["name"], "Cy's room");

    let mut watcher = connect(&mut rooms, 4);
    drain_json(&mut watcher);
    rooms.handle(4, &json!({"type":"lobby"}));
    let lobby = take_type(&drain_json(&mut watcher), "lobby_update");
    let names: Vec<_> = lobby["rooms"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["name"].clone())
        .collect();
    assert_eq!(
        names,
        [
            json!("Friday night"),
            json!("Bob's room"),
            json!("Cy's room")
        ]
    );
}

#[test]
fn a_profane_room_name_is_refused_and_no_room_is_made() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let mut message = create("Ada", None);
    message["roomName"] = json!("fuck this");
    assert!(!valid_create_room_message(&message));
    rooms.handle(1, &message);
    let sent = drain_json(&mut host_rx);
    assert_eq!(
        take_type(&sent, "error")["message"],
        "That room name is not allowed"
    );
    assert!(rooms.rooms.is_empty());

    // A profane player name is refused the same way, and no room is made either.
    let mut other_rx = connect(&mut rooms, 2);
    drain_json(&mut other_rx);
    rooms.handle(2, &create("shit", None));
    assert_eq!(
        take_type(&drain_json(&mut other_rx), "error")["message"],
        "That name is not allowed"
    );
    assert!(rooms.rooms.is_empty());
}

#[test]
fn a_player_can_rename_in_a_waiting_room_but_not_to_a_profane_name() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.handle(2, &json!({"type":"set_name","name":"  Ben  "}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][1]["name"], "Ben");

    rooms.handle(2, &json!({"type":"set_name","name":"fuck"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "That name is not allowed"
    );
    rooms.handle(2, &json!({"type":"set_name","name":"   "}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "A non-empty player name is required"
    );

    // The host's name is the one the lobby lists.
    let mut watcher = connect(&mut rooms, 3);
    drain_json(&mut watcher);
    rooms.handle(1, &json!({"type":"set_name","name":"Ada L"}));
    let lobby = take_type(&drain_json(&mut watcher), "lobby_update");
    assert_eq!(lobby["rooms"][0]["host"], "Ada L");
}

#[test]
fn a_name_error_says_it_is_about_the_name_and_other_errors_do_not() {
    let mut rooms = RoomManager::new();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    rooms.handle(1, &create("shit", None));
    let error = take_type(&drain_json(&mut rx), "error");
    assert_eq!(error["field"], "name");

    rooms.handle(1, &json!({"type":"join_room","roomId":"nope","name":"Ada"}));
    let error = take_type(&drain_json(&mut rx), "error");
    assert!(error.get("field").is_none());
}

#[test]
fn a_password_error_says_it_is_about_the_password() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let create = create("Ada", Some("secret"));
    rooms.handle_create_room(1, &create, Some((vec![1; 16], vec![2; 32])));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle_join_room(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest","password":"wrong"}),
        Some(false),
    );
    let error = take_type(&drain_json(&mut guest_rx), "error");
    assert_eq!(error["field"], "password");
}

#[test]
fn a_new_name_has_to_be_confirmed_again_and_the_same_one_does_not_unready() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    // The same name again is no change: nothing is sent, nobody is unreadied, no error either.
    rooms.handle(2, &json!({"type":"set_name","name":"Guest"}));
    assert!(drain_json(&mut host_rx).is_empty());
    assert!(drain_json(&mut guest_rx).is_empty());

    rooms.handle(2, &json!({"type":"set_name","name":"Gina"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][1]["name"], "Gina");
    assert_eq!(update["room"]["players"][1]["ready"], false);
}

#[test]
fn names_are_unique_in_a_room_whatever_the_case_but_free_again_elsewhere() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    let mut other_rx = connect(&mut rooms, 3);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    drain_json(&mut other_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // Joining under the host's name, in any case, is refused and says it is about the name.
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"aDa"}),
    );
    let error = take_type(&drain_json(&mut guest_rx), "error");
    assert_eq!(error["message"], "That name is taken in this room");
    assert_eq!(error["field"], "name");
    // ... and offers a free name close to it, which the guest can take as it is.
    assert_eq!(error["suggestion"], "aDa 2");
    assert!(!rooms.memberships.contains_key(&2));

    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Grace"}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    // Renaming onto somebody's name is refused too, and the name stays.
    rooms.handle(2, &json!({"type":"set_name","name":"ADA"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "That name is taken in this room"
    );
    assert!(drain_json(&mut host_rx).is_empty());

    // A player may change the case of their own name.
    rooms.handle(2, &json!({"type":"set_name","name":"GRACE"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][1]["name"], "GRACE");

    // Another room does not mind.
    rooms.handle(3, &create("Ada", None));
    take_type(&drain_json(&mut other_rx), "room_update");
}

#[test]
fn a_rename_waits_a_moment_after_the_last_one() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle(1, &create("Ada", None));
    drain_json(&mut host_rx);

    rooms.handle(1, &json!({"type":"set_name","name":"Ada L"}));
    take_type(&drain_json(&mut host_rx), "room_update");
    rooms.handle(1, &json!({"type":"set_name","name":"Ada M"}));
    let error = take_type(&drain_json(&mut host_rx), "error");
    assert_eq!(
        error["message"],
        "Wait a moment before changing your name again"
    );
    assert_eq!(error["field"], "name");

    rooms.last_rename.clear();
    rooms.handle(1, &json!({"type":"set_name","name":"Ada M"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"][0]["name"], "Ada M");
}

#[test]
fn a_rename_to_a_name_in_the_room_offers_a_free_one() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Grace"}),
    );
    drain_json(&mut guest_rx);

    rooms.handle(2, &json!({"type":"set_name","name":"ada"}));
    let error = take_type(&drain_json(&mut guest_rx), "error");
    assert_eq!(error["field"], "name");
    assert_eq!(error["suggestion"], "ada 2");
}

#[test]
fn only_a_host_rename_in_a_public_room_reaches_the_lobby_list() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    let mut watcher_rx = connect(&mut rooms, 4);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    drain_json(&mut watcher_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Grace"}),
    );
    drain_json(&mut watcher_rx);

    // A guest's name is not on the list.
    rooms.handle(2, &json!({"type":"set_name","name":"Gina"}));
    assert!(drain_json(&mut watcher_rx).is_empty());

    // The host's is.
    rooms.handle(1, &json!({"type":"set_name","name":"Ada L"}));
    let lobby = take_type(&drain_json(&mut watcher_rx), "lobby_update");
    assert_eq!(lobby["rooms"][0]["host"], "Ada L");

    // A private room is not on it at all.
    rooms.handle(1, &json!({"type":"set_room","look":{"visibility":"private","symbol":"moon","color":"#ff8660"}}));
    drain_json(&mut watcher_rx);
    rooms.last_rename.clear();
    rooms.handle(1, &json!({"type":"set_name","name":"Ada P"}));
    assert!(drain_json(&mut watcher_rx).is_empty());
}

#[test]
fn a_rename_is_refused_while_a_game_runs_and_a_non_string_name_is_refused() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Grace"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    // A name that is no string counts as no name.
    rooms.handle(2, &json!({"type":"set_name","name":42}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "A non-empty player name is required"
    );

    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(2, &json!({"type":"set_name","name":"Gina"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "The name cannot change while a game is running"
    );
}

#[test]
fn a_join_with_a_profane_or_missing_name_is_refused_with_the_reason() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Ada", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"shit"}),
    );
    let error = take_type(&drain_json(&mut guest_rx), "error");
    assert_eq!(error["message"], "That name is not allowed");
    assert_eq!(error["field"], "name");

    rooms.handle(2, &json!({"type":"join_room","roomId":room_id}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "join_room requires a roomId and non-empty player name"
    );
    assert!(!rooms.memberships.contains_key(&2));
}

#[test]
fn a_room_the_host_did_not_name_follows_their_rename_and_a_named_one_does_not() {
    let mut rooms = RoomManager::new();
    let mut default_rx = connect(&mut rooms, 1);
    let mut named_rx = connect(&mut rooms, 2);
    drain_json(&mut default_rx);
    drain_json(&mut named_rx);

    rooms.handle(1, &create("Ada", None));
    let update = take_type(&drain_json(&mut default_rx), "room_update");
    assert_eq!(update["room"]["name"], "Ada's room");
    rooms.handle(1, &json!({"type":"set_name","name":"Grace"}));
    let update = take_type(&drain_json(&mut default_rx), "room_update");
    assert_eq!(update["room"]["name"], "Grace's room");

    let mut message = create("Bob", None);
    message["roomName"] = json!("Arena");
    rooms.handle(2, &message);
    drain_json(&mut named_rx);
    rooms.handle(2, &json!({"type":"set_name","name":"Bobby"}));
    let update = take_type(&drain_json(&mut named_rx), "room_update");
    assert_eq!(update["room"]["name"], "Arena");
}

/// A started two-player room (host 1, guest 2) with the host's and guest's queues emptied.
fn started_room(
    rooms: &mut RoomManager,
    password: Option<&str>,
    private: bool,
) -> (
    String,
    mpsc::Receiver<crate::codec::WireMessage>,
    mpsc::Receiver<crate::codec::WireMessage>,
) {
    let mut host_rx = connect(rooms, 1);
    drain_json(&mut host_rx);
    let mut message = create("Host", password);
    if private {
        message["visibility"] = json!("private");
    }
    rooms.handle_create_room(1, &message, password.map(|_| (vec![1; 16], vec![2; 32])));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle_join_room(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
        Some(true),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    (room_id, host_rx, guest_rx)
}

fn watch(
    rooms: &mut RoomManager,
    conn: u64,
    room_id: &str,
) -> mpsc::Receiver<crate::codec::WireMessage> {
    let mut rx = connect(rooms, conn);
    drain_json(&mut rx);
    rooms.handle_join_room(
        conn,
        &json!({"type":"join_room","roomId":room_id,"name":format!("Fan {conn}"),"spectate":true}),
        Some(true),
    );
    rx
}

#[test]
fn a_spectator_joins_a_running_public_game_and_gets_the_start_and_a_keyframe_request() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let mut fan_rx = watch(&mut rooms, 3, &room_id);

    let fan = drain_json(&mut fan_rx);
    let update = take_type(&fan, "room_update");
    assert_eq!(update["you"]["spectator"], true);
    assert_eq!(update["you"]["spectatorId"], 0);
    assert_eq!(update["room"]["spectators"][0]["name"], "Fan 3");
    // The room_update comes first so the client knows its role before the match is built.
    let types: Vec<_> = fan.iter().map(|m| m["type"].as_str().unwrap()).collect();
    assert!(
        types.iter().position(|t| *t == "room_update")
            < types.iter().position(|t| *t == "game_start")
    );
    assert_eq!(
        take_type(&fan, "game_start")["players"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let host = drain_json(&mut host_rx);
    assert!(host.iter().any(|m| m["type"] == "keyframe"));
    assert_eq!(
        take_type(&host, "room_update")["room"]["spectators"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    // Players keep their own view of themselves.
    let guest = take_type(&drain_json(&mut guest_rx), "room_update");
    assert_eq!(guest["you"]["playerId"], 1);
    assert!(guest["you"].get("spectator").is_none());
}

#[test]
fn a_plain_join_to_a_running_public_game_lands_in_the_stands() {
    let mut rooms = RoomManager::new();
    let (room_id, _host_rx, _guest_rx) = started_room(&mut rooms, None, false);
    let mut late_rx = join(&mut rooms, 3, &room_id, "Late");

    let update = take_type(&drain_json(&mut late_rx), "room_update");
    assert_eq!(update["you"]["spectator"], true);
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 2);
}

#[test]
fn walking_in_and_out_of_the_stands_is_rate_limited() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, _guest_rx) = started_room(&mut rooms, None, false);
    let mut fan_rx = connect(&mut rooms, 3);
    drain_json(&mut fan_rx);
    drain_json(&mut host_rx);
    let join = json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true});
    for _ in 0..10 {
        rooms.handle_join_room(3, &join, Some(true));
        rooms.leave_room(3);
    }
    let keyframes = drain_json(&mut host_rx)
        .iter()
        .filter(|m| m["type"] == "keyframe")
        .count();
    assert_eq!(keyframes, super::connections::MAX_SPECTATE_JOINS);
    assert!(drain_json(&mut fan_rx).iter().any(|m| m["type"] == "error"));
}

#[test]
fn spectators_get_the_hosts_state_but_cannot_send_anything_but_bets() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, _guest_rx) = started_room(&mut rooms, None, false);
    let mut fan_rx = watch(&mut rooms, 3, &room_id);
    drain_json(&mut fan_rx);
    drain_json(&mut host_rx);

    let payload =
        rmp_serde::to_vec_named(&json!({"patch":{"phase":"aiming"},"events":[]})).unwrap();
    rooms.handle_state_envelope(1, 1, &crate::codec::state_frame(1, &payload));
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "state")["patch"]["phase"],
        "aiming"
    );

    rooms.handle_state_envelope(3, 2, &crate::codec::state_frame(2, &payload));
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "error")["message"],
        "You are not in a running game"
    );

    rooms.handle(3, &json!({"type":"input","input":{"kind":"fire"}}));
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "error")["message"],
        "Spectators can only bet and cheer"
    );
    assert!(drain_json(&mut host_rx).is_empty());

    rooms.handle(
        3,
        &json!({"type":"input","input":{"kind":"bet","pick":1,"round":true,"stake":50}}),
    );
    let input = take_type(&drain_json(&mut host_rx), "input");
    assert_eq!(input["from"], 0);
    assert_eq!(input["spectator"], true);
    assert_eq!(input["input"]["stake"], 50);

    // Rooting for a ship and cheering it on go through too, from the UFOs of the stands.
    rooms.handle(3, &json!({"type":"input","input":{"kind":"fan","pick":1}}));
    let input = take_type(&drain_json(&mut host_rx), "input");
    assert_eq!(
        (input["spectator"].clone(), input["input"]["kind"].clone()),
        (json!(true), json!("fan"))
    );
    rooms.handle(3, &json!({"type":"input","input":{"kind":"cheer"}}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "input")["input"]["kind"],
        "cheer"
    );

    // Seat-bound actions are refused: a spectator is no host and no player.
    for message in [
        json!({"type":"start_game"}),
        json!({"type":"ready","ready":true}),
        json!({"type":"set_rules","rules":{}}),
    ] {
        rooms.handle(3, &message);
        assert!(drain_json(&mut fan_rx).iter().any(|m| m["type"] == "error"));
    }
}

#[test]
fn spectators_are_limited_in_number_and_their_bets_in_rate() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, _guest_rx) = started_room(&mut rooms, None, false);
    let mut first = None;
    for conn in 10..10 + MAX_SPECTATORS as u64 {
        let rx = watch(&mut rooms, conn, &room_id);
        first.get_or_insert(rx);
    }
    let mut late_rx = watch(&mut rooms, 99, &room_id);
    assert_eq!(
        take_type(&drain_json(&mut late_rx), "error")["message"],
        "The stands are full"
    );

    drain_json(&mut host_rx);
    for _ in 0..30 {
        rooms.handle(
            10,
            &json!({"type":"input","input":{"kind":"bet","pick":0,"round":true}}),
        );
    }
    let bets = drain_json(&mut host_rx)
        .iter()
        .filter(|m| m["type"] == "input")
        .count();
    assert_eq!(bets, super::connections::MAX_SPECTATOR_INPUTS_PER_SECOND);

    // A seat opens when somebody leaves the stands.
    rooms.handle(11, &json!({"type":"leave_room"}));
    let mut again_rx = watch(&mut rooms, 99, &room_id);
    assert!(drain_json(&mut again_rx)
        .iter()
        .any(|m| m["type"] == "room_update"));
}

#[test]
fn a_private_or_locked_game_cannot_be_joined_mid_round_but_a_waiting_one_can_be_watched() {
    let mut rooms = RoomManager::new();
    let (private_id, _h, _g) = started_room(&mut rooms, None, true);
    let mut rx = watch(&mut rooms, 3, &private_id);
    assert_eq!(
        take_type(&drain_json(&mut rx), "error")["message"],
        "This game can only be watched from the start"
    );

    // A waiting room takes the stands, with the password it asks for.
    let mut host_rx = connect(&mut rooms, 20);
    drain_json(&mut host_rx);
    rooms.handle_create_room(
        20,
        &create("Locked", Some("pw")),
        Some((vec![1; 16], vec![2; 32])),
    );
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut fan_rx = connect(&mut rooms, 21);
    drain_json(&mut fan_rx);
    rooms.handle_join_room(
        21,
        &json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true}),
        Some(false),
    );
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "error")["message"],
        "Wrong password"
    );
    rooms.handle_join_room(
        21,
        &json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true}),
        Some(true),
    );
    assert!(drain_json(&mut fan_rx)
        .iter()
        .any(|m| m["type"] == "room_update"));
    // Watching does not count as a player: the host still needs somebody to play with.
    rooms.handle(20, &json!({"type":"start_game"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "At least 2 players are required to start"
    );
}

#[test]
fn a_spectator_leaving_does_not_end_the_game_and_a_closing_room_sends_them_home() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let mut fan_rx = watch(&mut rooms, 3, &room_id);
    let mut other_rx = watch(&mut rooms, 4, &room_id);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    drain_json(&mut fan_rx);
    drain_json(&mut other_rx);

    rooms.disconnect(3);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "playing");
    assert!(update.get("notice").is_none());
    assert_eq!(update["room"]["spectators"].as_array().unwrap().len(), 1);

    rooms.disconnect(1);
    rooms.expire_seats_at(std::time::Instant::now() + SEAT_GRACE);
    assert_eq!(
        take_type(&drain_json(&mut other_rx), "room_closed")["message"],
        "The host left the room"
    );
    assert!(rooms.watching.is_empty());
}

#[test]
fn the_lobby_lists_a_running_public_game_with_its_stands_and_hides_a_locked_one() {
    let mut rooms = RoomManager::new();
    let (room_id, _h, _g) = started_room(&mut rooms, None, false);
    let _fan = watch(&mut rooms, 3, &room_id);
    let listed = rooms.visible_rooms();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0]["status"], "playing");
    assert_eq!(listed[0]["spectators"], 1);

    let mut rooms = RoomManager::new();
    let _locked = started_room(&mut rooms, Some("pw"), false);
    assert!(rooms.visible_rooms().is_empty());
}

#[test]
fn the_stands_hold_as_many_as_the_shared_contract_says() {
    let contract: Value =
        serde_json::from_str(include_str!("../../protocol-contract.json")).unwrap();
    assert_eq!(contract["spectators"]["max"], MAX_SPECTATORS);
}

fn say(rooms: &mut RoomManager, conn: u64, text: &str) {
    rooms.handle(conn, &json!({"type":"chat","text":text}));
}

fn chats(rx: &mut mpsc::Receiver<crate::codec::WireMessage>) -> Vec<Value> {
    drain_json(rx)
        .into_iter()
        .filter(|m| m["type"] == "chat")
        .collect()
}

#[test]
fn chat_reaches_everybody_in_the_room_censored_and_names_the_sender() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let mut fan_rx = watch(&mut rooms, 3, &room_id);
    drain_json(&mut fan_rx);
    let mut outsider_rx = connect(&mut rooms, 9);
    drain_json(&mut outsider_rx);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    say(&mut rooms, 2, "  gg you shit  ");
    for rx in [&mut host_rx, &mut guest_rx, &mut fan_rx] {
        let heard = chats(rx);
        assert_eq!(heard.len(), 1);
        assert_eq!(heard[0]["name"], "Guest");
        assert_eq!(heard[0]["id"], 1);
        assert_eq!(heard[0]["spectator"], false);
        let text = heard[0]["text"].as_str().unwrap();
        assert!(
            text.starts_with("gg you ") && !text.contains("shit"),
            "{text}"
        );
    }
    say(&mut rooms, 3, "nice shot");
    let heard = chats(&mut host_rx);
    assert_eq!(
        (heard[0]["name"].as_str(), heard[0]["spectator"].as_bool()),
        (Some("Fan 3"), Some(true))
    );

    // Somebody outside a room has nobody to talk to; nothing else is said either.
    say(&mut rooms, 9, "hello?");
    assert_eq!(
        take_type(&drain_json(&mut outsider_rx), "error")["message"],
        "Join a room to chat"
    );
    say(&mut rooms, 2, "   ");
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Say something first"
    );
    assert!(chats(&mut host_rx).is_empty());
}

fn cpu_say(rooms: &mut RoomManager, conn: u64, seat: usize, text: &str) {
    rooms.handle(
        conn,
        &json!({"type":"cpu_chat","playerId":seat,"text":text}),
    );
}

#[test]
fn the_host_speaks_for_a_cpu_seat_during_a_game_and_nobody_else_does() {
    let (mut rooms, mut host_rx, room_id) = host_room("ffa", 4);
    let mut guest_rx = join(&mut rooms, 2, &room_id, "Ben");
    rooms.handle(1, &add_cpu("hard"));
    drain_json(&mut host_rx);
    rooms.handle(2, &json!({"type":"ready","ready":true}));

    // While the room waits there is no game to talk in.
    cpu_say(&mut rooms, 1, 2, "E = mc²");
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "You are not in a running game"
    );

    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    cpu_say(&mut rooms, 1, 2, "  God does not play dice, you shit  ");
    for rx in [&mut host_rx, &mut guest_rx] {
        let heard = chats(rx);
        assert_eq!(heard.len(), 1);
        assert_eq!(heard[0]["name"], "Einstein");
        assert_eq!(heard[0]["id"], 2);
        assert_eq!(heard[0]["spectator"], false);
        let text = heard[0]["text"].as_str().unwrap();
        assert!(
            text.starts_with("God does not play dice, you ") && !text.contains("shit"),
            "{text}"
        );
    }

    // A guest cannot put words in a CPU's mouth, and a human seat is no CPU.
    cpu_say(&mut rooms, 2, 2, "I am Einstein");
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can speak for the CPUs"
    );
    cpu_say(&mut rooms, 1, 1, "I am Ben");
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "No CPU sits in that seat"
    );
    assert!(chats(&mut guest_rx).is_empty());

    // The CPUs cannot flood the room, and the host's own chat is not spent on them.
    for _ in 0..10 {
        cpu_say(&mut rooms, 1, 2, "again");
    }
    drain_json(&mut guest_rx);
    say(&mut rooms, 1, "still here");
    assert_eq!(chats(&mut guest_rx).len(), 1);
}

#[test]
fn the_host_can_limit_chat_to_the_players_and_nobody_can_flood_it() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    let mut message = create("Host", None);
    message["rules"] = json!({
        "rounds":5,"maxPlanets":4,"invisiblePlanets":false,"edges":"void",
        "fixedPower":false,"fixedPowerLevel":55,"maxPower":100,"shotTime":20,
        "styleBonuses":false,"neighborGrace":0,"simultaneousShots":false,
        "hiddenAim":false,"fadingTrails":0,"chatPlayersOnly":true
    });
    rooms.handle(1, &message);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["rules"]["chatPlayersOnly"], true);
    let room_id = update["room"]["id"].as_str().unwrap().to_owned();
    let mut fan_rx = watch(&mut rooms, 3, &room_id);
    drain_json(&mut fan_rx);

    // Spectators read along but may not write.
    say(&mut rooms, 3, "can I join in?");
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "error")["message"],
        "Only the players can write in this room"
    );
    say(&mut rooms, 1, "welcome");
    assert_eq!(chats(&mut fan_rx)[0]["text"], "welcome");

    // Five messages in ten seconds, then it is too fast.
    drain_json(&mut host_rx);
    for n in 0..8 {
        say(&mut rooms, 1, &format!("message {n}"));
    }
    let sent = chats(&mut host_rx).len();
    assert_eq!(sent, super::connections::MAX_CHAT_MESSAGES - 1);
}

fn round_report_message(round: i64, seats: usize) -> Value {
    let seat = json!({"score": 10, "shots": 1, "kills": 0, "swingbys": 0, "grazes": 0, "ownGoals": 0, "pickups": 0, "saves": 0, "alive": true});
    json!({
        "type": "round_stats", "round": round, "title": "hit", "survivor": 0, "team": null,
        "seconds": 20.0, "planets": 3, "players": vec![seat; seats], "records": {},
    })
}

fn turn_report_message(round: i64, turn: i64, seats: usize) -> Value {
    json!({
        "type": "turn_stats", "round": round, "turn": turn,
        "players": vec![json!({"score": 10, "alive": true}); seats],
        "shots": [{"n": turn, "turn": turn, "player": 0, "angle": 45.0, "power": 50.0, "powerUp": null, "fork": false, "resolution": "lost", "hits": 0, "hitSeat": null, "hitKind": null, "points": 0}],
    })
}

/// Wait for the writer to have written `rows` rows of a table.
async fn written(stats: &Stats, table: &str, rows: i64) {
    for _ in 0..100 {
        if stats.count(table).await == rows {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(stats.count(table).await, rows, "rows of {table}");
}

/// A running two-person game with the statistics in memory; the host is connection 1.
fn running_game_with_stats() -> (
    RoomManager,
    Arc<Stats>,
    [mpsc::Receiver<crate::codec::WireMessage>; 2],
) {
    let stats = Arc::new(futures_util::FutureExt::now_or_never(Stats::in_memory()).unwrap());
    let mut rooms = RoomManager::new().with_stats(stats.clone());
    let mut host_rx = connect(&mut rooms, 1);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    (rooms, stats, [host_rx, guest_rx])
}

#[tokio::test]
async fn the_hosts_round_report_is_written_down_once() {
    let (mut rooms, stats, [mut host_rx, _guest_rx]) = running_game_with_stats();
    rooms.handle(1, &round_report_message(1, 2));
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_seats", 2).await;
    assert_eq!(stats.count("stat_rounds").await, 1);

    // The same round again, or an earlier one, is turned away.
    rooms.handle(1, &round_report_message(1, 2));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "That round was already reported"
    );
    rooms.handle(1, &round_report_message(2, 2));
    assert!(drain_json(&mut host_rx).is_empty());
}

/// The host reports every round of a game in the standard rules (five), so its results are on screen.
fn play_out(rooms: &mut RoomManager) {
    for round in 1..=5 {
        rooms.handle(1, &round_report_message(round, 2));
    }
}

#[tokio::test]
async fn a_rematch_is_written_down_as_a_game_of_its_own() {
    let (mut rooms, stats, [mut host_rx, mut guest_rx]) = running_game_with_stats();
    rooms.handle(1, &turn_report_message(1, 1, 2));
    rooms.handle(1, &round_report_message(1, 2));
    // Not before the game is over.
    rooms.handle(1, &json!({"type":"rematch","seed":42}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "The game is not over yet"
    );
    for round in 2..=5 {
        rooms.handle(1, &round_report_message(round, 2));
    }
    // Only the host calls it.
    rooms.handle(2, &json!({"type":"rematch","seed":42}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can start a rematch"
    );
    // The host hears it is on, with the seed it asked for; the others only follow the host's game.
    rooms.handle(1, &json!({"type":"rematch","seed":42}));
    assert_eq!(take_type(&drain_json(&mut host_rx), "rematch")["seed"], 42);
    assert!(drain_json(&mut guest_rx).is_empty());
    // The new game's first round and turn are taken again, under a game of their own with the new seed.
    rooms.handle(1, &turn_report_message(1, 1, 2));
    rooms.handle(1, &round_report_message(1, 2));
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_rounds", 6).await;
    assert_eq!(stats.count("stat_matches").await, 2);
    assert_eq!(stats.count("stat_matches WHERE seed = 42").await, 1);
    // A seed is a whole number that fits.
    rooms.handle(1, &json!({"type":"rematch","seed":-1}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed seed"
    );
}

#[tokio::test]
async fn whoever_dropped_out_and_did_not_come_back_sits_out_the_rematch() {
    let (mut rooms, stats, [mut host_rx, _guest_rx]) = running_game_with_stats();
    play_out(&mut rooms);
    rooms.disconnect(2);
    rooms.handle(1, &json!({"type":"rematch","seed":42}));
    take_type(&drain_json(&mut host_rx), "rematch");
    rooms.handle(1, &round_report_message(1, 2));
    written(&stats, "stat_rounds", 6).await;
    let rematch = "match_id IN (SELECT match_id FROM stat_matches WHERE seed = 42)";
    // Nobody played the guest's seat in it: it has no row.
    assert_eq!(
        stats
            .count(&format!("stat_seats WHERE {rematch} AND seat = 1"))
            .await,
        0
    );
    assert_eq!(
        stats
            .count(&format!("stat_seats WHERE {rematch} AND seat = 0"))
            .await,
        1
    );
    // The last game's rounds still name the guest who played them.
    assert_eq!(
        stats
            .count(&format!(
                "stat_seats WHERE NOT {rematch} AND seat = 1 AND player IS NOT NULL"
            ))
            .await,
        5
    );
}

#[tokio::test]
async fn the_hosts_turn_reports_are_written_down_in_order_and_only_while_the_round_is_on() {
    let (mut rooms, stats, [mut host_rx, _guest_rx]) = running_game_with_stats();
    rooms.handle(1, &turn_report_message(1, 1, 2));
    rooms.handle(1, &turn_report_message(1, 2, 2));
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_turns", 4).await;
    assert_eq!(stats.count("stat_shots").await, 2);

    // A turn already reported, or one before it, is turned away.
    for stale in [2, 1] {
        rooms.handle(1, &turn_report_message(1, stale, 2));
        assert_eq!(
            take_type(&drain_json(&mut host_rx), "error")["message"],
            "That turn was already reported"
        );
    }
    // The next round's turns count from one again; once a round is reported, its turns are over.
    rooms.handle(1, &round_report_message(1, 2));
    rooms.handle(1, &turn_report_message(1, 3, 2));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "That round is already over"
    );
    rooms.handle(1, &turn_report_message(2, 1, 2));
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_turns", 6).await;
}

#[tokio::test]
async fn only_the_host_of_a_running_game_may_report_and_only_for_its_own_seats() {
    let (mut rooms, stats, [mut host_rx, mut guest_rx]) = running_game_with_stats();
    for message in [round_report_message(1, 2), turn_report_message(1, 1, 2)] {
        rooms.handle(2, &message);
        assert_eq!(
            take_type(&drain_json(&mut guest_rx), "error")["message"],
            "Only the room host can report stats"
        );
    }
    for message in [round_report_message(1, 3), turn_report_message(1, 1, 3)] {
        rooms.handle(1, &message);
        assert_eq!(
            take_type(&drain_json(&mut host_rx), "error")["message"],
            "Stats do not match the seats"
        );
    }
    rooms.handle(1, &json!({"type": "round_stats", "round": 1}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed round stats"
    );
    rooms.handle(1, &json!({"type": "turn_stats", "round": 1}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Malformed turn stats"
    );
    // A connection outside any game has nothing to report.
    let mut stranger_rx = connect(&mut rooms, 3);
    rooms.handle(3, &round_report_message(1, 2));
    assert_eq!(
        take_type(&drain_json(&mut stranger_rx), "error")["message"],
        "You are not in a running game"
    );
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    assert_eq!(stats.count("stat_rounds").await, 0);
    assert_eq!(stats.count("stat_turns").await, 0);
}

fn seat_report_message(round: i64, turn: i64, player: i64, change: &str, when: &str) -> Value {
    json!({"type": "seat_stats", "round": round, "turn": turn, "player": player, "change": change, "when": when})
}

#[tokio::test]
async fn a_change_at_the_table_is_kept_for_the_host_of_a_running_game_in_the_order_it_came() {
    let (mut rooms, stats, [mut host_rx, mut guest_rx]) = running_game_with_stats();
    // Only the host knows what the room told it; only for a seat of the room; only in a well-formed message.
    rooms.handle(2, &seat_report_message(1, 1, 1, "away", "aiming"));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can report stats"
    );
    rooms.handle(1, &seat_report_message(1, 1, 5, "away", "aiming"));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Stats do not match the seats"
    );
    for bad in [
        json!({"type": "seat_stats", "round": 1, "turn": 1, "player": 1, "change": "dozed", "when": "aiming"}),
        json!({"type": "seat_stats", "round": 1, "turn": 1, "player": 1, "change": "away", "when": "lunch"}),
        json!({"type": "seat_stats", "round": 1, "player": 1, "change": "away", "when": "aiming"}),
    ] {
        rooms.handle(1, &bad);
        assert_eq!(
            take_type(&drain_json(&mut host_rx), "error")["message"],
            "Malformed seat stats"
        );
    }
    // It names its turn, which need not ever go off: the round may be settled before. Two in a turn keep their order.
    rooms.handle(1, &seat_report_message(1, 3, 1, "away", "aiming"));
    rooms.handle(1, &seat_report_message(1, 3, 1, "back", "aiming"));
    assert!(drain_json(&mut host_rx).is_empty());
    // Once the round is reported it is closed, but what belongs to the next one is still welcome.
    rooms.handle(1, &round_report_message(1, 2));
    rooms.handle(1, &seat_report_message(1, 4, 1, "away", "flight"));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "That round is already over"
    );
    rooms.handle(1, &seat_report_message(2, 1, 1, "away", "between"));
    assert!(drain_json(&mut host_rx).is_empty());
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    assert_eq!(stats.count("stat_seat_changes").await, 3);
    // The ones turned away are missing from the recording: the game is not offered as a replay.
    assert_eq!(stats.count("stat_matches WHERE replayable = 0").await, 1);
}

#[tokio::test]
async fn a_game_whose_every_change_at_the_table_was_kept_stays_replayable() {
    let (mut rooms, stats, [mut host_rx, _guest_rx]) = running_game_with_stats();
    rooms.handle(1, &seat_report_message(1, 3, 1, "away", "aiming"));
    rooms.handle(1, &round_report_message(1, 2));
    // What came during the killcam at the round's end belongs to the next round.
    rooms.handle(1, &seat_report_message(2, 1, 1, "back", "between"));
    assert!(drain_json(&mut host_rx).is_empty());
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    assert_eq!(stats.count("stat_seat_changes").await, 2);
    assert_eq!(stats.count("stat_matches WHERE replayable = 0").await, 0);
    assert_eq!(stats.count("stat_matches").await, 1);
}

#[test]
fn without_statistics_reports_are_checked_and_dropped() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &turn_report_message(1, 1, 2));
    rooms.handle(1, &round_report_message(1, 2));
    assert!(drain_json(&mut host_rx).is_empty());
    // The order is still enforced, so a host sees the same answers with or without them.
    rooms.handle(1, &turn_report_message(1, 2, 2));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "That round is already over"
    );
}

#[test]
fn a_dropped_guest_keeps_the_seat_and_the_game_until_the_grace_runs_out() {
    let mut rooms = RoomManager::new();
    let (_room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let token = rooms.rooms.values().next().unwrap().players[1]
        .token
        .clone();
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.disconnect(2);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "playing");
    assert_eq!(update["room"]["players"][1]["connected"], false);
    assert!(update["notice"]
        .as_str()
        .unwrap()
        .contains("lost the connection"));

    // Still inside the grace: nothing is given up.
    rooms.expire_seats_at(std::time::Instant::now());
    assert_eq!(rooms.rooms.values().next().unwrap().players.len(), 2);

    // A new connection takes the seat back and the host is asked for a complete frame.
    let mut back_rx = connect(&mut rooms, 7);
    drain_json(&mut back_rx);
    rooms.handle(7, &json!({"type":"resume","token":token}));
    let update = take_type(&drain_json(&mut back_rx), "room_update");
    assert_eq!(update["you"]["playerId"], 1);
    assert_eq!(update["room"]["status"], "playing");
    assert_eq!(update["room"]["players"][1]["connected"], true);
    assert!(drain_json(&mut host_rx)
        .iter()
        .any(|m| m["type"] == "keyframe"));

    // The seat can use its new connection, and the grace no longer applies to it.
    rooms.handle(
        7,
        &json!({"type":"input","input":{"kind":"aim","angle":15,"power":50}}),
    );
    assert!(drain_json(&mut host_rx)
        .iter()
        .any(|m| m["type"] == "input" && m["from"] == 1));
    rooms.expire_seats_at(std::time::Instant::now() + SEAT_GRACE);
    assert_eq!(rooms.rooms.values().next().unwrap().players.len(), 2);
}

#[test]
fn a_dropped_host_can_come_back_and_nobody_else_is_sent_away() {
    let mut rooms = RoomManager::new();
    let (_room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let token = rooms.rooms.values().next().unwrap().players[0]
        .token
        .clone();
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.disconnect(1);
    let messages = drain_json(&mut guest_rx);
    assert!(messages.iter().all(|m| m["type"] != "room_closed"));
    assert_eq!(
        take_type(&messages, "room_update")["room"]["status"],
        "playing"
    );

    let mut back_rx = connect(&mut rooms, 9);
    drain_json(&mut back_rx);
    rooms.handle(9, &json!({"type":"resume","token":token}));
    let update = take_type(&drain_json(&mut back_rx), "room_update");
    assert_eq!(update["you"]["playerId"], 0);
    assert_eq!(update["you"]["host"], true);
    // The host's state reaches the guest again over the new connection.
    let payload =
        rmp_serde::to_vec_named(&json!({"patch":{"phase":"aiming"},"events":[]})).unwrap();
    rooms.handle_state_envelope(9, 5, &crate::codec::state_frame(5, &payload));
    assert_eq!(take_type(&drain_json(&mut guest_rx), "state")["seq"], 5);
}

#[test]
fn a_token_that_is_not_held_any_more_is_turned_away() {
    let mut rooms = RoomManager::new();
    let (_room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let token = rooms.rooms.values().next().unwrap().players[1]
        .token
        .clone();
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.disconnect(2);
    rooms.expire_seats_at(std::time::Instant::now() + SEAT_GRACE);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "room_update")["room"]["status"],
        "waiting"
    );

    let mut late_rx = connect(&mut rooms, 8);
    drain_json(&mut late_rx);
    rooms.handle(8, &json!({"type":"resume","token":token}));
    assert_eq!(
        take_type(&drain_json(&mut late_rx), "resume_failed")["message"],
        "Your seat was given up"
    );
    rooms.handle(8, &json!({"type":"resume","token":"nonsense"}));
    assert_eq!(
        take_type(&drain_json(&mut late_rx), "resume_failed")["type"],
        "resume_failed"
    );
}

/// A started room on `rooms`: the host on connection 1, Ben on 2 and Cleo on 3, every queue emptied.
fn started_three(mut rooms: RoomManager, mode: &str) -> (RoomManager, [Inbox; 3]) {
    let mut host_rx = connect(&mut rooms, 1);
    drain_json(&mut host_rx);
    rooms.handle(
        1,
        &json!({"type":"create_room","name":"Host","mode":mode,"gameMode":"classic","maxPlayers":4}),
    );
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut ben_rx = join(&mut rooms, 2, &room_id, "Ben");
    let mut cleo_rx = join(&mut rooms, 3, &room_id, "Cleo");
    for conn in [2, 3] {
        rooms.handle(conn, &json!({"type":"ready","ready":true}));
    }
    rooms.handle(1, &json!({"type":"start_game"}));
    for rx in [&mut host_rx, &mut ben_rx, &mut cleo_rx] {
        assert!(drain_json(rx).iter().any(|m| m["type"] == "game_start"));
    }
    (rooms, [host_rx, ben_rx, cleo_rx])
}

#[test]
fn a_guest_who_leaves_a_running_game_leaves_an_empty_seat_and_the_others_play_on() {
    let (mut rooms, [mut host_rx, mut ben_rx, mut cleo_rx]) =
        started_three(RoomManager::new(), "ffa");
    let token = rooms.rooms.values().next().unwrap().players[1]
        .token
        .clone();

    rooms.handle(2, &json!({"type":"leave_room"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "playing");
    assert_eq!(update["notice"], "Ben left the game");
    // The seats keep their numbers: they are the game's player indexes.
    let players = update["room"]["players"].as_array().unwrap();
    assert_eq!(players.len(), 3);
    assert_eq!(players[1]["name"], "Ben");
    assert_eq!(players[1]["left"], true);
    assert_eq!(players[2]["left"], false);
    assert_eq!(update["you"]["playerId"], 0);
    assert_eq!(
        take_type(&drain_json(&mut cleo_rx), "room_update")["you"]["playerId"],
        2
    );
    assert!(drain_json(&mut ben_rx)
        .iter()
        .any(|m| m["type"] == "lobby_update"));

    // The host still reports every seat, and the seat is nobody's to take back.
    rooms.handle(1, &round_report_message(1, 3));
    assert!(drain_json(&mut host_rx).is_empty());
    let mut back_rx = connect(&mut rooms, 7);
    drain_json(&mut back_rx);
    rooms.handle(7, &json!({"type":"resume","token":token}));
    assert_eq!(
        take_type(&drain_json(&mut back_rx), "resume_failed")["message"],
        "Your seat was given up"
    );

    // With one person left there is nobody to play against: the room waits again, without the empty seat.
    rooms.handle(3, &json!({"type":"leave_room"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "waiting");
    assert_eq!(update["notice"], "Cleo left – the game was ended");
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 1);
}

#[test]
fn leaving_a_game_of_two_ends_it() {
    let mut rooms = RoomManager::new();
    let (_room_id, mut host_rx, _guest_rx) = started_room(&mut rooms, None, false);
    rooms.handle(2, &json!({"type":"leave_room"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "waiting");
    assert_eq!(update["notice"], "Guest left – the game was ended");
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 1);
}

#[test]
fn a_team_left_empty_ends_the_game_and_the_room_waits_with_the_rest() {
    let (mut rooms, [mut host_rx, _ben_rx, mut cleo_rx]) =
        started_three(RoomManager::new(), "team");
    // Host and Cleo are in team 0, Ben alone in team 1.
    rooms.handle(2, &json!({"type":"leave_room"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "waiting");
    let players = update["room"]["players"].as_array().unwrap();
    assert_eq!(players.len(), 2);
    assert_eq!(players[1]["name"], "Cleo");
    assert_eq!(players[1]["id"], 1);
    assert_eq!(
        take_type(&drain_json(&mut cleo_rx), "room_update")["you"]["playerId"],
        1
    );
}

#[test]
fn a_guest_who_drops_out_is_waited_for_minutes_and_then_counts_as_left() {
    let (mut rooms, [mut host_rx, _ben_rx, _cleo_rx]) = started_three(RoomManager::new(), "ffa");
    rooms.disconnect(2);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "playing");
    assert_eq!(update["room"]["players"][1]["connected"], false);
    assert_eq!(update["room"]["players"][1]["left"], false);
    assert_eq!(
        update["notice"],
        "Ben lost the connection – the seat is held for 5 min"
    );

    let lost = std::time::Instant::now();
    rooms.expire_seats_at(lost + std::time::Duration::from_secs(4 * 60));
    assert!(drain_json(&mut host_rx).is_empty());

    // The others play on; the seat is nobody's now.
    rooms.expire_seats_at(lost + SEAT_GRACE);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "playing");
    assert_eq!(update["notice"], "Ben did not come back");
    assert_eq!(update["room"]["players"][1]["left"], true);
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 3);
}

#[test]
fn a_seat_held_past_the_end_of_its_game_goes_with_it() {
    let (mut rooms, [mut host_rx, _ben_rx, _cleo_rx]) = started_three(RoomManager::new(), "team");
    // Host and Cleo are in team 0, Ben alone in team 1. Cleo drops out, then Ben leaves: the game is over.
    rooms.disconnect(3);
    rooms.handle(2, &json!({"type":"leave_room"}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["status"], "waiting");
    // Nothing is left for the held seat to keep a place in, and it would keep the next game from starting.
    let players = update["room"]["players"].as_array().unwrap();
    assert_eq!(players.len(), 1);
    assert_eq!(players[0]["name"], "Host");
}

#[test]
fn each_dropped_guest_keeps_the_grace_period_chosen_when_they_dropped() {
    let (mut rooms, [mut host_rx, _ben_rx, _cleo_rx]) = started_three(RoomManager::new(), "ffa");
    rooms.disconnect(2);
    drain_json(&mut host_rx);
    // With Ben away, only the host is left at the table with Cleo: Cleo dropping out leaves the host shooting alone.
    rooms.disconnect(3);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "room_update")["notice"],
        "Cleo lost the connection – the seat is held for 1 min"
    );
    rooms.expire_seats_at(std::time::Instant::now() + DUEL_SEAT_GRACE);
    let notices: Vec<Value> = drain_json(&mut host_rx)
        .into_iter()
        .filter(|m| m["type"] == "room_update")
        .map(|m| m["notice"].clone())
        .collect();
    // Cleo's one-minute hold expires, but Ben keeps the five-minute grace announced when he dropped.
    assert_eq!(notices, [json!("Cleo did not come back")]);
    assert!(!rooms.rooms.values().next().unwrap().players[1].left);
    rooms.expire_seats_at(std::time::Instant::now() + SEAT_GRACE);
    assert!(drain_json(&mut host_rx)
        .iter()
        .any(|m| m["notice"] == "Ben did not come back – the game was ended"));
}

#[test]
fn a_seat_left_empty_in_a_running_game_still_counts_as_taken_in_the_lobby() {
    let (mut rooms, [_host_rx, _ben_rx, _cleo_rx]) = started_three(RoomManager::new(), "ffa");
    let mut watcher = connect(&mut rooms, 9);
    drain_json(&mut watcher);
    rooms.handle(2, &json!({"type":"leave_room"}));
    let lobby = take_type(&drain_json(&mut watcher), "lobby_update");
    assert_eq!(lobby["rooms"][0]["players"], 3);
}

#[test]
fn a_dropped_host_is_waited_for_seconds_not_minutes() {
    let (mut rooms, [mut host_rx, mut ben_rx, _cleo_rx]) = started_three(RoomManager::new(), "ffa");
    drain_json(&mut host_rx);
    rooms.disconnect(1);
    assert_eq!(
        take_type(&drain_json(&mut ben_rx), "room_update")["notice"],
        "Host lost the connection – the seat is held for 30 s"
    );
    rooms.expire_seats_at(std::time::Instant::now() + HOST_SEAT_GRACE);
    assert!(drain_json(&mut ben_rx)
        .iter()
        .any(|m| m["type"] == "room_closed"));
}

#[tokio::test]
async fn a_seat_held_for_a_drop_still_counts_in_the_statistics() {
    let stats = Arc::new(Stats::in_memory().await);
    let (mut rooms, [mut host_rx, _ben_rx, _cleo_rx]) =
        started_three(RoomManager::new().with_stats(stats.clone()), "ffa");
    rooms.disconnect(2);
    drain_json(&mut host_rx);
    rooms.handle(1, &round_report_message(1, 3));
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_seats", 3).await;
}

#[tokio::test]
async fn the_seat_of_somebody_who_left_still_counts_in_the_statistics() {
    let stats = Arc::new(Stats::in_memory().await);
    let (mut rooms, [mut host_rx, _ben_rx, _cleo_rx]) =
        started_three(RoomManager::new().with_stats(stats.clone()), "ffa");
    rooms.handle(2, &json!({"type":"leave_room"}));
    drain_json(&mut host_rx);
    rooms.handle(1, &round_report_message(1, 3));
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_seats", 3).await;
}

#[tokio::test]
async fn a_seat_left_in_an_earlier_round_is_written_as_nobody_s() {
    let stats = Arc::new(Stats::in_memory().await);
    let (mut rooms, [mut host_rx, _ben_rx, _cleo_rx]) =
        started_three(RoomManager::new().with_stats(stats.clone()), "ffa");
    rooms.handle(1, &round_report_message(1, 3));
    written(&stats, "stat_seats", 3).await;
    // Ben leaves during round 2: he played some of it, so it is his; round 3 he never played.
    rooms.handle(2, &json!({"type":"leave_room"}));
    drain_json(&mut host_rx);
    rooms.handle(1, &round_report_message(2, 3));
    written(&stats, "stat_seats", 6).await;
    rooms.handle(1, &turn_report_message(3, 1, 3));
    written(&stats, "stat_turns", 2).await;
    rooms.handle(1, &round_report_message(3, 3));
    written(&stats, "stat_seats", 8).await;
    assert!(drain_json(&mut host_rx).is_empty());
}

#[test]
fn a_drop_in_a_waiting_room_still_frees_the_seat_at_once() {
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle(1, &create("Host", None));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert!(!update["you"]["token"].as_str().unwrap().is_empty());
    let room_id = update["room"]["id"].as_str().unwrap().to_owned();
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain_json(&mut host_rx);
    rooms.disconnect(2);
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert_eq!(update["room"]["players"].as_array().unwrap().len(), 1);
}

fn state(seq: u64) -> Vec<u8> {
    let payload = rmp_serde::to_vec_named(&json!({"patch":{},"events":[]})).unwrap();
    crate::codec::state_frame(seq, &payload)
}

fn states(rx: &mut mpsc::Receiver<crate::codec::WireMessage>) -> Vec<Value> {
    drain_json(rx)
        .into_iter()
        .map(|m| m["seq"].clone())
        .filter(|seq| !seq.is_null())
        .collect()
}

#[test]
fn the_host_s_state_goes_through_the_room_s_relay_while_the_room_manager_is_held() {
    let mut rooms = RoomManager::new();
    let (_room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    let slot = rooms.relay_slot(1).unwrap();
    let manager = parking_lot::Mutex::new(rooms);
    let _held = manager.lock();
    let relay = slot.get().expect("a running game's host has a relay");
    assert_eq!(relay.forward(1, 1, &state(1)), Forward::Sent);
    assert_eq!(states(&mut guest_rx), vec![json!(1)]);
    assert_eq!(
        relay.forward(1, 1, &state(1)),
        Forward::Refused("State sequence must increase monotonically")
    );
    assert_eq!(relay.forward(2, 2, &state(2)), Forward::NotHost);
    assert!(states(&mut guest_rx).is_empty());
}

#[test]
fn who_hears_a_room_s_relay_follows_who_is_in_the_room() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let mut fan_rx = connect(&mut rooms, 3);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true}),
    );
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    drain_json(&mut fan_rx);
    let relay = rooms.relay_slot(1).unwrap().get().unwrap();

    // A spectator who walks in mid-game hears the next frame.
    assert_eq!(relay.forward(1, 1, &state(1)), Forward::Sent);
    assert_eq!(states(&mut guest_rx), vec![json!(1)]);
    assert_eq!(states(&mut fan_rx), vec![json!(1)]);

    // Whoever leaves hears no more, and their connection points at no relay.
    rooms.handle(3, &json!({"type":"leave_room"}));
    assert!(rooms.relay_slot(3).unwrap().get().is_none());
    assert_eq!(relay.forward(1, 2, &state(2)), Forward::Sent);
    assert_eq!(states(&mut guest_rx), vec![json!(2)]);
    assert!(states(&mut fan_rx).is_empty());

    // A dropped guest's seat is held, but the old connection hears nothing.
    rooms.disconnect(2);
    assert_eq!(relay.forward(1, 3, &state(3)), Forward::Sent);
    assert!(states(&mut guest_rx).is_empty());

    // Once the room is gone, so is its relay: the host's frames go nowhere and nobody is told twice.
    rooms.handle(1, &json!({"type":"leave_room"}));
    assert!(!rooms.rooms.contains_key(&room_id));
    assert!(rooms.relay_slot(1).unwrap().get().is_none());
    assert_eq!(relay.forward(1, 4, &state(4)), Forward::NotHost);
    rooms.handle_state_envelope(1, 4, &state(4));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "You are not in a running game"
    );
}

#[test]
fn a_new_game_in_the_room_starts_the_state_sequence_over() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    rooms.handle_state_envelope(1, 40, &state(40));
    assert_eq!(states(&mut guest_rx), vec![json!(40)]);

    rooms.reset_to_waiting(&room_id);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    // Between games the host's late frames are dropped: nobody gets them, and the host is told nothing.
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);
    rooms.handle_state_envelope(1, 41, &state(41));
    assert!(drain_json(&mut host_rx).is_empty());
    assert!(states(&mut guest_rx).is_empty());
    rooms.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut guest_rx);
    rooms.handle_state_envelope(1, 1, &state(1));
    assert_eq!(states(&mut guest_rx), vec![json!(1)]);
}

#[test]
fn the_host_ends_a_running_game_and_the_room_waits_again() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);

    // A guest has no say, and the game goes on.
    rooms.handle(2, &json!({"type":"end_game"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "Only the room host can end the game"
    );
    assert_eq!(rooms.rooms[&room_id].status.as_str(), "playing");

    rooms.handle(1, &json!({"type":"end_game"}));
    for rx in [&mut host_rx, &mut guest_rx] {
        let update = take_type(&drain_json(rx), "room_update");
        assert_eq!(update["room"]["status"], "waiting");
        assert_eq!(update["room"]["players"].as_array().unwrap().len(), 2);
        assert_eq!(update["room"]["players"][1]["ready"], false);
        assert_eq!(update["notice"], "The host ended the game");
    }

    // Nothing is running any more: a second call is refused, and the room can start again.
    rooms.handle(1, &json!({"type":"end_game"}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "No game is running"
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    assert_eq!(rooms.rooms[&room_id].status.as_str(), "playing");
}

#[test]
fn a_seat_token_is_found_without_looking_through_the_rooms_and_forgotten_with_its_room() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    let token = rooms.rooms[&room_id].players[1].token.clone();
    assert_eq!(rooms.tokens.get(&token), Some(&room_id));
    drain_json(&mut host_rx);
    drain_json(&mut guest_rx);

    rooms.disconnect(2);
    let mut back_rx = connect(&mut rooms, 7);
    rooms.handle(7, &json!({"type":"resume","token":token}));
    assert_eq!(
        take_type(&drain_json(&mut back_rx), "room_update")["you"]["playerId"],
        1
    );
    // The seat's new connection hears the host's frames.
    rooms.handle_state_envelope(1, 1, &state(1));
    assert_eq!(states(&mut back_rx), vec![json!(1)]);

    rooms.handle(1, &json!({"type":"leave_room"}));
    assert!(rooms.tokens.is_empty());
    assert!(rooms.wires.is_empty());
}

#[test]
fn a_closed_connection_is_sent_nothing_by_a_relay_that_has_not_heard_yet() {
    let mut rooms = RoomManager::new();
    let (_room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    drain_json(&mut host_rx);
    let relay = rooms.relay_slot(1).unwrap().get().unwrap();
    // Closed under the room manager, without the room being synced: the relay still lists the guest.
    rooms.net.close(2);
    drain_json(&mut guest_rx);
    assert_eq!(relay.forward(1, 1, &state(1)), Forward::Sent);
    assert!(states(&mut guest_rx).is_empty());
}

#[test]
fn a_dev_relays_pretend_player_is_a_person_in_the_room_and_a_cpu_in_the_game() {
    let (rooms, mut host_rx, room_id) = host_room("ffa", 4);
    let mut rooms = rooms.with_bots();
    let mut bot_rx = connect(&mut rooms, 2);
    rooms.mark_bot(2, crate::wire::CpuLevel::Hard);
    drain_json(&mut bot_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Bot 1"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    let update = take_type(&drain_json(&mut host_rx), "room_update");
    assert!(
        update["room"]["players"][1]["cpu"].is_null(),
        "the room sees a person"
    );

    // The host and the pretend player are the two people a game needs; the host plays its seat.
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = take_type(&drain_json(&mut host_rx), "game_start");
    assert_eq!(start["players"][1]["cpu"], "hard");
    assert!(start["players"][0]["cpu"].is_null());
}

#[test]
fn a_public_relay_ignores_a_connection_that_says_it_is_a_pretend_player() {
    let (mut rooms, mut host_rx, room_id) = host_room("ffa", 4);
    let _bot_rx = join(&mut rooms, 2, &room_id, "Bot 1");
    rooms.mark_bot(2, crate::wire::CpuLevel::Hard);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = take_type(&drain_json(&mut host_rx), "game_start");
    assert!(start["players"][1]["cpu"].is_null());
}

/// A room of two clients, the host choosing these power-ups, each saying which of the extensions' it has; returns the manager and
/// what each was sent at the start.
fn table_with_power_ups(
    chosen: Value,
    host_has: &[&str],
    guest_has: &[&str],
) -> (RoomManager, String, Value, Value) {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_power_ups(1, &names(host_has));
    drain_json(&mut host_rx);
    let mut create = create("Host", None);
    create["rules"] = json!({ "powerUps": true, "powerUpKinds": chosen });
    rooms.handle(1, &create);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_power_ups(2, &names(guest_has));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let host_start = take_type(&drain_json(&mut host_rx), "game_start");
    let guest_start = take_type(&drain_json(&mut guest_rx), "game_start");
    (rooms, room_id, host_start, guest_start)
}

#[test]
fn a_table_of_clients_that_all_have_a_power_up_lays_it() {
    let (_, _, host, guest) = table_with_power_ups(
        json!(["teleport", "mine:ghost"]),
        &["mine:ghost"],
        &["mine:ghost", "pro:armour"],
    );
    assert_eq!(
        host["rules"]["powerUpKinds"],
        json!(["teleport", "mine:ghost"])
    );
    assert_eq!(guest["rules"], host["rules"]);
}

#[test]
fn a_table_with_one_client_that_lacks_it_plays_with_the_smallest_set() {
    let (_, _, host, guest) = table_with_power_ups(
        json!(["teleport", "mine:ghost", "pro:armour"]),
        &["mine:ghost", "pro:armour"],
        &["pro:armour"],
    );
    // Both are sent the same rules: what the host would otherwise lay and the guest could not read is left out.
    assert_eq!(
        host["rules"]["powerUpKinds"],
        json!(["teleport", "pro:armour"])
    );
    assert_eq!(guest["rules"], host["rules"]);
}

#[test]
fn a_table_that_has_nothing_in_common_plays_without_the_choice_and_without_power_ups_if_none_of_the_games_own_was_chosen(
) {
    let (_, _, host, _) = table_with_power_ups(json!(["mine:ghost"]), &["mine:ghost"], &[]);
    assert_eq!(host["rules"]["powerUps"], json!(false));
    let (_, _, host, _) =
        table_with_power_ups(json!(["teleport", "mine:ghost"]), &["mine:ghost"], &[]);
    assert_eq!(host["rules"]["powerUps"], json!(true));
    assert_eq!(host["rules"]["powerUpKinds"], json!(["teleport"]));
}

#[test]
fn a_client_that_says_nothing_has_only_the_games_own_and_names_the_relay_does_not_know_are_dropped()
{
    let (rooms, _, host, _) =
        table_with_power_ups(json!(["teleport", "mine:ghost"]), &["mine:ghost"], &[]);
    assert_eq!(host["rules"]["powerUpKinds"], json!(["teleport"]));
    assert_eq!(rooms.net.power_ups(1), ["mine:ghost"]);
    let mut rooms = RoomManager::new();
    connect(&mut rooms, 5);
    rooms.set_power_ups(
        5,
        &[
            "mine:ghost".to_string(),
            "made:up".to_string(),
            "preview".to_string(),
        ],
    );
    assert_eq!(rooms.net.power_ups(5), ["mine:ghost"]);
}

#[test]
fn somebody_who_comes_into_a_running_game_needs_the_power_ups_it_lays() {
    let (mut rooms, room_id, _, _) = table_with_power_ups(
        json!(["teleport", "mine:ghost"]),
        &["mine:ghost"],
        &["mine:ghost"],
    );
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    let said = drain_json(&mut plain_rx);
    assert_eq!(
        take_type(&said, "error")["message"],
        "This game uses power-ups, anomalies or rules your version does not have"
    );
    assert!(!said.iter().any(|m| m["type"] == "game_start"));

    // One that has them walks in, and is sent the rules the table plays by.
    let mut fan_rx = connect(&mut rooms, 4);
    rooms.set_power_ups(4, &["mine:ghost".to_string()]);
    drain_json(&mut fan_rx);
    rooms.handle(
        4,
        &json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true}),
    );
    let start = take_type(&drain_json(&mut fan_rx), "game_start");
    assert_eq!(
        start["rules"]["powerUpKinds"],
        json!(["teleport", "mine:ghost"])
    );
}

/// Like `table_with_power_ups`, for the anomalies the host chose and each client has.
fn table_with_anomalies(
    chosen: Value,
    host_has: &[&str],
    guest_has: &[&str],
) -> (RoomManager, String, Value, Value) {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_anomalies(1, &names(host_has));
    drain_json(&mut host_rx);
    let mut create = create("Host", None);
    create["rules"] = json!({ "anomalies": chosen });
    rooms.handle(1, &create);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_anomalies(2, &names(guest_has));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let host_start = take_type(&drain_json(&mut host_rx), "game_start");
    let guest_start = take_type(&drain_json(&mut guest_rx), "game_start");
    (rooms, room_id, host_start, guest_start)
}

#[test]
fn a_table_plays_by_the_anomalies_every_client_has_and_the_games_own() {
    let (_, _, host, guest) = table_with_anomalies(
        json!(["pinball", "mine:wind"]),
        &["mine:wind"],
        &["mine:wind"],
    );
    assert_eq!(host["rules"]["anomalies"], json!(["pinball", "mine:wind"]));
    assert_eq!(guest["rules"], host["rules"]);

    // One client without it: the anomaly is left out for everybody, the game's own stay.
    let (_, _, host, guest) = table_with_anomalies(
        json!(["pinball", "mine:wind", "pro:mirror"]),
        &["mine:wind", "pro:mirror"],
        &["pro:mirror"],
    );
    assert_eq!(host["rules"]["anomalies"], json!(["pinball", "pro:mirror"]));
    assert_eq!(guest["rules"], host["rules"]);

    // Nothing in common: none of the extensions', and the match plays on without them.
    let (_, _, host, _) = table_with_anomalies(json!(["mine:wind"]), &["mine:wind"], &[]);
    assert_eq!(host["rules"]["anomalies"], json!([]));
}

#[test]
fn anomalies_and_power_ups_the_relay_was_not_told_about_are_refused_and_dropped() {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    let mut bad = create("Host", None);
    bad["rules"] = json!({ "anomalies": ["made:up"] });
    rooms.handle(1, &bad);
    assert!(drain_json(&mut rx).iter().any(|m| m["type"] == "error"));
    rooms.set_anomalies(
        1,
        &[
            "mine:wind".to_string(),
            "made:up".to_string(),
            "pinball".to_string(),
        ],
    );
    assert_eq!(rooms.net.anomalies(1), ["mine:wind"]);
}

#[test]
fn somebody_who_comes_into_a_running_game_needs_the_anomalies_it_plays_by() {
    let (mut rooms, room_id, _, _) =
        table_with_anomalies(json!(["mine:wind"]), &["mine:wind"], &["mine:wind"]);
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    assert_eq!(
        take_type(&drain_json(&mut plain_rx), "error")["message"],
        "This game uses power-ups, anomalies or rules your version does not have"
    );
}

#[test]
fn a_plain_game_at_a_table_of_extensions_lets_a_plain_client_watch() {
    // Both at the table have the extension's power-up and anomaly; the host chose only the game's own.
    let (mut rooms, room_id, _, _) =
        table_with_power_ups(json!(["teleport"]), &["mine:ghost"], &["mine:ghost"]);
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    let said = drain_json(&mut plain_rx);
    assert!(!said.iter().any(|m| m["type"] == "error"), "{said:?}");
    assert!(said.iter().any(|m| m["type"] == "game_start"));

    let (mut rooms, room_id, _, _) =
        table_with_anomalies(json!(["pinball"]), &["mine:wind"], &["mine:wind"]);
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    let said = drain_json(&mut plain_rx);
    assert!(!said.iter().any(|m| m["type"] == "error"), "{said:?}");
    assert!(said.iter().any(|m| m["type"] == "game_start"));
}

/// Like `table_with_anomalies`, for the extras of extensions (bonuses on a kill): no choice of the host's, only what each client has.
fn table_with_bonuses(
    host_has: &[&str],
    guest_has: &[&str],
) -> (RoomManager, String, Value, Value) {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_bonuses(1, &names(host_has));
    drain_json(&mut host_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_bonuses(2, &names(guest_has));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let host_start = take_type(&drain_json(&mut host_rx), "game_start");
    let guest_start = take_type(&drain_json(&mut guest_rx), "game_start");
    (rooms, room_id, host_start, guest_start)
}

#[test]
fn a_table_pays_the_extras_every_client_has() {
    let (_, _, host, guest) =
        table_with_bonuses(&["mine:far-hit", "pro:ace"], &["mine:far-hit", "pro:ace"]);
    assert_eq!(host["bonuses"], json!(["mine:far-hit", "pro:ace"]));
    assert_eq!(guest["bonuses"], host["bonuses"]);

    // One client without one of them: it falls away for everybody.
    let (_, _, host, guest) = table_with_bonuses(&["mine:far-hit", "pro:ace"], &["pro:ace"]);
    assert_eq!(host["bonuses"], json!(["pro:ace"]));
    assert_eq!(guest["bonuses"], host["bonuses"]);

    // Nothing in common, or nothing at all: the field is not there, and the game pays its own only.
    let (_, _, host, guest) = table_with_bonuses(&["mine:far-hit"], &[]);
    assert!(host.get("bonuses").is_none() && guest.get("bonuses").is_none());
}

#[test]
fn the_lobby_is_told_which_bonuses_fall_away_for_whom_once_somebody_has_them() {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_bonuses(1, &names(&["mine:far-hit", "pro:ace"]));
    drain_json(&mut host_rx);
    rooms.handle(1, &create("Host", None));
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    // Alone, the host has all of it.
    assert!(room.get("table").is_none());
    let room_id = room["id"].as_str().unwrap().to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_bonuses(2, &names(&["pro:ace"]));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Anna"}),
    );
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(
        room["table"],
        json!({ "bonuses": [{ "kind": "mine:far-hit", "lacking": ["Anna"] }] })
    );
    // Nobody at the table has a bonus the operator listed: no news.
    let mut plain = RoomManager::new();
    let mut rx = connect(&mut plain, 1);
    drain_json(&mut rx);
    plain.handle(1, &create("Host", None));
    assert!(take_type(&drain_json(&mut rx), "room_update")["room"]
        .get("table")
        .is_none());
}

#[test]
fn an_extra_the_relay_was_not_told_about_is_dropped_from_what_a_client_has() {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    rooms.set_bonuses(
        1,
        &[
            "mine:far-hit".to_string(),
            "made:up".to_string(),
            "bounty".to_string(),
        ],
    );
    assert_eq!(rooms.net.bonuses(1), ["mine:far-hit"]);
}

#[test]
fn somebody_in_the_stands_of_a_game_that_pays_an_extra_they_lack_still_comes_in() {
    // The extras are told by name in the events, so a client without the extension shows them by their name: no reason to turn it away.
    let (mut rooms, room_id, _, _) = table_with_bonuses(&["mine:far-hit"], &["mine:far-hit"]);
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    let start = take_type(&drain_json(&mut plain_rx), "game_start");
    assert_eq!(start["bonuses"], json!(["mine:far-hit"]));
}

/// Like `table_with_bonuses`, for the planet styles and sun kinds of extensions: no choice of the host's, only what each client has.
fn table_with_worlds(
    host_has: [&[&str]; 2],
    guest_has: [&[&str]; 2],
) -> (RoomManager, Value, Value) {
    crate::worlds::allow_for_tests();
    let lists = |has: [&[&str]; 2]| {
        [0, 1].map(|i| has[i].iter().map(|s| s.to_string()).collect::<Vec<_>>())
    };
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_worlds(1, &lists(host_has));
    drain_json(&mut host_rx);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_worlds(2, &lists(guest_has));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let host_start = take_type(&drain_json(&mut host_rx), "game_start");
    let guest_start = take_type(&drain_json(&mut guest_rx), "game_start");
    (rooms, host_start, guest_start)
}

#[test]
fn a_table_lays_the_planet_styles_and_sun_kinds_every_client_has() {
    let both: [&[&str]; 2] = [&["mine:glass", "pro:moss"], &["mine:violet"]];
    let (_, host, guest) = table_with_worlds(both, both);
    assert_eq!(host["planetStyles"], json!(["mine:glass", "pro:moss"]));
    assert_eq!(host["sunKinds"], json!(["mine:violet"]));
    assert_eq!(guest["planetStyles"], host["planetStyles"]);
    assert_eq!(guest["sunKinds"], host["sunKinds"]);

    // One client without some: they fall away for everybody, each kind on its own.
    let (_, host, guest) = table_with_worlds(both, [&["pro:moss"], &[]]);
    assert_eq!(host["planetStyles"], json!(["pro:moss"]));
    assert_eq!(guest["planetStyles"], host["planetStyles"]);
    assert!(host.get("sunKinds").is_none() && guest.get("sunKinds").is_none());

    // Nothing in common, or nothing at all: the fields are not there, and the worlds are the game's own.
    let (_, host, guest) = table_with_worlds([&["mine:glass"], &[]], [&[], &[]]);
    for start in [&host, &guest] {
        assert!(start.get("planetStyles").is_none() && start.get("sunKinds").is_none());
    }
}

#[test]
fn a_name_the_relay_was_not_told_about_is_dropped_from_what_a_client_has() {
    crate::worlds::allow_for_tests();
    let mut rooms = RoomManager::new();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    let claim = |names: &[&str]| names.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    rooms.set_worlds(
        1,
        &[
            claim(&["mine:glass", "made:up", "rocky"]),
            claim(&["mine:glass", "mine:violet"]),
        ],
    );
    assert_eq!(
        rooms.net.worlds(1, crate::worlds::Kind::PlanetStyle),
        ["mine:glass"]
    );
    // A planet style's name is no sun kind.
    assert_eq!(
        rooms.net.worlds(1, crate::worlds::Kind::SunKind),
        ["mine:violet"]
    );
}

/// Like `table_with_power_ups`, for the rules of extensions the host chose (`extra`) and each client has.
fn table_with_rules(
    extra: Value,
    host_has: &[&str],
    guest_has: &[&str],
) -> (RoomManager, String, Value, Value) {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_extra_rules(1, &names(host_has));
    drain_json(&mut host_rx);
    let mut create = create("Host", None);
    create["rules"] = json!({ "rounds": 3, "extra": extra });
    rooms.handle(1, &create);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_extra_rules(2, &names(guest_has));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let host_start = take_type(&drain_json(&mut host_rx), "game_start");
    let guest_start = take_type(&drain_json(&mut guest_rx), "game_start");
    (rooms, room_id, host_start, guest_start)
}

#[test]
fn a_table_whose_clients_all_have_a_rule_plays_by_its_value() {
    let (_, _, host, guest) = table_with_rules(
        json!({ "mine:drag": "heavy", "mine:tags": ["b", "a"] }),
        &["mine:drag", "mine:tags"],
        &["mine:drag", "mine:tags", "pro:level"],
    );
    // The set comes back in the operator's order, and the rest of the rules are as the host set them.
    assert_eq!(
        host["rules"]["extra"],
        json!({ "mine:drag": "heavy", "mine:tags": ["a", "b"] })
    );
    assert_eq!(host["rules"]["rounds"], json!(3));
    assert_eq!(guest["rules"], host["rules"]);
}

#[test]
fn a_rule_that_one_client_lacks_falls_back_to_its_default_for_everybody() {
    let (_, _, host, guest) = table_with_rules(
        json!({ "mine:drag": "light", "mine:fog": true, "pro:level": 3 }),
        &["mine:drag", "mine:fog", "pro:level"],
        &["mine:fog", "pro:level"],
    );
    // The default is no entry: both are sent the rules without the rule the guest cannot read, and the others stay.
    assert_eq!(
        host["rules"]["extra"],
        json!({ "mine:fog": true, "pro:level": 3 })
    );
    assert_eq!(guest["rules"], host["rules"]);

    // Nothing in common: no `extra` at all.
    let (_, _, host, guest) = table_with_rules(json!({ "mine:fog": true }), &["mine:fog"], &[]);
    assert!(host["rules"].get("extra").is_none());
    assert_eq!(guest["rules"], host["rules"]);
}

#[test]
fn rules_the_relay_was_not_told_about_are_refused_and_names_it_does_not_know_are_dropped() {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    for extra in [
        json!({ "made:up": true }),
        json!({ "mine:drag": "sideways" }),
        json!({ "mine:fog": "yes" }),
        json!({ "mine:tags": ["a", "z"] }),
        json!({ "pro:level": 4 }),
    ] {
        let mut bad = create("Host", None);
        bad["rules"] = json!({ "extra": extra });
        rooms.handle(1, &bad);
        assert!(
            drain_json(&mut rx).iter().any(|m| m["type"] == "error"),
            "{extra}"
        );
    }
    rooms.set_extra_rules(
        1,
        &[
            "mine:fog".to_string(),
            "made:up".to_string(),
            "rounds".to_string(),
        ],
    );
    assert_eq!(rooms.net.extra_rules(1), ["mine:fog"]);
}

#[test]
fn somebody_who_comes_into_a_running_game_needs_the_rules_it_plays_by() {
    let (mut rooms, room_id, _, _) =
        table_with_rules(json!({ "mine:fog": true }), &["mine:fog"], &["mine:fog"]);
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    assert_eq!(
        take_type(&drain_json(&mut plain_rx), "error")["message"],
        "This game uses power-ups, anomalies or rules your version does not have"
    );
    let mut fan_rx = connect(&mut rooms, 4);
    rooms.set_extra_rules(4, &["mine:fog".to_string()]);
    drain_json(&mut fan_rx);
    rooms.handle(
        4,
        &json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true}),
    );
    let start = take_type(&drain_json(&mut fan_rx), "game_start");
    assert_eq!(start["rules"]["extra"], json!({ "mine:fog": true }));

    // A game that plays by none of them keeps nobody out, whatever the table has.
    let (mut rooms, room_id, _, _) = table_with_rules(json!({}), &["mine:fog"], &["mine:fog"]);
    let mut plain_rx = connect(&mut rooms, 3);
    drain_json(&mut plain_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    );
    assert!(drain_json(&mut plain_rx)
        .iter()
        .any(|m| m["type"] == "game_start"));
}

#[test]
fn the_lobby_is_told_which_rules_of_extensions_fall_away_and_who_lacks_them() {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_extra_rules(1, &names(&["mine:drag", "mine:fog"]));
    drain_json(&mut host_rx);
    let mut create = create("Host", None);
    create["rules"] = json!({ "extra": { "mine:drag": "light", "mine:fog": true } });
    rooms.handle(1, &create);
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    // Alone, the host has all of it.
    assert!(room.get("table").is_none());
    let room_id = room["id"].as_str().unwrap().to_owned();
    let mut guest_rx = connect(&mut rooms, 2);
    rooms.set_extra_rules(2, &names(&["mine:fog"]));
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Anna"}),
    );
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(
        room["table"],
        json!({ "rules": [{ "kind": "mine:drag", "lacking": ["Anna"] }] })
    );
    // The room's own rules are still what the host chose.
    assert_eq!(
        room["rules"]["extra"],
        json!({ "mine:drag": "light", "mine:fog": true })
    );
}

/// A waiting room of a host who chose `power_ups` and `anomalies`, with the extension kinds each of them has.
fn waiting_room_with_choice(
    power_ups: Value,
    anomalies: Value,
    host_has: (&[&str], &[&str]),
) -> (
    RoomManager,
    String,
    mpsc::Receiver<crate::codec::WireMessage>,
) {
    crate::protocol::allow_test_power_ups();
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_power_ups(1, &names(host_has.0));
    rooms.set_anomalies(1, &names(host_has.1));
    drain_json(&mut host_rx);
    let mut create = create("Host", None);
    create["rules"] =
        json!({ "powerUps": true, "powerUpKinds": power_ups, "anomalies": anomalies });
    rooms.handle(1, &create);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    (rooms, room_id, host_rx)
}

fn join_with(
    rooms: &mut RoomManager,
    conn: u64,
    room_id: &str,
    name: &str,
    spectate: bool,
    has: (&[&str], &[&str]),
) -> mpsc::Receiver<crate::codec::WireMessage> {
    let names = |has: &[&str]| has.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut rx = connect(rooms, conn);
    rooms.set_power_ups(conn, &names(has.0));
    rooms.set_anomalies(conn, &names(has.1));
    drain_json(&mut rx);
    rooms.handle(
        conn,
        &json!({"type":"join_room","roomId":room_id,"name":name,"spectate":spectate}),
    );
    rx
}

#[test]
fn the_lobby_is_told_what_the_table_cannot_play_and_who_lacks_it() {
    let (mut rooms, room_id, mut host_rx) = waiting_room_with_choice(
        json!(["teleport", "mine:ghost", "pro:armour"]),
        json!(["mine:wind"]),
        (&["mine:ghost", "pro:armour"], &["mine:wind"]),
    );
    // Alone, the host has all of it.
    let mut guest_rx = join_with(
        &mut rooms,
        2,
        &room_id,
        "Anna",
        false,
        (&["pro:armour"], &["mine:wind"]),
    );
    let host_room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    let guest_room = take_type(&drain_json(&mut guest_rx), "room_update")["room"].clone();
    let expected = json!({ "powerUps": [{ "kind": "mine:ghost", "lacking": ["Anna"] }] });
    assert_eq!(host_room["table"], expected);
    assert_eq!(guest_room["table"], expected);
    // The rules are what the host chose, in the lobby.
    assert_eq!(
        host_room["rules"]["powerUpKinds"],
        json!(["teleport", "mine:ghost", "pro:armour"])
    );

    // Somebody in the stands who lacks the anomaly and the other power-up is named for both.
    let mut fan_rx = join_with(&mut rooms, 3, &room_id, "Ben", true, (&[], &[]));
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(
        room["table"],
        json!({
            "powerUps": [
                { "kind": "mine:ghost", "lacking": ["Anna", "Ben"] },
                { "kind": "pro:armour", "lacking": ["Ben"] },
            ],
            "anomalies": [{ "kind": "mine:wind", "lacking": ["Ben"] }],
        })
    );
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "room_update")["room"]["table"],
        room["table"]
    );

    // The one who lacks the most leaves: the note shrinks, and goes when the last one leaves.
    rooms.handle(3, &json!({"type":"leave_room"}));
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(room["table"], expected);
    rooms.handle(2, &json!({"type":"leave_room"}));
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert!(room.get("table").is_none());
}

#[test]
fn a_cpu_does_not_count_for_the_table_and_the_game_still_starts_by_the_smallest_set() {
    let (mut rooms, room_id, mut host_rx) = waiting_room_with_choice(
        json!(["teleport", "mine:ghost"]),
        json!([]),
        (&["mine:ghost"], &[]),
    );
    rooms.handle(1, &add_cpu("easy"));
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert!(room.get("table").is_none());
    let mut guest_rx = join_with(&mut rooms, 2, &room_id, "Anna", false, (&[], &[]));
    let room = take_type(&drain_json(&mut host_rx), "room_update")["room"].clone();
    assert_eq!(
        room["table"],
        json!({ "powerUps": [{ "kind": "mine:ghost", "lacking": ["Anna"] }] })
    );
    drain_json(&mut guest_rx);
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    drain_json(&mut host_rx);
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = take_type(&drain_json(&mut host_rx), "game_start");
    assert_eq!(start["rules"]["powerUpKinds"], json!(["teleport"]));
    // The running game is not a lobby: it says nothing of the table.
    assert!(take_type(&drain_json(&mut guest_rx), "room_update")["room"]
        .get("table")
        .is_none());
}

#[test]
fn rooms_without_extension_kinds_and_a_table_that_has_them_all_carry_no_table() {
    let (mut rooms, room_id, mut host_rx) =
        waiting_room_with_choice(json!(["teleport"]), json!(["pinball"]), (&[], &[]));
    join_with(&mut rooms, 2, &room_id, "Anna", false, (&[], &[]));
    assert!(take_type(&drain_json(&mut host_rx), "room_update")["room"]
        .get("table")
        .is_none());
    let (mut rooms, room_id, mut host_rx) = waiting_room_with_choice(
        json!(["teleport", "mine:ghost"]),
        json!(["mine:wind"]),
        (&["mine:ghost"], &["mine:wind"]),
    );
    join_with(
        &mut rooms,
        2,
        &room_id,
        "Anna",
        false,
        (&["mine:ghost"], &["mine:wind"]),
    );
    assert!(take_type(&drain_json(&mut host_rx), "room_update")["room"]
        .get("table")
        .is_none());
}

/// A table for the game-mode tests: connection 1 has the modes in `host_has` and creates a room of `mode`; the room's id comes back
/// with the manager and the host's receiver (empty when the room was refused).
fn room_of_mode(
    mode: &str,
    host_has: &[&str],
) -> (
    RoomManager,
    Option<String>,
    mpsc::Receiver<crate::codec::WireMessage>,
) {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    rooms.set_game_modes(
        1,
        &host_has.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
    );
    drain_json(&mut host_rx);
    let mut message = create("Host", None);
    message["gameMode"] = json!(mode);
    rooms.handle(1, &message);
    let sent = drain_json(&mut host_rx);
    let id = sent
        .iter()
        .rev()
        .find(|m| m["type"] == "room_update")
        .and_then(|m| m["room"]["id"].as_str().map(str::to_owned));
    let sent_error = sent.iter().any(|m| m["type"] == "error");
    assert_eq!(id.is_some(), !sent_error);
    (rooms, id, host_rx)
}

#[test]
fn a_room_of_an_extensions_mode_needs_a_mode_the_operator_named_and_a_host_that_has_it() {
    // Not in the operator's list: refused, even from a client that claims it.
    let (_, id, _) = room_of_mode("made:up", &["made:up"]);
    assert!(id.is_none());
    // In the list, but the host's client never said it has it.
    let (_, id, _) = room_of_mode("mine:orbit", &[]);
    assert!(id.is_none());
    // Both: the room is made and carries the mode.
    let (mut rooms, id, mut host_rx) = room_of_mode("mine:orbit", &["mine:orbit"]);
    assert!(id.is_some());
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle(2, &json!({"type":"lobby"}));
    let lobby = take_type(&drain_json(&mut guest_rx), "lobby_update");
    assert_eq!(lobby["rooms"][0]["gameMode"], "mine:orbit");
    // The game's own modes are everybody's.
    let (_, id, _) = room_of_mode("solar", &[]);
    assert!(id.is_some());
    drain_json(&mut host_rx);
}

#[test]
fn a_client_without_an_extensions_mode_can_neither_join_nor_watch_its_room() {
    let (mut rooms, id, mut host_rx) = room_of_mode("mine:orbit", &["mine:orbit"]);
    let room_id = id.unwrap();
    let mut plain_rx = connect(&mut rooms, 2);
    drain_json(&mut plain_rx);
    for join in [
        json!({"type":"join_room","roomId":room_id,"name":"Plain"}),
        json!({"type":"join_room","roomId":room_id,"name":"Plain","spectate":true}),
    ] {
        rooms.handle(2, &join);
        let sent = drain_json(&mut plain_rx);
        assert_eq!(
            take_type(&sent, "error")["message"],
            crate::protocol::NO_GAME_MODE,
            "{join}"
        );
    }
    assert!(drain_json(&mut host_rx)
        .iter()
        .all(|m| m["type"] != "room_update"));
    // A client that has the mode joins; so does one that claims a mode the relay never heard of (the claim is dropped, not an error).
    let mut guest_rx = connect(&mut rooms, 3);
    rooms.set_game_modes(3, &["mine:orbit".to_string(), "made:up".to_string()]);
    drain_json(&mut guest_rx);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    assert!(drain_json(&mut guest_rx)
        .iter()
        .any(|m| m["type"] == "room_update"));
    assert!(rooms
        .net
        .has_game_mode(3, crate::wire::GameMode::Extension("mine:orbit")));
    assert!(!rooms
        .net
        .has_game_mode(3, crate::wire::GameMode::Extension("made:up")));
}

#[test]
fn a_host_changes_a_room_to_an_extensions_mode_only_when_everybody_at_the_table_has_it() {
    let (mut rooms, id, mut host_rx) = room_of_mode("classic", &["mine:orbit"]);
    let room_id = id.unwrap();
    let mut guest_rx = connect(&mut rooms, 2);
    drain_json(&mut guest_rx);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain"}),
    );
    drain_json(&mut host_rx);
    let change = json!({"type":"set_rules","rules":{"rounds":3},"gameMode":"mine:orbit"});
    rooms.handle(1, &change);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        crate::protocol::NO_GAME_MODE_AT_TABLE
    );
    assert_eq!(
        rooms.rooms[&room_id].game_mode,
        crate::wire::GameMode::Classic
    );
    // Once the guest has it, the room changes.
    rooms.set_game_modes(2, &["mine:orbit".to_string()]);
    rooms.handle(1, &change);
    assert_eq!(
        rooms.rooms[&room_id].game_mode,
        crate::wire::GameMode::Extension("mine:orbit")
    );
}

#[test]
fn a_tournament_level_never_plays_an_extensions_mode() {
    crate::protocol::allow_test_power_ups();
    let rules = json!({"rounds": 3});
    assert!(crate::command::parse_stage(&json!({"gameMode":"solar","rules":rules})).is_some());
    assert!(crate::command::parse_stage(&json!({"gameMode":"mine:orbit","rules":rules})).is_none());
}

// ———————————————————————— secret state: a seat's own part, and a seat's secret ————————————————————————

/// Connection `conn` has the game mode `mine:orbit` and, when `keeps`, says it can keep its secrets.
fn has_orbit(rooms: &mut RoomManager, conn: u64, keeps: bool) {
    let names = ["mine:orbit".to_string()];
    rooms.set_game_modes(conn, &names);
    rooms.set_secret_modes(conn, if keeps { &names[..] } else { &[] });
}

/// A running game of `mine:orbit` that keeps secrets: the host is connection 1 (seat 0), the guests 2 and 3 (seats 1 and 2) and a fan
/// of the stands 4. Everybody can keep secrets. The room's id and every connection's inbox, drained, come back.
fn secret_table(stats: Option<Arc<Stats>>) -> (RoomManager, String, [Inbox; 4]) {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    if let Some(stats) = stats {
        rooms = rooms.with_stats(stats);
    }
    has_orbit(&mut rooms, 1, true);
    let mut host_rx = connect(&mut rooms, 1);
    has_orbit(&mut rooms, 1, true);
    let mut message = create("Host", None);
    message["gameMode"] = json!("mine:orbit");
    rooms.handle(1, &message);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let a_rx = connect(&mut rooms, 2);
    has_orbit(&mut rooms, 2, true);
    let b_rx = connect(&mut rooms, 3);
    has_orbit(&mut rooms, 3, true);
    for (conn, name) in [(2, "Anna"), (3, "Ben")] {
        rooms.handle(
            conn,
            &json!({"type":"join_room","roomId":room_id,"name":name}),
        );
        rooms.handle(conn, &json!({"type":"ready","ready":true}));
    }
    rooms.handle(1, &json!({"type":"start_game"}));
    let fan_rx = connect(&mut rooms, 4);
    has_orbit(&mut rooms, 4, true);
    rooms.handle_join_room(
        4,
        &json!({"type":"join_room","roomId":room_id,"name":"Fan","spectate":true}),
        Some(true),
    );
    assert!(rooms.rooms[&room_id].secret, "the table keeps secrets");
    let mut inboxes = [host_rx, a_rx, b_rx, fan_rx];
    inboxes.iter_mut().for_each(|rx| {
        drain_json(rx);
    });
    (rooms, room_id, inboxes)
}

fn public_frame(rooms: &mut RoomManager, seq: u64) {
    let payload =
        rmp_serde::to_vec_named(&json!({"patch":{"phase":"aiming"},"events":[]})).unwrap();
    rooms.handle_state_envelope(1, seq, &crate::codec::state_frame(seq, &payload));
}

fn seat_frame(rooms: &mut RoomManager, conn: u64, seq: u64, seat: u16, state: Value) {
    let payload = rmp_serde::to_vec_named(&json!({ "state": state })).unwrap();
    rooms.handle_state_envelope(conn, seq, &crate::codec::seat_frame(seq, seat, &payload));
}

#[test]
fn a_seat_gets_its_own_part_of_the_state_and_no_other_connection_does() {
    let (mut rooms, _id, [mut host_rx, mut a_rx, mut b_rx, mut fan_rx]) = secret_table(None);
    public_frame(&mut rooms, 1);
    seat_frame(&mut rooms, 1, 1, 1, json!({"hiding": {"x": 412, "y": 77}}));
    seat_frame(&mut rooms, 1, 1, 2, json!({"hiding": {"x": 9, "y": 9}}));

    // Anna (seat 1) has hers, and only hers.
    let anna = drain_json(&mut a_rx);
    let own: Vec<_> = anna.iter().filter(|m| m["type"] == "seat_state").collect();
    assert_eq!(own.len(), 1);
    assert_eq!(own[0]["seat"], 1);
    assert_eq!(own[0]["state"]["hiding"]["x"], 412);
    // Ben (seat 2) has his; not a byte of Anna's.
    let ben = drain_json(&mut b_rx);
    let own: Vec<_> = ben.iter().filter(|m| m["type"] == "seat_state").collect();
    assert_eq!(own.len(), 1);
    assert_eq!(own[0]["state"]["hiding"]["x"], 9);
    assert!(!format!("{ben:?}").contains("412"));
    // The stands and the host (who has it all) are sent no seat's part; both still hear the public frame.
    for (name, rx) in [("fan", &mut fan_rx), ("host", &mut host_rx)] {
        let heard = drain_json(rx);
        assert!(heard.iter().all(|m| m["type"] != "seat_state"), "{name}");
        assert_eq!(
            heard.iter().filter(|m| m["type"] == "state").count(),
            usize::from(name == "fan")
        );
    }
}

#[test]
fn a_seat_frame_is_the_hosts_alone_follows_its_state_frame_and_is_for_a_game_that_keeps_secrets() {
    let (mut rooms, _id, [mut host_rx, mut a_rx, mut b_rx, _fan_rx]) = secret_table(None);
    public_frame(&mut rooms, 1);
    drain_json(&mut a_rx);
    // A guest cannot hand another seat a part of the state.
    seat_frame(&mut rooms, 2, 1, 2, json!({"hiding": "lies"}));
    assert_eq!(
        take_type(&drain_json(&mut a_rx), "error")["message"],
        "Only the room host can send state"
    );
    assert!(drain_json(&mut b_rx)
        .iter()
        .all(|m| m["type"] != "seat_state"));
    // The host's frame has to belong to the public frame it came after.
    seat_frame(&mut rooms, 1, 5, 1, json!({"hiding": 1}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "A seat's state must follow its state frame"
    );
    // A seat nobody holds is nobody to tell: no error, nothing sent.
    seat_frame(&mut rooms, 1, 1, 7, json!({"hiding": 1}));
    assert!(drain_json(&mut host_rx).is_empty());

    // A game that keeps no secrets takes no seat frame: the clients at its table might not understand it.
    let mut plain = RoomManager::new();
    let mut plain_host = connect(&mut plain, 1);
    plain.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut plain_host), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest_rx = join(&mut plain, 2, &room_id, "Guest");
    plain.handle(2, &json!({"type":"ready","ready":true}));
    plain.handle(1, &json!({"type":"start_game"}));
    drain_json(&mut plain_host);
    drain_json(&mut guest_rx);
    public_frame(&mut plain, 1);
    seat_frame(&mut plain, 1, 1, 1, json!({"hiding": 1}));
    assert_eq!(
        take_type(&drain_json(&mut plain_host), "error")["message"],
        "This game keeps no secrets"
    );
    assert!(drain_json(&mut guest_rx)
        .iter()
        .all(|m| m["type"] != "seat_state"));
}

#[test]
fn a_seats_secret_reaches_the_host_and_nobody_else() {
    let (mut rooms, _id, [mut host_rx, mut a_rx, mut b_rx, mut fan_rx]) = secret_table(None);
    rooms.handle(
        2,
        &json!({"type":"secret","value":{"stay":false,"jump":[3,4]}}),
    );
    let host = drain_json(&mut host_rx);
    let secret = take_type(&host, "secret");
    assert_eq!(secret["from"], 1);
    assert_eq!(secret["value"]["jump"][1], 4);
    // Not the other seat, not the stands, and not even the sender is told it went.
    for rx in [&mut a_rx, &mut b_rx, &mut fan_rx] {
        assert!(drain_json(rx).iter().all(|m| m["type"] != "secret"));
    }
    // The host has no need of the relay for its own, the stands have no secrets, and nothing is sent empty or large.
    rooms.handle(1, &json!({"type":"secret","value":1}));
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        "Host input is not accepted"
    );
    rooms.handle(4, &json!({"type":"secret","value":1}));
    assert_eq!(
        take_type(&drain_json(&mut fan_rx), "error")["message"],
        "The stands have no secrets to send"
    );
    rooms.handle(2, &json!({"type":"secret"}));
    rooms.handle(2, &json!({"type":"secret","value":null}));
    rooms.handle(
        2,
        &json!({"type":"secret","value":"x".repeat(crate::protocol::MAX_SECRET_BYTES)}),
    );
    let refused = drain_json(&mut a_rx);
    assert_eq!(refused.iter().filter(|m| m["type"] == "error").count(), 3);
    assert!(drain_json(&mut host_rx).is_empty());
    // And not more than a few a second.
    for _ in 0..30 {
        rooms.handle(3, &json!({"type":"secret","value":"stay"}));
    }
    assert_eq!(
        drain_json(&mut host_rx)
            .iter()
            .filter(|m| m["type"] == "secret")
            .count(),
        super::connections::MAX_SECRETS_PER_SECOND
    );
}

#[test]
fn a_secret_is_for_a_game_that_keeps_secrets_only() {
    let mut rooms = RoomManager::new();
    let (room_id, mut host_rx, mut guest_rx) = started_room(&mut rooms, None, false);
    assert!(!rooms.rooms[&room_id].secret);
    rooms.handle(2, &json!({"type":"secret","value":"stay"}));
    assert_eq!(
        take_type(&drain_json(&mut guest_rx), "error")["message"],
        "This game keeps no secrets"
    );
    assert!(drain_json(&mut host_rx).is_empty());
}

#[test]
fn a_client_that_cannot_keep_a_modes_secrets_gets_neither_a_seat_nor_a_place_in_the_stands() {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    has_orbit(&mut rooms, 1, true);
    let mut message = create("Host", None);
    message["gameMode"] = json!("mine:orbit");
    rooms.handle(1, &message);
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    // An older client has the mode (an earlier version of the extension) but says nothing of secrets.
    let mut old_rx = connect(&mut rooms, 2);
    has_orbit(&mut rooms, 2, false);
    for join in [
        json!({"type":"join_room","roomId":room_id,"name":"Old"}),
        json!({"type":"join_room","roomId":room_id,"name":"Old","spectate":true}),
    ] {
        rooms.handle(2, &join);
        assert_eq!(
            take_type(&drain_json(&mut old_rx), "error")["message"],
            crate::protocol::NO_SECRET_STATE,
            "{join}"
        );
    }
    assert!(drain_json(&mut host_rx)
        .iter()
        .all(|m| m["type"] != "room_update"));
    // A client that says it can keep them (a name it also has) sits down.
    let mut new_rx = connect(&mut rooms, 3);
    has_orbit(&mut rooms, 3, true);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":room_id,"name":"New"}),
    );
    assert!(drain_json(&mut new_rx)
        .iter()
        .any(|m| m["type"] == "room_update"));
    // A claim for a mode the client does not have, or the relay does not know, counts for nothing.
    let mut liar = connect(&mut rooms, 4);
    rooms.set_secret_modes(4, &["mine:orbit".to_string(), "made:up".to_string()]);
    assert!(!rooms
        .net
        .keeps_secrets(4, crate::wire::GameMode::Extension("mine:orbit")));
    rooms.handle(
        4,
        &json!({"type":"join_room","roomId":room_id,"name":"Liar"}),
    );
    assert_eq!(
        take_type(&drain_json(&mut liar), "error")["message"],
        crate::protocol::NO_GAME_MODE
    );
    // The game's own modes keep no secrets, whatever a client says.
    assert!(!rooms.net.keeps_secrets(3, crate::wire::GameMode::Classic));
}

#[test]
fn a_host_changes_a_room_to_a_mode_that_keeps_secrets_only_when_everybody_at_the_table_can() {
    crate::protocol::allow_test_power_ups();
    let mut rooms = RoomManager::new();
    let mut host_rx = connect(&mut rooms, 1);
    has_orbit(&mut rooms, 1, true);
    rooms.handle(1, &create("Host", None));
    let room_id = take_type(&drain_json(&mut host_rx), "room_update")["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    // Anna has the mode but cannot keep its secrets; the room is still a plain one, so she may sit down.
    let mut old_rx = connect(&mut rooms, 2);
    has_orbit(&mut rooms, 2, false);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Anna"}),
    );
    drain_json(&mut host_rx);
    let change = json!({"type":"set_rules","rules":{"rounds":3},"gameMode":"mine:orbit"});
    rooms.handle(1, &change);
    assert_eq!(
        take_type(&drain_json(&mut host_rx), "error")["message"],
        crate::protocol::NO_GAME_MODE_AT_TABLE
    );
    assert_eq!(
        rooms.rooms[&room_id].game_mode,
        crate::wire::GameMode::Classic
    );
    // A host whose own client cannot keep them plays the mode as its older self does: the table is not held to anything.
    has_orbit(&mut rooms, 1, false);
    rooms.handle(1, &change);
    assert_eq!(
        rooms.rooms[&room_id].game_mode,
        crate::wire::GameMode::Extension("mine:orbit")
    );
    drain_json(&mut old_rx);
}

#[tokio::test]
async fn a_game_that_keeps_secrets_is_a_replay_when_the_host_reports_what_its_seats_answered() {
    let stats = Arc::new(futures_util::FutureExt::now_or_never(Stats::in_memory()).unwrap());
    let (mut rooms, _id, [mut host_rx, ..]) = secret_table(Some(stats.clone()));
    // A client that logs its placements (as the game's does): the game is not marked unreplayable for lack of them.
    let mut turn = turn_report_message(1, 1, 3);
    turn["placements"] = json!([]);
    rooms.handle(1, &turn);
    assert!(drain_json(&mut host_rx).is_empty());
    written(&stats, "stat_turns", 3).await;
    // A turn alone does not keep the game from being a replay, and no answer is written before the round is reported.
    assert_eq!(stats.count("stat_matches WHERE replayable = 0").await, 0);
    assert_eq!(stats.count("stat_secrets").await, 0);
    // The round's report carries the answers: they are written down in the order they came, with the moment each came at.
    let mut round = round_report_message(1, 3);
    round["turns"] = json!(1);
    round["secrets"] = json!([
        {"round": 1, "turn": 1, "player": 2, "when": "aiming", "value": 7},
        {"round": 1, "turn": 1, "player": 1, "when": "flight", "at": 12, "value": {"pick": [3, 4]}},
    ]);
    rooms.handle(1, &round);
    // The other rounds of the rules (five) went off without a shot, and had nothing answered.
    for n in 2..=5 {
        let mut quiet = round_report_message(n, 3);
        quiet["turns"] = json!(0);
        quiet["secrets"] = json!([]);
        rooms.handle(1, &quiet);
    }
    written(&stats, "stat_rounds", 5).await;
    written(&stats, "stat_secrets", 2).await;
    assert_eq!(stats.count("stat_matches WHERE replayable = 0").await, 0);
    let replay = stats
        .replay(&stats.only_match_id().await)
        .await
        .unwrap()
        .expect("a whole game");
    assert_eq!(
        replay["secrets"],
        json!([
            {"round": 1, "turn": 1, "player": 2, "when": "aiming", "value": 7},
            {"round": 1, "turn": 1, "player": 1, "when": "flight", "at": 12, "value": {"pick": [3, 4]}},
        ])
    );
}

#[tokio::test]
async fn a_game_that_keeps_secrets_without_its_answers_is_written_down_but_not_offered_as_a_replay()
{
    let stats = Arc::new(futures_util::FutureExt::now_or_never(Stats::in_memory()).unwrap());
    let (mut rooms, _id, _rx) = secret_table(Some(stats.clone()));
    // A host that says nothing of what its seats answered (an old one, or a game with more answers than a report carries).
    rooms.handle(1, &round_report_message(1, 3));
    written(&stats, "stat_rounds", 1).await;
    assert_eq!(stats.count("stat_matches WHERE replayable = 0").await, 1);
    assert_eq!(stats.count("stat_secrets").await, 0);
}

#[tokio::test]
async fn a_game_that_keeps_no_secrets_keeps_none_even_when_the_host_sends_some() {
    let (mut plain, plain_stats, [_h, _g]) = running_game_with_stats();
    let mut round = round_report_message(1, 2);
    round["secrets"] = json!([{"round": 1, "turn": 1, "player": 1, "when": "aiming", "value": 7}]);
    plain.handle(1, &round);
    written(&plain_stats, "stat_rounds", 1).await;
    assert_eq!(plain_stats.count("stat_secrets").await, 0);
    assert_eq!(
        plain_stats.count("stat_matches WHERE replayable = 0").await,
        0
    );
}

/// A relay with `MAX_SEATS=10`, `OPEN_SEATS=6` and the test keys 1 and 2.
fn pass_relay() -> RoomManager {
    use crate::pass::{testing::public_key, PassKeys};
    RoomManager::new()
        .with_seat_limit(10)
        .with_open_seats(6)
        .with_pass_keys(
            PassKeys::parse(&format!("{},{}", public_key(1), public_key(2))).expect("keys"),
        )
}

fn create_of(seats: usize) -> serde_json::Value {
    json!({"type":"create_room","name":"Host","mode":"team","gameMode":"classic","maxPlayers":seats})
}

/// What the relay answers a connection that shows `pass` (if any) and then asks for a room of `seats`.
fn open_with(pass: Option<&str>, seats: usize) -> Vec<serde_json::Value> {
    let mut rooms = pass_relay();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    if let Some(pass) = pass {
        rooms.handle(1, &json!({"type":"pass","pass":pass}));
    }
    rooms.handle(1, &create_of(seats));
    drain_json(&mut rx)
}

fn opened(heard: &[serde_json::Value]) -> bool {
    heard.iter().any(|message| message["type"] == "room_update")
}

fn valid_pass(seed: u8, seats: u64) -> String {
    crate::pass::testing::pass(seed, crate::pass::now() + 3600, seats)
}

#[test]
fn without_a_pass_a_room_has_the_open_seats_and_the_list_says_so() {
    assert!(opened(&open_with(None, 6)));
    let heard = open_with(None, 7);
    assert!(!opened(&heard));
    assert_eq!(
        take_type(&heard, "error")["message"],
        "You can open rooms of up to 6 seats here"
    );
    let mut rooms = pass_relay();
    let lobby = take_type(&drain_json(&mut connect(&mut rooms, 1)), "lobby_update");
    assert_eq!(lobby["maxSeats"], 6);
    assert_eq!(lobby["passes"], true);
}

#[test]
fn a_valid_pass_opens_as_many_as_it_says_up_to_the_relays_limit() {
    for seed in [1, 2] {
        let heard = open_with(Some(&valid_pass(seed, 10)), 10);
        assert_eq!(take_type(&heard, "pass")["maxSeats"], 10);
        assert!(opened(&heard));
    }
    let heard = open_with(Some(&valid_pass(1, 99)), 10);
    assert_eq!(take_type(&heard, "pass")["maxSeats"], 10);
    assert!(opened(&heard));
    let heard = open_with(Some(&valid_pass(1, 2)), 6);
    assert_eq!(take_type(&heard, "pass")["maxSeats"], 6);
    assert!(opened(&heard));
}

#[test]
fn a_refused_pass_leaves_the_open_seats() {
    let past = crate::pass::testing::pass(1, crate::pass::now() - 3600, 10);
    for (pass, reason) in [
        (valid_pass(3, 10), "invalid"),
        ("no pass".into(), "invalid"),
        ("x".repeat(2000), "invalid"),
        (past, "expired"),
    ] {
        let heard = open_with(Some(&pass), 7);
        assert_eq!(take_type(&heard, "pass_refused")["reason"], reason);
        assert!(!opened(&heard));
    }
}

#[test]
fn a_pass_that_runs_out_leaves_its_room_and_opens_no_other() {
    let mut rooms = pass_relay();
    let mut rx = connect(&mut rooms, 1);
    rooms.handle(1, &json!({"type":"pass","pass":valid_pass(1, 10)}));
    rooms.handle(1, &create_of(10));
    assert!(opened(&drain_json(&mut rx)));
    // What the pass said, with its date gone by.
    rooms.net.set_pass(
        1,
        Some(crate::pass::Pass {
            expires: crate::pass::now() - 3600,
            max_seats: 10,
        }),
    );
    let mut guest = connect(&mut rooms, 2);
    let room = drain_json(&mut guest);
    let id = take_type(&room, "lobby_update")["rooms"][0]["id"].clone();
    rooms.handle(2, &json!({"type":"join_room","roomId":id,"name":"Guest"}));
    assert!(opened(&drain_json(&mut guest)), "joining needs no pass");
    let mut stands = connect(&mut rooms, 3);
    drain_json(&mut stands);
    rooms.handle(
        3,
        &json!({"type":"join_room","roomId":id,"name":"Fan","spectate":true}),
    );
    assert!(opened(&drain_json(&mut stands)), "watching needs no pass");
    drain_json(&mut rx);
    rooms.handle(1, &json!({"type":"leave_room"}));
    drain_json(&mut rx);
    rooms.handle(1, &create_of(7));
    assert!(!opened(&drain_json(&mut rx)));
}

#[test]
fn a_new_connection_starts_without_the_pass_and_only_a_few_are_read_a_minute() {
    let mut rooms = pass_relay();
    let mut rx = connect(&mut rooms, 1);
    drain_json(&mut rx);
    for _ in 0..8 {
        rooms.handle(1, &json!({"type":"pass","pass":valid_pass(1, 10)}));
    }
    assert_eq!(drain_json(&mut rx).len(), 5);
    rooms.disconnect(1);
    let mut again = connect(&mut rooms, 1);
    drain_json(&mut again);
    rooms.handle(1, &create_of(7));
    assert!(!opened(&drain_json(&mut again)));
}

#[test]
fn a_relay_without_keys_takes_no_passes_and_says_nothing_of_them() {
    let mut rooms = RoomManager::new().with_seat_limit(10);
    let mut rx = connect(&mut rooms, 1);
    let lobby = take_type(&drain_json(&mut rx), "lobby_update");
    assert_eq!(lobby["maxSeats"], 10);
    assert!(lobby.get("passes").is_none());
    rooms.handle(1, &json!({"type":"pass","pass":valid_pass(1, 10)}));
    assert!(drain_json(&mut rx).is_empty());
}
