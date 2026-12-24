import type { Avatar } from '../../data/avatars';
import { loadLobbyPrefs, onLobbyPrefsSaved, onlineName } from '../../data/lobbyPrefs';
import { seatColor, teamColor } from '../../data/palette';
import type { RoomColor, RoomSymbol, RoomVisibility } from '../../data/roomLook';
import type { RoomRules } from '../../data/roomRules';
import { DEFAULT_SERVER, type MultiplayerSession } from '../../net/multiplayer';
import type { NetworkCpuLevel, RoomMode } from '../../net/net';
import { GALLERY, SEAT_CEILING } from '../../sim/config';
import { isAnyGameMode, type AnyGameMode } from '../../sim/modes';
import { roomCan, startHints, type OnlineCan } from './room-actions';
import { tableNotes } from './table-note';

export type { OnlineCan };

/**
 * The online state as an extension reads it: plain data, copied from what the session holds at the moment of the call. Nothing in it is the
 * session's own object, and nothing that is secret (a password, a token, the secret of a seat) is in it. `keep-room.ts` and `api.ts` export it.
 */

/** One seat of the room the player is in. */
export interface OnlineSeat {
  /** The seat's number, from 0: the number the room names it by. */
  id: number;
  name: string;
  avatar: Avatar;
  /** The badge the seat's player claims (`extension:name`, possibly one this client does not have); null for none. */
  badge: string | null;
  /** The colour the lobby draws the seat in: its team's in a team game, its own otherwise. */
  color: string;
  team: 0 | 1;
  ready: boolean;
  /** The level of a CPU seat; null for a person. */
  cpu: NetworkCpuLevel | null;
  /** The seat of the room's host. */
  host: boolean;
  /** The player's own seat. */
  you: boolean;
}

/** The room the player is in, as an extension reads it. */
export interface OnlineRoom {
  id: string;
  name: string;
  gameMode: AnyGameMode;
  /** The player is the host: only a host can change the room's game. */
  host: boolean;
  /** Seats taken (people and CPUs). */
  players: number;
  maxPlayers: number;
  /** The room is waiting in its lobby; false while a game is on. */
  waiting: boolean;
  /** A tournament's match room, which has its own way back. */
  tournament: boolean;
  symbol: RoomSymbol;
  color: RoomColor;
  /** The code that joins the room (it is the room's id): a private room is found by it alone. */
  code: string;
  /** The room's number, as the room list shows it. */
  number: number;
  visibility: RoomVisibility;
  /** The room asks for a password. The password itself is never in here. */
  locked: boolean;
  /** Free for all, or two teams. */
  mode: RoomMode;
  /** The host's rules for the game, a copy. */
  rules: RoomRules;
  /** Everybody in the room, in seat order: the people and the CPUs. */
  seats: OnlineSeat[];
  /** The people in the stands. */
  spectators: { id: number; name: string }[];
  /** Who the player is here: `host` is as above, `spectator` says the player is in the stands, without a seat. */
  you: { host: boolean; spectator: boolean };
  /** What of the host's choice the people here cannot play, in the lines the briefing shows (in the language in force); empty when nothing falls away. */
  table: string[];
  /** What the player may do here now, as the room view greys its controls: an action that is not allowed does nothing and says `false`. */
  can: OnlineCan;
  /** Why the host cannot start yet, as the lines beside the start button (in the language in force); empty when nothing is in the way. */
  startHint: string[];
}

