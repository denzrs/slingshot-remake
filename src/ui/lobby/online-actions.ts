import { loadLobbyPrefs, onlineName, saveLobbyPrefs, type LobbyPrefs } from '../../data/lobbyPrefs';
import { onlineAllowed } from '../../data/online';
import { roomLookFrom, type RoomLook, type RoomVisibility } from '../../data/roomLook';
import { roomRulesFrom, type RoomRules } from '../../data/roomRules';
import { DEFAULT_SERVER, type MultiplayerSession } from '../../net/multiplayer';
import type { NetworkCpuLevel, RoomMode } from '../../net/net';
import { relayText, t } from '../../platform/i18n';
import { baseMode, isAnyGameMode, type AnyGameMode } from '../../sim/modes';
import { startingRules } from '../presets/preset-cards';
import type { App } from '../screens';
import { connectErrorText } from './connection';
import { acquireContext } from './context';
import { createRoomOptions } from './open-room';
import { leaveForAnother, roomNamed } from './leave-first';
import { onlineQuestions } from './online-questions';
import { ensureOnlineSession, onlineSession } from './online-state';
import { roomActions, type RoomActions } from './room-actions';

/**
 * The actions of the online lobby as calls an extension makes: join a room, open one, and what is done inside it. They take the path the lobby's
 * own buttons take (the room view's buttons call the same `roomActions`, the lobby's room form builds its request with the same
 * `createRoomOptions`), and add what a page of an extension does not have around it: the consent to go online, the connection, the player's name
 * and a room's password, asked in a card over whatever page is shown.
 */

/** Why a join or an open did not happen. */
export type OnlineFailure =
  /** The player turned the consent, the name question, the password question or the question whether to leave their room down. */
  | 'declined'
  /** No connection to the relay came up, or it was lost while waiting. */
  | 'offline'
  | 'password'
  | 'full'
  /** The room is gone, or no longer takes players. */
  | 'gone'
  /** The relay does not take the name. */
  | 'name'
  /** Anything else the relay said, or a request it cannot take (an unknown game mode, being in a room already). */
  | 'refused';

/** How a join or an open ended. `message` is the text the lobby shows for it, in the language in force. */
export type OnlineResult = { ok: true } | { ok: false; reason: OnlineFailure; message: string };

const fail = (reason: OnlineFailure, message: string): OnlineResult => ({ ok: false, reason, message });

export { setOnlineQuestions } from './online-questions';

/** How long a join or an open waits for the relay's answer. */
const ANSWER_MS = 15000;

type Answer = { kind: 'room' } | { kind: 'lost' } | { kind: 'notice'; notice: string; name: boolean; password: boolean; suggestion: string | null };

