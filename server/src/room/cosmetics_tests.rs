//! The cosmetics of extensions (avatars, emblems, a room's symbol and colour) through the wire: only the operator's names, only from a
//! client that said it has them, and nobody is turned away for what somebody else picked.

use std::net::{IpAddr, Ipv4Addr};

use serde_json::{json, Value};
use tokio::sync::mpsc;

use super::*;
use crate::command::{RoomCommand, TournamentCommand};
use crate::cosmetics::{allow_test_cosmetics, Kind};

type Rx = mpsc::Receiver<crate::codec::WireMessage>;

fn connect(manager: &mut RoomManager, id: u64, has: [&[&str]; 4]) -> Rx {
    let (tx, rx) = mpsc::channel(128);
    let (slow, _) = tokio::sync::watch::channel(false);
    manager.connect(id, IpAddr::V4(Ipv4Addr::LOCALHOST), tx, slow);
    // The four kinds a test names, and the badges every client of these tests claims.
    let mut lists: [Vec<String>; crate::cosmetics::COUNT] = Default::default();
    for (list, names) in lists.iter_mut().zip(has) {
        *list = names.iter().map(|n| n.to_string()).collect();
    }
    lists[Kind::Badge as usize] = vec!["mine:gold".into()];
    manager.set_cosmetics(id, &lists);
    rx
}

const NOTHING: [&[&str]; 4] = [&[], &[], &[], &[]];

fn drain(rx: &mut Rx) -> Vec<Value> {
    let mut messages = Vec::new();
    while let Ok(crate::codec::WireMessage::Binary(bytes, _permit)) = rx.try_recv() {
        if crate::codec::state_header(&bytes).is_none() {
            messages.push(rmp_serde::from_slice(&bytes).unwrap());
        }
    }
    messages
}

fn last(messages: &[Value], ty: &str) -> Option<Value> {
    messages.iter().rev().find(|m| m["type"] == ty).cloned()
}

fn create(name: &str) -> Value {
    json!({ "type": "create_room", "name": name, "mode": "ffa", "gameMode": "classic", "maxPlayers": 4 })
}

#[test]
fn only_the_names_the_operator_listed_parse() {
    allow_test_cosmetics();
    use crate::protocol::{parse_avatar, parse_emblem};
    use crate::wire::{Avatar, Emblem, RoomColor, RoomSymbol, Wire};
    assert_eq!(
        parse_avatar(Some(&json!("mine:fox"))),
        Some(Avatar::Extra("mine:fox"))
    );
    assert_eq!(parse_avatar(Some(&json!("made:up"))), None);
    assert_eq!(parse_avatar(Some(&json!("rocket"))), Some(Avatar::Rocket));
    // Each kind has its own list: a listed avatar is not a listed emblem.
    assert_eq!(parse_emblem(Some(&json!("mine:fox"))), None);
    assert_eq!(
        parse_emblem(Some(&json!("mine:eagle"))),
        Some(Emblem::Extra("mine:eagle"))
    );
    assert_eq!(
        RoomSymbol::parse("mine:nebula"),
        Some(RoomSymbol::Extra("mine:nebula"))
    );
    assert_eq!(
        RoomColor::parse("mine:sunset"),
        Some(RoomColor::Extra("mine:sunset"))
    );
    assert_eq!(RoomColor::parse("#123456"), None);
    // They go out as they came in.
    assert_eq!(Avatar::Extra("mine:fox").as_str(), "mine:fox");
    // The game's own lists, which the contract records, are unchanged.
    assert!(!Avatar::NAMES.iter().any(|name| name.contains(':')));
}

