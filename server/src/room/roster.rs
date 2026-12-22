//! Who sits in a room: adding and removing seats, and telling the room about it.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use rand::Rng;
use serde_json::json;

use crate::protocol::rules_to_value;
use crate::wire::{Avatar, CpuLevel, RoomColor, RoomMode};

use super::model::*;
use super::RoomManager;

impl RoomManager {
    pub(super) fn add_player(&mut self, room_id: &str, conn: u64, name: String, avatar: Avatar) {
        let team = match self.rooms.get(room_id) {
            Some(room) if room.mode == RoomMode::Team => smallest_team(room),
            _ => 0,
        };
        let badge = self.net.badge(conn);
        let room = self.rooms.get_mut(room_id).unwrap();
        let id = room.next_player_id;
        room.next_player_id += 1;
        room.players.push(Player {
            id,
            name,
            avatar,
            badge,
            ready: false,
            team,
            conn: Some(conn),
            cpu: None,
            token: URL_SAFE_NO_PAD.encode(rand::thread_rng().gen::<[u8; 16]>()),
            lost_at: None,
            seat_grace: None,
            left: false,
            left_after_round: 0,
            came_from: None,
        });
        self.memberships.insert(
            conn,
            Membership {
                room_id: room_id.to_string(),
                player_id: id,
            },
        );
    }

    pub(super) fn remove_player(&mut self, room_id: &str, player_id: usize) {
        let room = self.rooms.get_mut(room_id).unwrap();
        if let Some(pos) = room.players.iter().position(|p| p.id == player_id) {
            room.players.remove(pos);
        }
        self.renumber(room_id);
    }

    fn renumber(&mut self, room_id: &str) {
        let room = self.rooms.get_mut(room_id).unwrap();
        // Room IDs must stay contiguous because they become game player indexes.
        // Everybody stays in the team they picked.
        for (id, remaining) in room.players.iter_mut().enumerate() {
            remaining.id = id;
            // A CPU seat has no connection to remember.
            let Some(conn) = remaining.conn else {
                continue;
            };
            self.memberships.insert(
                conn,
                Membership {
                    room_id: room_id.to_string(),
                    player_id: id,
                },
            );
        }
        room.next_player_id = room.players.len();
    }

    pub(super) fn reset_to_waiting(&mut self, room_id: &str) {
        let Some(room) = self.rooms.get_mut(room_id) else {
            return;
        };
        // The seats of those who left the game were kept for its player indexes only, and those held
        // for a dropped guest for a game to come back to: without one, they would only keep the
        // room from starting the next. Whoever comes back finds the room open to join again.
        let gone = |p: &Player| p.left || (p.lost_at.is_some() && p.id != 0);
        if room.players.iter().any(gone) {
            room.players.retain(|p| !gone(p));
            self.renumber(room_id);
        }
        let room = self.rooms.get_mut(room_id).unwrap();
        room.status = RoomStatus::Waiting;
        room.secret = false;
        for player in room.players.iter_mut() {
            player.ready = false;
        }
    }

    pub(super) fn broadcast_room_update(&mut self, room_id: &str, notice: Option<&str>) {
        let Some(room) = self.rooms.get(room_id) else {
            return;
        };
        let table = self.table_cuts(room);
        let mut room_info = json!({
            "id": room.id,
            "name": room.name,
            "mode": room.mode.as_str(),
            "gameMode": room.game_mode.as_str(),
            "rules": rules_to_value(&room.rules),
            "number": room.created_order + 1,
            "visibility": room.look.visibility.as_str(),
            "symbol": room.look.symbol.as_str(),
            "color": room.look.color.as_str(),
            "maxPlayers": room.max_players,
            "status": room.status.as_str(),
            "locked": room.password.is_some(),
            "tournament": room.tournament.is_some(),
            "teamNames": room.tournament.as_ref().map(|m| &m.team_names),
            "teamColors": room.tournament.as_ref().map(|m| m.team_colors.map(RoomColor::as_str)),
            "players": room
                .players
                .iter()
                .map(|p| p.with_badge(json!({ "id": p.id, "name": p.name, "avatar": p.avatar.as_str(), "ready": p.confirmed(), "team": p.team, "cpu": p.cpu.map(CpuLevel::as_str), "connected": p.lost_at.is_none(), "left": p.left })))
                .collect::<Vec<_>>(),
            "spectators": room
                .spectators
                .iter()
                .map(|s| json!({ "id": s.id, "name": s.name }))
                .collect::<Vec<_>>(),
        });
        if let Some(table) = table {
            room_info["table"] = table;
        }
        let in_the_stands: Vec<(u64, usize)> =
            room.spectators.iter().map(|s| (s.conn, s.id)).collect();
        let recipients: Vec<(u64, usize, String)> = room
            .players
            .iter()
            .filter_map(|p| p.conn.map(|conn| (conn, p.id, p.token.clone())))
            .collect();
        for (conn, player_id, token) in recipients {
            let mut message = json!({
                "type": "room_update",
                "room": room_info,
                "you": { "playerId": player_id, "host": player_id == 0, "token": token },
            });
            if let Some(notice) = notice {
                message["notice"] = json!(notice);
            }
            self.send_value(conn, &message);
        }
        for (conn, spectator_id) in in_the_stands {
            let mut message = json!({
                "type": "room_update",
                "room": room_info,
                "you": { "playerId": -1, "host": false, "spectator": true, "spectatorId": spectator_id },
            });
            if let Some(notice) = notice {
                message["notice"] = json!(notice);
            }
            self.send_value(conn, &message);
        }
    }
}