/** Waits until the relay has put the player in a room, or said why not, or the connection is gone. */
function answered(session: MultiplayerSession): Promise<Answer> {
  return new Promise((resolve) => {
    const look = (): Answer | null => {
      if (session.room) return { kind: 'room' };
      if (session.notice !== null) return { kind: 'notice', notice: session.notice, name: session.nameNotice !== null, password: session.passwordNotice !== null, suggestion: session.nameSuggestion };
      if (!session.connected && !session.connecting && !session.reconnecting) return { kind: 'lost' };
      return null;
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop = (): void => {};
    const settle = (answer: Answer): void => {
      clearTimeout(timer);
      stop();
      resolve(answer);
    };
    stop = session.subscribe(() => {
      const now = look();
      if (now) settle(now);
    });
    timer = setTimeout(() => settle({ kind: 'lost' }), ANSWER_MS);
  });
}

/**
 * What every intent that enters a room needs first: online allowed, a connection, and the player's name. A player in a waiting room is asked
 * whether to leave it (`other` names the room to join, null says a room is to be opened); in a game or a tournament's match nothing is asked.
 */
async function prepare(app: App, other: string | null): Promise<{ ok: true; session: MultiplayerSession; prefs: LobbyPrefs; name: string } | { ok: false; result: OnlineResult }> {
  if (!onlineAllowed() && !(await onlineQuestions().consent(app))) return { ok: false, result: fail('declined', t('online.off')) };
  const session = ensureOnlineSession();
  if (!session) return { ok: false, result: fail('offline', t('multiplayer.connectFailed')) };
  if (session.room) {
    const stays = session.room.name;
    const left = await leaveForAnother(app, session, other);
    if (left === 'declined') return { ok: false, result: fail('declined', t('multiplayer.leaveFor.declined', { room: stays })) };
    if (left === 'refused') return { ok: false, result: fail('refused', relayText('You are already in a room')) };
  }
  const prefs = loadLobbyPrefs(DEFAULT_SERVER);
  if (!session.connected) {
    const configured = Boolean(import.meta.env?.VITE_MULTIPLAYER_SERVER);
    const address = configured ? DEFAULT_SERVER : prefs.server;
    try {
      if (session.connecting) await waitConnected(session);
      else await session.connect(address);
    } catch (error) {
      prefs.autoConnect = false;
      saveLobbyPrefs(prefs);
      return { ok: false, result: fail('offline', configured ? t('multiplayer.connectFailed') : connectErrorText(error)) };
    }
    if (!configured) prefs.server = address;
    prefs.autoConnect = true;
    saveLobbyPrefs(prefs);
  }
  let name = onlineName(prefs);
  if (!name) {
    const first = await onlineQuestions().name({ kind: 'first' });
    if (first === null) return { ok: false, result: fail('declined', t('multiplayer.nameRequired')) };
    name = first;
    prefs.name = name;
    saveLobbyPrefs(prefs);
  }
  return { ok: true, session, prefs, name };
}

export interface ConnectOnlineOptions {
  /**
   * Does what the lobby does on opening: connects only when the player was connected last time (or the build was given a relay), without the
   * "connecting" message, and the connection block waits for it instead of showing its card for a moment. Left out, it connects whenever it is called.
   */
  quiet?: boolean;
}

/**
 * Connects to the configured or the remembered relay, as the lobby's own connect does, and resolves when the player is connected or with why not; it
 * never rejects. Turns online on first when it is off (the player is asked; a quiet call asks nobody and stays offline). Called while connected or
 * connecting, it does nothing more: it resolves with the outcome of the connection that is there. A quiet call for a player who was not connected
 * before does nothing and resolves with `declined` and no message. The connection blocks on the page show the progress and a failure, as in the lobby.
 */
export async function connectOnline(app: App, options: ConnectOnlineOptions = {}): Promise<OnlineResult> {
  const quiet = options.quiet === true;
  if (!onlineAllowed() && (quiet || !(await onlineQuestions().consent(app)))) return fail('declined', quiet ? '' : t('online.off'));
  const session = ensureOnlineSession();
  if (!session) return fail('offline', t('multiplayer.connectFailed'));
  if (session.connected) return { ok: true };
  if (session.connecting) {
    try {
      await waitConnected(session);
      return { ok: true };
    } catch (error) {
      return fail('offline', error instanceof Error ? error.message : t('multiplayer.connectFailed'));
    }
  }
  const configured = Boolean(import.meta.env?.VITE_MULTIPLAYER_SERVER);
  if (quiet && !configured && !loadLobbyPrefs(DEFAULT_SERVER).autoConnect) return fail('declined', '');
  // The blocks of a page share one context with its connection; connecting through it is what lets them wait for a quiet connect.
  const { context, release } = acquireContext(app, session);
  try {
    await context.connection.connect(quiet);
    return session.connected ? { ok: true } : fail('offline', context.connection.message ?? t('multiplayer.connectFailed'));
  } finally {
    release();
  }
}

/** A connection that another page started: waits for it, and throws when it fails. */
function waitConnected(session: MultiplayerSession): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = session.subscribe(() => {
      if (session.connecting) return;
      stop();
      if (session.connected) resolve();
      else reject(new Error(t('multiplayer.connectFailed')));
    });
  });
}

/** What the relay said, as a result. */
function refusal(answer: Extract<Answer, { kind: 'notice' }>): OnlineResult {
  const message = relayText(answer.notice);
  if (answer.password) return fail('password', message);
  if (answer.name) return fail('name', message);
  if (answer.notice === 'Room is full') return fail('full', message);
  if (answer.notice === 'Room not found' || answer.notice === 'Room not found or no longer accepting players') return fail('gone', message);
  return fail('refused', message);
}

/**
 * Sends `send` with the name, and goes on with what the relay says: a name that is taken is offered another (the player picks, or turns it
 * down), a password asks `again`. Ends when the player is in a room, or told no.
 */
