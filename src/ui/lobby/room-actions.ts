import { roomLookFrom, type RoomLook } from '../../data/roomLook';
import type { RoomRules } from '../../data/roomRules';
import { t } from '../../platform/i18n';
import type { MultiplayerSession } from '../../net/multiplayer';
import type { NetworkCpuLevel, RoomInfo, RoomMode } from '../../net/net';
import { isAnyGameMode, type AnyGameMode } from '../../sim/modes';
import { lookOf } from './widgets';

/**
 * What the player may do in the room they are in, as the room view greys its controls. One table for the lobby's buttons, for the intents of
 * an extension (`setOnlineReady` and the rest) and for `onlineRoom().can`, so what a page shows and what a call does cannot drift apart.
 */
export interface OnlineCan {
  /** Get ready, or not: a guest of a waiting room. The host's own "ready" is the start. */
  ready: boolean;
  /** Start the game: the host of a waiting room, with a second person, everybody ready and somebody in each team of a team game. */
  start: boolean;
  /** Change the game and its rules: the host of a waiting room that is no tournament's. */
  rules: boolean;
  /** Add, change and remove CPUs, and move one to a team: the host of a waiting room. */
  cpus: boolean;
  /** Move to a team: a person in the seat of a waiting team game that is no tournament's. */
  team: boolean;
  /** Switch between free for all and teams, and deal everybody out again. */
  mode: boolean;
  /** Change who may find the room, and its symbol and colour. */
  look: boolean;
  /** Leave the room. */
  leave: boolean;
}

const NONE: OnlineCan = { ready: false, start: false, rules: false, cpus: false, team: false, mode: false, look: false, leave: false };

/** Whether the room's game is a team game that needs somebody in each team: a tournament's match counts people only, elsewhere a CPU fills a team too. */
function teamsReady(room: RoomInfo): boolean {
  if (room.mode !== 'team') return true;
  const inTeam = (k: number) => room.players.filter((p) => p.team === k && (!room.tournament || p.cpu === null)).length;
  return inTeam(0) > 0 && inTeam(1) > 0;
}

export function roomCan(session: Pick<MultiplayerSession, 'room' | 'you' | 'match'> | null | undefined): OnlineCan {
  const room = session?.room;
  if (!session || !room) return NONE;
  const { you } = session;
  if (you.spectator) return { ...NONE, leave: true };
  // A game under way is no room's lobby: its buttons are the game's.
  const open = room.status === 'waiting' && !session.match;
  const edits = open && you.host && !room.tournament;
  const people = room.players.filter((p) => p.cpu === null).length;
  const guestsReady = room.players.every((p) => p.id === 0 || p.ready);
  return {
    ready: open && !you.host,
    start: open && you.host && people >= 2 && guestsReady && teamsReady(room),
    rules: edits,
    cpus: open && you.host,
    team: open && room.mode === 'team' && !room.tournament,
    mode: edits,
    look: edits,
    leave: true,
  };
}

/** The lines that say why the host cannot start yet, beside the start button (in the language in force): empty when nothing is in the way. */
export function startHints(session: Pick<MultiplayerSession, 'room' | 'you'> | null | undefined): string[] {
  const room = session?.room;
  if (!session || !room) return [];
  const { you } = session;
  const people = room.players.filter((p) => p.cpu === null).length;
  const cpus = room.players.length - people;
  const hints = [
    ...(room.tournament ? [] : cpus > 0 && people < 2 ? [t('multiplayer.cpuOnlyNote')] : you.host && people < 2 ? [t('multiplayer.startNeedHuman')] : []),
    ...(!teamsReady(room) ? [t(room.tournament ? 'multiplayer.teamsNeedPeople' : 'multiplayer.teamsNeedPlayers')] : []),
  ];
  if (!hints.length && you.host && !room.players.every((p) => p.id === 0 || p.ready)) hints.push(t('multiplayer.startNeedReady'));
  return hints;
}

/** The actions in a room, on one session. Each does nothing and says `false` when the player may not do it now (`roomCan`), and sends what the lobby's own button sends. */
export interface RoomActions {
  can(): OnlineCan;
  ready(ready: boolean): boolean;
  start(): boolean;
  leave(): boolean;
  addCpu(level: NetworkCpuLevel, team?: 0 | 1): boolean;
  setCpu(seatId: number, change: { level?: NetworkCpuLevel; team?: 0 | 1 }): boolean;
  removeCpu(seatId: number): boolean;
  setTeam(team: 0 | 1): boolean;
  resetTeams(): boolean;
  setMode(mode: RoomMode): boolean;
  /** Sends the game and rules to the room; remembering them is the caller's. */
  setRules(rules: RoomRules, gameMode?: AnyGameMode): boolean;
  setLook(patch: Partial<RoomLook>): boolean;
}

const isTeam = (value: unknown): value is 0 | 1 => value === 0 || value === 1;

export function roomActions(session: MultiplayerSession): RoomActions {
  const can = () => roomCan(session);
  const cpuSeat = (seatId: number) => session.room?.players.find((p) => p.id === seatId && p.cpu !== null);
  return {
    can,
    ready: (ready) => {
      if (!can().ready) return false;
      session.setReady(ready);
      return true;
    },
    start: () => {
      if (!can().start) return false;
      session.startGame();
      return true;
    },
    leave: () => {
      if (!session.room) return false;
      session.leaveRoom();
      return true;
    },
    addCpu: (level, team) => {
      const room = session.room;
      if (!room || !can().cpus || room.players.length >= room.maxPlayers) return false;
      if (team !== undefined && (!isTeam(team) || room.mode !== 'team')) return false;
      session.addCpu(level, team);
      return true;
    },
    setCpu: (seatId, change) => {
      const room = session.room;
      if (!room || !can().cpus || !cpuSeat(seatId)) return false;
      if (change.team !== undefined && (!isTeam(change.team) || room.mode !== 'team')) return false;
      if (change.level === undefined && change.team === undefined) return false;
      session.setCpu(seatId, change);
      return true;
    },
    removeCpu: (seatId) => {
      if (!can().cpus || !cpuSeat(seatId)) return false;
      session.removeCpu(seatId);
      return true;
    },
    setTeam: (team) => {
      if (!can().team || !isTeam(team)) return false;
      session.setTeam(team);
      return true;
    },
    resetTeams: () => {
      if (!can().mode || session.room?.mode !== 'team') return false;
      session.resetTeams();
      return true;
    },
    setMode: (mode) => {
      if (!can().mode || (mode !== 'ffa' && mode !== 'team')) return false;
      session.setRoomMode(mode);
      return true;
    },
    setRules: (rules, gameMode) => {
      if (!can().rules) return false;
      if (gameMode !== undefined && !isAnyGameMode(gameMode)) return false;
      session.setRules(rules, gameMode);
      return true;
    },
    setLook: (patch) => {
      const room = session.room;
      if (!room || !can().look) return false;
      session.setRoomLook(roomLookFrom({ ...lookOf(room), ...patch }));
      return true;
    },
  };
}