#[test]
fn a_client_uses_only_what_it_said_it_has() {
    allow_test_cosmetics();
    let mut rooms = RoomManager::new();
    let mut plain = connect(&mut rooms, 1, NOTHING);
    drain(&mut plain);
    let mut message = create("Host");
    message["avatar"] = json!("mine:fox");
    rooms.handle(1, &message);
    let said = drain(&mut plain);
    assert_eq!(
        last(&said, "error").unwrap()["message"],
        "That symbol is not one your game has"
    );
    assert!(last(&said, "room_update").is_none(), "no room was made");

    // A name it claimed that the operator never listed is dropped, so it is no better off.
    let mut liar = connect(&mut rooms, 2, [&["made:up"], &[], &[], &[]]);
    drain(&mut liar);
    rooms.handle(2, &message);
    assert!(last(&drain(&mut liar), "room_update").is_none());

    // One that has it makes the room, in the symbol and colour of its own.
    let mut owner = connect(
        &mut rooms,
        3,
        [&["mine:fox"], &[], &["mine:nebula"], &["mine:sunset"]],
    );
    drain(&mut owner);
    message["symbol"] = json!("mine:nebula");
    message["color"] = json!("mine:sunset");
    rooms.handle(3, &message);
    let room = last(&drain(&mut owner), "room_update").unwrap()["room"].clone();
    assert_eq!(room["players"][0]["avatar"], "mine:fox");
    assert_eq!(room["symbol"], "mine:nebula");
    assert_eq!(room["color"], "mine:sunset");
    // It cannot use one kind on the strength of another: a listed colour is not a listed room symbol it did not claim.
    rooms.handle(
        3,
        &json!({"type":"set_room","look":{"symbol":"mine:nebula","color":"#c6e86a"}}),
    );
    assert!(last(&drain(&mut owner), "room_update").is_some());
    let mut other = connect(&mut rooms, 4, [&[], &[], &[], &["mine:sunset"]]);
    drain(&mut other);
    let mut with_symbol = create("Other");
    with_symbol["symbol"] = json!("mine:nebula");
    rooms.handle(4, &with_symbol);
    assert_eq!(
        last(&drain(&mut other), "error").unwrap()["message"],
        "That room symbol is not one your game has"
    );
}

#[test]
fn a_client_without_the_extension_is_never_refused_for_what_somebody_else_picked() {
    allow_test_cosmetics();
    let mut rooms = RoomManager::new();
    let mut owner = connect(
        &mut rooms,
        1,
        [&["mine:fox"], &[], &["mine:nebula"], &["mine:sunset"]],
    );
    drain(&mut owner);
    let mut message = create("Host");
    message["avatar"] = json!("mine:fox");
    message["symbol"] = json!("mine:nebula");
    message["color"] = json!("mine:sunset");
    rooms.handle(1, &message);
    let room_id = last(&drain(&mut owner), "room_update").unwrap()["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // The lobby lists the room as it is, for a client that cannot draw it: it draws its own placeholder.
    let mut plain = connect(&mut rooms, 2, NOTHING);
    drain(&mut plain);
    rooms.handle(2, &json!({"type":"lobby"}));
    let listed = last(&drain(&mut plain), "lobby_update").unwrap();
    assert_eq!(listed["rooms"][0]["symbol"], "mine:nebula");
    assert_eq!(listed["rooms"][0]["color"], "mine:sunset");

    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Plain"}),
    );
    let said = drain(&mut plain);
    assert!(last(&said, "error").is_none(), "{said:?}");
    let room = last(&said, "room_update").unwrap()["room"].clone();
    assert_eq!(room["players"][0]["avatar"], "mine:fox");
    assert_eq!(room["players"][1]["avatar"], "rocket");

    // The game starts with everybody's symbol as they chose it.
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = last(&drain(&mut plain), "game_start").unwrap();
    assert_eq!(start["players"][0]["avatar"], "mine:fox");
}