async function enter(
  prepared: { session: MultiplayerSession; prefs: LobbyPrefs; name: string },
  send: (name: string) => void,
  again: (answer: Extract<Answer, { kind: 'notice' }>) => Promise<OnlineResult | null>,
): Promise<OnlineResult> {
  const { session, prefs } = prepared;
  let name = prepared.name;
  for (;;) {
    session.notice = null;
    // Listening starts before the message goes out: an answer that comes at once is not missed.
    const waiting = answered(session);
    send(name);
    const answer = await waiting;
    if (answer.kind === 'room') {
      // The relay took the name: from now on it is the default for next time.
      if (prefs.name !== name) {
        prefs.name = name;
        saveLobbyPrefs(prefs);
      }
      return { ok: true };
    }
    if (answer.kind === 'lost') return fail('offline', t('multiplayer.connectFailed'));
    if (answer.name && answer.suggestion) {
      const other = await onlineQuestions().name({ kind: 'taken', taken: name, suggested: answer.suggestion });
      if (other === null) return refusal(answer);
      name = other;
      prefs.name = name;
      saveLobbyPrefs(prefs);
      continue;
    }
    const outcome = await again(answer);
    if (outcome) return outcome;
  }
}

/** What joining a room says: which room, how, and what the player already gave. */
export interface JoinOnlineRoomOptions {
  /** The room's id, as the room list gives it (`OnlineRoomListing.id`). */
  room?: string;
  /** The room's code, as a player is told it: the same thing as `room`, which wins when both are given. */
  code?: string;
  /** The room's password. Left out, the player is asked when the room is locked. */
  password?: string;
  /** Watch from the stands instead of sitting down. A game under way is watched whatever this says. */
  spectate?: boolean;
}

/** What the question to leave a room calls the room to join: its name when the list knows it, else what the caller gave. */
const roomNamedFor = (target: string): string => {
  const session = onlineSession();
  return session ? roomNamed(session, target) : target;
};

/**
 * Joins a room, as the lobby's join buttons and its code page do. Turns online on first when it is off (the player is asked), connects when
 * there is no connection, asks for the player's name when there is none, and for the password of a locked room when none was given. Resolves
 * when the player is in the room, or with why not; it never rejects. The room itself is then `onlineRoom()`; `app.openLobby()` shows it.
 *
 * A player in a waiting room is asked, in the game's own dialog, whether to leave it for the other one: yes leaves it and goes on, no resolves with
 * `declined`. In a game or in a tournament's match room nothing is asked and the call resolves with `refused`.
 */
export async function joinOnlineRoom(app: App, options: JoinOnlineRoomOptions): Promise<OnlineResult> {
  const target = (options.room ?? options.code ?? '').trim();
  if (!target) return fail('gone', relayText('Room not found'));
  const prepared = await prepare(app, roomNamedFor(target));
  if (!prepared.ok) return prepared.result;
  const { session, prefs } = prepared;
  let password = options.password;
  /** The player has been asked for the password, and gave one that the relay turned down. */
  let asked = false;
  return enter(
    prepared,
    (name) => session.joinRoom(target, name, password ?? '', prefs.avatar, !!options.spectate),
    async (answer) => {
      if (!answer.password) return refusal(answer);
      // Only "wrong" can be tried again: the other refusals about passwords (too many tries) end it.
      if (answer.notice !== 'Wrong password') return refusal(answer);
      // A password the caller gave and the relay refused is the caller's to correct.
      if (password !== undefined && !asked) return fail('password', t('multiplayer.passwordWrong'));
      const given = await onlineQuestions().password({ wrong: asked });
      if (given === null) return fail('password', t(asked ? 'multiplayer.passwordWrong' : 'multiplayer.passwordNeeded'));
      password = given;
      asked = true;
      return null;
    },
  );
}

/** What opening a room says: whatever is left out is what the room form starts with (the player's remembered room settings). */
export interface CreateOnlineRoomOptions {
  gameMode?: AnyGameMode;
  /** The rules of the game; left out, the mode's first preset when `gameMode` is not the player's remembered one, else the remembered rules. */
  rules?: RoomRules;
  /** The room's name; left out it is named after the player. */
  name?: string;
  visibility?: RoomVisibility;
  password?: string;
  /** How many seats, from 2 up to what this build and the relay allow. */
  maxPlayers?: number;
  /** The room's symbol and colour (and, as `visibility`, whether it is listed). */
  look?: Partial<RoomLook>;
}