/** One room of the list of open rooms. */
export interface OnlineRoomListing {
  id: string;
  /** The room's number: rooms are told apart by it. */
  number: number;
  name: string;
  /** The name of the room's host. */
  host: string;
  symbol: RoomSymbol;
  color: RoomColor;
  gameMode: AnyGameMode;
  /** Free for all, or two teams. */
  mode: RoomMode;
  /** The strength of the room's chaos; above 0 it is a Mayhem room, played in `gameMode`. */
  mayhem: number;
  /** Seats taken, CPUs included. */
  players: number;
  /** How many of those seats are CPUs: a person can take one of them when the room is full. */
  cpus: number;
  maxPlayers: number;
  /** The room asks for a password. */
  locked: boolean;
  status: 'waiting' | 'playing';
  /** The number of people in the stands. */
  spectators: number;
  /** The room the player is in: it is in the list, and not offered. */
  yours: boolean;
  /** A seat can be taken here: the room waits, has a free seat (or one a CPU gives up), is not laid out for more ships than this build holds, and plays a mode this build has. */
  joinable: boolean;
  /** Somebody can watch from the stands: there is room in them, and the room is one this build can show. */
  watchable: boolean;
}

/** Where the list of open rooms stands: `idle` while there is no connection (or the player is in a room and no page there asked for the list), `loading`, `loaded`, or `failed` (the relay said something instead of a list). */
export type OnlineRoomsStatus = 'idle' | 'loading' | 'loaded' | 'failed';

/** The connection to the relay: `off` before one is made and after it is ended on purpose, `failed` after an attempt that did not work. */
export interface OnlineConnection {
  state: 'off' | 'connecting' | 'connected' | 'failed';
  /** The player's online name; empty while there is none. */
  name: string;
  /** The relay's address as the lobby's bar shows it (without `ws://`); empty while not connected, and for a build that was given its relay. */
  relay: string;
}

let session: MultiplayerSession | null = null;
let unwatchSession: (() => void) | null = null;
let unwatchPrefs: (() => void) | null = null;
const roomListeners = new Set<() => void>();
const roomsListeners = new Set<() => void>();
const connectionListeners = new Set<() => void>();
let shownRoom = '';
let shownRooms = '';
let shownConnection = '';
/** Pages that show the list wherever the player is, a waiting room too (`watchOnlineRooms`). */
let watchers = 0;
/** Pages that show it outside a room only: they have nothing to show in one, so a room is not where they ask for it. */
let outsideWatchers = 0;
/** The list was asked for since the player last had a loaded one or sat in a room: it is asked for once, not on every answer. */
let listAsked = false;

// ————————————————————————————— Reading —————————————————————————————

/** The room the player is in, or null. */
export function describeRoom(from: MultiplayerSession | null = session): OnlineRoom | null {
  const room = from?.room;
  if (!from || !room) return null;
  const teamGame = room.mode === 'team';
  const spectator = !!from.you.spectator;
  return {
    id: room.id,
    name: room.name,
    gameMode: room.gameMode,
    host: from.you.host && !spectator,
    players: room.players.length,
    maxPlayers: room.maxPlayers,
    waiting: room.status === 'waiting',
    tournament: !!room.tournament,
    symbol: room.symbol,
    color: room.color,
    code: room.id,
    number: room.number,
    visibility: room.visibility,
    locked: room.locked,
    mode: room.mode,
    rules: structuredClone(room.rules),
    seats: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      avatar: player.avatar,
      badge: player.badge ?? null,
      color: teamGame ? teamColor(player.team) : seatColor(player.id),
      team: player.team,
      ready: player.ready,
      cpu: player.cpu,
      host: player.id === 0,
      you: !spectator && player.id === from.you.playerId,
    })),
    spectators: (room.spectators ?? []).map((person) => ({ id: person.id, name: person.name })),
    you: { host: from.you.host && !spectator, spectator },
    table: room.status === 'waiting' ? tableNotes(room.table) : [],
    can: roomCan(from),
    startHint: room.status === 'waiting' ? startHints(from) : [],
  };
}

