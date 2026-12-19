import type { MultiplayerSession } from '../../net/multiplayer';
import type { App } from '../screens';
import { bindOnlineState, describeRoom, resetOnlineState, type OnlineRoom } from './online-state';

let keep = false;
let badgePlace: RoomBadgePlace = 'rail';

/** Where the way back to a kept room stands on the title screen: an entry of the rail on the left, or a badge at the right of the header. */
export type RoomBadgePlace = 'rail' | 'header';

/**
 * Lets a build that embeds the game keep the player's waiting room while they browse the title screen. Off, which is the default, the room view
 * has no "Menü" button, the title screen has no badge, and leaving the room view leaves the room. Call it before the game starts, as
 * `setEntryFilter` is called; it is a setting of the build, not a field of an extension.
 *
 * `badge` says where the way back to the room stands while it is kept: `'rail'` (the default) is an entry among the small ones of the rail, as it
 * always was; `'header'` is a badge at the right of the title screen's header, with the room's name and game, on every page of the title screen but
 * the one that shows the room (see `setOnlineScreens`). A phone has the badge under the wordmark either way.
 */
export function setKeepRoomInMenu(on: boolean, options: { badge?: RoomBadgePlace } = {}): void {
  keep = on;
  badgePlace = options.badge === 'header' ? 'header' : 'rail';
}

export const keepRoomInMenu = (): boolean => keep;

/** Where the way back to the kept room stands; read where the title screen is built. */
export const keepRoomBadge = (): RoomBadgePlace => badgePlace;

export type { OnlineRoom } from './online-state';

let session: MultiplayerSession | null = null;

/** The game's own session is the one the extensions read; `main.ts` says which it is when it makes it. The listeners are told as it changes. */
export function bindOnlineRoom(next: MultiplayerSession | null): void {
  session = next;
  bindOnlineState(next);
}

/** The session `onlineRoom()` reads, for the calls of this folder that act on the room. */
export const boundSession = (): MultiplayerSession | null => session;

/** The room the player is in, or null: read only. Every call returns a new copy. */
export const onlineRoom = (): OnlineRoom | null => describeRoom(session);

export { onOnlineRoomChange } from './online-state';

/** Forgets the session and the listeners (for tests). */
export function resetOnlineRoom(): void {
  session = null;
  resetOnlineState();
  keep = false;
  badgePlace = 'rail';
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