/**
 * Opens a room, as the lobby's room form does, and puts the player in it as its host. It takes the same road as {@link joinOnlineRoom}
 * (consent, connection, name), and sends what the form sends. Resolves when the room stands, or with why not. Called by a player in a waiting
 * room it asks whether to leave that one first, as {@link joinOnlineRoom} does.
 */
export async function createOnlineRoom(app: App, options: CreateOnlineRoomOptions = {}): Promise<OnlineResult> {
  if (options.gameMode !== undefined && !isAnyGameMode(options.gameMode)) return fail('refused', relayText('This game mode needs an extension your version does not have'));
  const prepared = await prepare(app, null);
  if (!prepared.ok) return prepared.result;
  const { session, prefs } = prepared;
  const gameMode = options.gameMode ?? prefs.gameMode;
  const rules = options.rules ? roomRulesFrom(options.rules) : gameMode !== prefs.gameMode ? startingRules(baseMode(gameMode), prefs.rules).rules : prefs.rules;
  const look = roomLookFrom({ ...prefs.look, ...options.look, ...(options.visibility ? { visibility: options.visibility } : {}) });
  const capacity = Math.max(2, Math.min(Math.trunc(options.maxPlayers ?? prefs.capacity) || prefs.capacity, session.seatLimit));
  const form: LobbyPrefs = { ...prefs, gameMode, rules, look, capacity };
  return enter(
    prepared,
    (name) => session.createRoom(createRoomOptions(form, name, options.name?.trim() || t('multiplayer.roomNamePlaceholder', { name }), options.password ?? '', session.seatLimit)),
    async (answer) => refusal(answer),
  );
}

// ————————————————————————————— In the room —————————————————————————————

/** The room's actions on the game's session, or none while there is no session: each does nothing and says `false` then. */
const inRoom = (): RoomActions | null => {
  const session = onlineSession();
  return session ? roomActions(session) : null;
};

/** Gets ready, or not (a guest of a waiting room); `false`, and nothing sent, when the player may not (`onlineRoom().can.ready`). */
export const setOnlineReady = (ready: boolean): boolean => inRoom()?.ready(ready) ?? false;

/** Starts the game (the host, when the room can start: `can.start`). */
export const startOnlineGame = (): boolean => inRoom()?.start() ?? false;

/** Leaves the room and stays connected. `false` when there is no room. */
export const leaveOnlineRoom = (): boolean => inRoom()?.leave() ?? false;

/** Puts a CPU in a free seat (the host of a waiting room: `can.cpus`), in a team of a team game when `team` is given. */
export const addOnlineCpu = (level: NetworkCpuLevel, team?: 0 | 1): boolean => inRoom()?.addCpu(level, team) ?? false;

/** Changes the level and the team of the CPU in a seat (`OnlineSeat.id`). */
export const setOnlineCpu = (seatId: number, change: { level?: NetworkCpuLevel; team?: 0 | 1 }): boolean => inRoom()?.setCpu(seatId, change) ?? false;

/** Takes the CPU out of a seat. */
export const removeOnlineCpu = (seatId: number): boolean => inRoom()?.removeCpu(seatId) ?? false;

/** Moves the player to a team of a waiting team game (`can.team`). */
export const setOnlineTeam = (team: 0 | 1): boolean => inRoom()?.setTeam(team) ?? false;

/** Switches the room between free for all and two teams (the host: `can.mode`). */
export const setOnlineRoomMode = (mode: RoomMode): boolean => inRoom()?.setMode(mode) ?? false;

/**
 * Sets the rules of the room's game, and the game when `gameMode` is given (the host: `can.rules`). The rules are what the host's lobby shows from
 * now on, as when the host changes them in the room: the lobby's remembered pick follows them.
 */
export function setOnlineRoomRules(rules: RoomRules, gameMode?: AnyGameMode): boolean {
  const acts = inRoom();
  const room = onlineSession()?.room;
  if (!acts || !room) return false;
  const clean = roomRulesFrom(rules);
  if (!acts.setRules(clean, gameMode)) return false;
  saveLobbyPrefs({ ...loadLobbyPrefs(DEFAULT_SERVER), gameMode: gameMode ?? room.gameMode, rules: clean });
  return true;
}

/** Changes who may find the room, and its symbol and colour (the host: `can.look`). */
export const setOnlineRoomLook = (look: { visibility?: RoomVisibility; symbol?: RoomLook['symbol']; color?: RoomLook['color'] }): boolean => inRoom()?.setLook(look) ?? false;