/** The list of open rooms, in the order the lobby shows them. */
export function describeRooms(from: MultiplayerSession | null = session): OnlineRoomListing[] {
  if (!from) return [];
  return (from.rooms ?? []).map((room) => {
    const known = isAnyGameMode(room.gameMode);
    const fits = room.maxPlayers <= SEAT_CEILING;
    const waiting = room.status === 'waiting';
    const yours = from.room?.id === room.id;
    return {
      id: room.id,
      number: room.number,
      name: room.name,
      host: room.host,
      symbol: room.symbol,
      color: room.color,
      gameMode: room.gameMode,
      mode: room.mode,
      mayhem: room.mayhem,
      players: room.players,
      cpus: room.cpus,
      maxPlayers: room.maxPlayers,
      locked: room.locked,
      status: room.status,
      spectators: room.spectators,
      // A room whose seats are CPUs still has room for a person: the newest CPU gives its seat up.
      yours,
      joinable: !yours && waiting && known && fits && (room.players < room.maxPlayers || room.cpus > 0),
      watchable: !yours && known && fits && room.spectators < GALLERY.MAX_SPECTATORS,
    };
  });
}

export function describeRoomsStatus(from: MultiplayerSession | null = session): OnlineRoomsStatus {
  if (!from || !from.connected) return 'idle';
  // In a room the list is only there when a page asked for it; the room's own notices are not the list's.
  if (from.room) return from.watchingRooms ? (from.roomListLoaded ? 'loaded' : 'loading') : 'idle';
  if (from.roomListLoaded) return 'loaded';
  return from.notice ? 'failed' : 'loading';
}

/** Whether this build was given its relay: the lobby then shows no address. */
const configuredRelay = (): boolean => Boolean(import.meta.env?.VITE_MULTIPLAYER_SERVER);

export function describeConnection(from: MultiplayerSession | null = session): OnlineConnection {
  const prefs = loadLobbyPrefs(DEFAULT_SERVER);
  const name = onlineName(prefs);
  if (!from) return { state: 'off', name, relay: '' };
  const state: OnlineConnection['state'] = from.connected ? 'connected' : from.connecting || from.reconnecting ? 'connecting' : from.connectFailed ? 'failed' : 'off';
  const relay = from.connected && !configuredRelay() ? (from.client.address || prefs.server).replace(/^wss?:\/\//, '') : '';
  return { state, name, relay };
}

// ————————————————————————————— Listening —————————————————————————————

/** Calls the listeners of a channel whose picture is now another; a channel nobody listens to is not even worked out. */
function announce(): void {
  if (roomListeners.size) {
    const now = JSON.stringify(describeRoom());
    if (now !== shownRoom) {
      shownRoom = now;
      tell(roomListeners, 'onOnlineRoomChange');
    }
  }
  if (watchers + outsideWatchers > 0) askForList();
  if (roomsListeners.size) {
    const now = JSON.stringify([describeRooms(), describeRoomsStatus()]);
    if (now !== shownRooms) {
      shownRooms = now;
      tell(roomsListeners, 'onOnlineRoomsChange');
    }
  }
  announceConnection();
}

function announceConnection(): void {
  if (!connectionListeners.size) return;
  const now = JSON.stringify(describeConnection());
  if (now === shownConnection) return;
  shownConnection = now;
  tell(connectionListeners, 'onOnlineConnectionChange');
}

function tell(listeners: Set<() => void>, name: string): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error(`A listener of ${name} threw`, error);
    }
  }
}