#[test]
fn a_symbol_is_changed_only_to_one_the_client_has() {
    allow_test_cosmetics();
    let mut rooms = RoomManager::new();
    let mut host = connect(&mut rooms, 1, NOTHING);
    drain(&mut host);
    rooms.handle(1, &create("Host"));
    let room_id = last(&drain(&mut host), "room_update").unwrap()["room"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut guest = connect(&mut rooms, 2, [&["pro:wolf"], &[], &[], &[]]);
    drain(&mut guest);
    rooms.handle(
        2,
        &json!({"type":"join_room","roomId":room_id,"name":"Guest"}),
    );
    drain(&mut guest);
    rooms.handle(2, &json!({"type":"set_avatar","avatar":"mine:fox"}));
    assert_eq!(
        last(&drain(&mut guest), "error").unwrap()["message"],
        "That symbol is not one your game has"
    );
    rooms.handle(2, &json!({"type":"set_avatar","avatar":"pro:wolf"}));
    assert_eq!(
        last(&drain(&mut host), "room_update").unwrap()["room"]["players"][1]["avatar"],
        "pro:wolf"
    );
    // And back to one of the game's own, which needs no claim.
    rooms.handle(2, &json!({"type":"set_avatar","avatar":"gem"}));
    assert_eq!(
        last(&drain(&mut host), "room_update").unwrap()["room"]["players"][1]["avatar"],
        "gem"
    );
}

#[test]
fn a_tournament_asks_for_the_same_claims() {
    allow_test_cosmetics();
    let uses = |message: Value| match RoomCommand::parse(&message) {
        RoomCommand::Tournament(command) => RoomCommand::Tournament(command).extension_cosmetics(),
        other => other.extension_cosmetics(),
    };
    assert_eq!(
        uses(
            json!({"type":"tournament_team_look","team":0,"emblem":"mine:eagle","color":"mine:sunset"})
        ),
        vec![
            (Kind::Emblem, "mine:eagle"),
            (Kind::RoomColor, "mine:sunset")
        ]
    );
    assert_eq!(
        uses(json!({"type":"tournament_join","code":"ABC","name":"N","avatar":"pro:wolf"})),
        vec![(Kind::Avatar, "pro:wolf")]
    );
    assert_eq!(
        uses(json!({"type":"tournament_enter","avatar":"mine:fox"})),
        vec![(Kind::Avatar, "mine:fox")]
    );
    assert!(uses(
        json!({"type":"tournament_team_look","team":0,"emblem":"crown","color":"#ff8660"})
    )
    .is_empty());
    assert!(matches!(
        RoomCommand::parse(&json!({"type":"tournament_enter","avatar":"made:up"})),
        RoomCommand::Tournament(TournamentCommand::Enter(Err(_)))
    ));
}

#[test]
fn a_badge_is_kept_by_the_connection_and_shown_on_the_seats_it_takes() {
    allow_test_cosmetics();
    let mut rooms = RoomManager::new();
    let mut host = connect(&mut rooms, 1, NOTHING);
    let mut guest = connect(&mut rooms, 2, NOTHING);
    drain(&mut host);
    drain(&mut guest);
    // Said before there is a room.
    rooms.handle(1, &json!({"type":"set_badge","badge":"mine:gold"}));
    rooms.handle(1, &create("Host"));
    let room = last(&drain(&mut host), "room_update").unwrap()["room"].clone();
    assert_eq!(room["players"][0]["badge"], "mine:gold");

    // A seat without one is sent no such field.
    let id = room["id"].as_str().unwrap().to_owned();
    rooms.handle(2, &json!({"type":"join_room","roomId":id,"name":"Guest"}));
    let players = last(&drain(&mut guest), "room_update").unwrap()["room"]["players"].clone();
    assert_eq!(players[0]["badge"], "mine:gold");
    assert!(players[1].get("badge").is_none());

    // Changed in the room, everybody hears it.
    drain(&mut host);
    rooms.handle(2, &json!({"type":"set_badge","badge":"mine:gold"}));
    let players = last(&drain(&mut host), "room_update").unwrap()["room"]["players"].clone();
    assert_eq!(players[1]["badge"], "mine:gold");
    rooms.handle(2, &json!({"type":"set_badge","badge":null}));
    let players = last(&drain(&mut host), "room_update").unwrap()["room"]["players"].clone();
    assert!(players[1].get("badge").is_none());

    // The game is made with it.
    rooms.handle(2, &json!({"type":"ready","ready":true}));
    rooms.handle(1, &json!({"type":"start_game"}));
    let start = last(&drain(&mut guest), "game_start").unwrap();
    assert_eq!(start["players"][0]["badge"], "mine:gold");
    assert!(start["players"][1].get("badge").is_none());
}

#[test]
fn a_badge_the_operator_did_not_list_or_the_client_did_not_claim_is_refused() {
    allow_test_cosmetics();
    let mut rooms = RoomManager::new();
    // The tests' clients claim `mine:gold`; `pro:silver` is listed and not claimed.
    let mut host = connect(&mut rooms, 1, NOTHING);
    rooms.handle(1, &json!({"type":"set_badge","badge":"mine:gold"}));
    rooms.handle(1, &create("Host"));
    drain(&mut host);
    for refused in [json!("made:up"), json!("pro:silver"), json!(7)] {
        rooms.handle(1, &json!({"type":"set_badge","badge":"mine:gold"}));
        drain(&mut host);
        rooms.handle(1, &json!({"type":"set_badge","badge":refused}));
        let said = drain(&mut host);
        assert!(last(&said, "badge_refused").is_some(), "{refused}");
        assert!(last(&said, "error").is_none());
        let players = last(&said, "room_update").unwrap()["room"]["players"].clone();
        assert!(players[0].get("badge").is_none(), "{refused}");
    }
}
