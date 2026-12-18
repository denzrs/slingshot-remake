import type { MultiplayerSession } from '../../net/multiplayer';
import type { RoomColor, RoomSymbol } from '../../data/roomLook';
import type { AnyGameMode } from '../../sim/modes';
import type { App } from '../screens';

let keep = false;

/**
 * Lets a build that embeds the game keep the player's waiting room while they browse the title screen. Off, which is the default, the room view
 * has no "Menü" button, the title screen has no badge, and leaving the room view leaves the room. Call it before the game starts, as
 * `setEntryFilter` is called; it is a setting of the build, not a field of an extension.
 */
export function setKeepRoomInMenu(on: boolean): void {
  keep = on;
}

export const keepRoomInMenu = (): boolean => keep;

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
}

let session: MultiplayerSession | null = null;
let unwatch: (() => void) | null = null;
let shown = '';
const listeners = new Set<() => void>();

/** The game's own session is the one the extensions read; `main.ts` says which it is when it makes it. The listeners are told as it changes. */
export function bindOnlineRoom(next: MultiplayerSession | null): void {
  unwatch?.();
  session = next;
  shown = JSON.stringify(onlineRoom());
  unwatch = next ? next.subscribe(announceOnlineRoom) : null;
}

/** The session `onlineRoom()` reads, for the calls of this folder that act on the room. */
export const boundSession = (): MultiplayerSession | null => session;

/** The room the player is in, or null: read only. */
export function onlineRoom(): OnlineRoom | null {
  const room = session?.room;
  if (!session || !room) return null;
  return {
    id: room.id,
    name: room.name,
    gameMode: room.gameMode,
    host: session.you.host && !session.you.spectator,
    players: room.players.length,
    maxPlayers: room.maxPlayers,
    waiting: room.status === 'waiting',
    tournament: !!room.tournament,
    symbol: room.symbol,
    color: room.color,
  };
}

/** Calls `listener` when what `onlineRoom()` says changes (a room is entered or left, somebody joins, the game is switched). Returns the way to stop. */
export function onOnlineRoomChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The session changed: tells the listeners when the room, as `onlineRoom()` shows it, is another. */
function announceOnlineRoom(): void {
  const now = JSON.stringify(onlineRoom());
  if (now === shown) return;
  shown = now;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error('A listener of onOnlineRoomChange threw', error);
    }
  }
}

/** Forgets the session and the listeners (for tests). */
export function resetOnlineRoom(): void {
  unwatch?.();
  unwatch = null;
  session = null;
  shown = '';
  listeners.clear();
  keep = false;
}

/** Whether leaving the room view for the title screen keeps the room: the build asked for it, and the room waits and is not a tournament's. */
export function canKeepRoom(from: Pick<MultiplayerSession, 'room' | 'match'> | null | undefined): boolean {
  const room = from?.room;
  return keep && !!room && room.status === 'waiting' && !room.tournament && !from.match;
}

/** "Menü": to the title screen with the room and the connection kept. A guest who was ready is not any more. */
export function leaveRoomForMenu(from: MultiplayerSession, app: Pick<App, 'toTitle'>): void {
  const self = from.room?.players.find((player) => player.id === from.you.playerId);
  if (self?.ready && !from.you.host && !from.you.spectator) from.setReady(false);
  app.toTitle();
}