function listen(listeners: Set<() => void>, listener: () => void, seed: () => void): () => void {
  if (!listeners.size) seed();
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Calls `listener` when what `onlineRoom()` says changes: a room is entered or left, somebody joins, leaves or gets ready, the rules or the game change. Returns the way to stop. */
export const onOnlineRoomChange = (listener: () => void): (() => void) => listen(roomListeners, listener, () => { shownRoom = JSON.stringify(describeRoom()); });

/** Calls `listener` when the list of open rooms or its status changes. Returns the way to stop. */
export const onOnlineRoomsChange = (listener: () => void): (() => void) => listen(roomsListeners, listener, () => { shownRooms = JSON.stringify([describeRooms(), describeRoomsStatus()]); });

/** Calls `listener` when the connection's state, the player's name or the relay shown changes. Returns the way to stop. */
export const onOnlineConnectionChange = (listener: () => void): (() => void) => listen(connectionListeners, listener, () => { shownConnection = JSON.stringify(describeConnection()); });

/**
 * Asks for the list of open rooms while a page shows it, and keeps it current until every watcher has stopped: outside a room the relay sends
 * every change anyway, and in a waiting room (not a game, not a tournament's match) it is asked for there, and the relay sends the changes there
 * too. Without a watcher the relay is not asked for anything by this module: `onlineRooms()` is then the last list the session heard, or an
 * empty one. Call the returned function once, when the page closes; a second call does nothing.
 */
export function watchOnlineRooms(): () => void {
  return watch(false);
}

/** As `watchOnlineRooms`, for a page that has nothing to show while the player is in a room: nothing is asked for there. */
export function watchOnlineRoomsOutsideRoom(): () => void {
  return watch(true);
}

function watch(outsideOnly: boolean): () => void {
  let stopped = false;
  const before = watchers + outsideWatchers;
  if (outsideOnly) outsideWatchers++;
  else watchers++;
  if (before === 0) listAsked = false;
  askForList();
  return () => {
    if (stopped) return;
    stopped = true;
    if (outsideOnly) outsideWatchers--;
    else watchers--;
    // The last page to show the list in a room is gone: the relay has no more use for sending it there.
    if (!outsideOnly && watchers === 0) session?.stopRooms();
  };
}

/** The list is not here and nobody asked yet: asks the relay for it, as the lobby's retry button does. In a waiting room it asks once there, and the relay keeps it current. */
function askForList(): void {
  if (!session || !session.connected) {
    listAsked = false;
    return;
  }
  if (session.room) {
    // Not in a game, not in a tournament's match: there the list is not asked for, and a room that waits again asks anew.
    listAsked = false;
    if (watchers > 0 && session.inWaitingRoom && !session.watchingRooms) session.requestRooms();
    return;
  }
  if (session.roomListLoaded) {
    listAsked = false;
    return;
  }
  if (listAsked && !session.notice) return;
  listAsked = true;
  session.requestRooms();
}

// ————————————————————————————— The session —————————————————————————————

/** The game's own session is the one the extensions read; `main.ts` says which it is when it makes it. */
export function bindOnlineState(next: MultiplayerSession | null): void {
  unwatchSession?.();
  unwatchPrefs?.();
  session = next;
  listAsked = false;
  shownRoom = JSON.stringify(describeRoom());
  shownRooms = JSON.stringify([describeRooms(), describeRoomsStatus()]);
  shownConnection = JSON.stringify(describeConnection());
  unwatchSession = next ? next.subscribe(announce) : null;
  unwatchPrefs = next ? onLobbyPrefsSaved(announceConnection) : null;
}

/** The session the views read, for the calls of this folder that act on the room. */
export const onlineSession = (): MultiplayerSession | null => session;

let factory: (() => MultiplayerSession) | null = null;

/** How the game makes its session on first use (`main.ts` says): an intent that joins or opens a room needs one before the player has used online play. */
export function setOnlineSessionFactory(make: (() => MultiplayerSession) | null): void {
  factory = make;
}

/** The session, made when there is none yet and the game said how; null when neither. */
export const ensureOnlineSession = (): MultiplayerSession | null => session ?? factory?.() ?? null;

/** Forgets the session, the listeners and the watchers (for tests). */
export function resetOnlineState(): void {
  unwatchSession?.();
  unwatchPrefs?.();
  unwatchSession = unwatchPrefs = null;
  session = null;
  shownRoom = shownRooms = shownConnection = '';
  watchers = outsideWatchers = 0;
  listAsked = false;
  factory = null;
  roomListeners.clear();
  roomsListeners.clear();
  connectionListeners.clear();
}

/** The list of open rooms, as the lobby lists them, or an empty one. Every call returns a new copy. */
export const onlineRooms = (): readonly OnlineRoomListing[] => describeRooms();

/** Where the list stands. */
export const onlineRoomsStatus = (): OnlineRoomsStatus => describeRoomsStatus();

/** The connection to the relay and who the player is on it. */
export const onlineConnection = (): OnlineConnection => describeConnection();
