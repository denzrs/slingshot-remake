import { DEFAULT_SERVER, type MultiplayerSession } from '../../net/multiplayer';
import { loadLobbyPrefs } from '../../data/lobbyPrefs';
import { onlineAllowed } from '../../data/online';
import type { Screen } from '../menu/menu';
import type { App } from '../screens/app';
import type { LobbyEntry } from './index';
import type { LobbyOptions } from './lock';

/**
 * What a screen of a build's own for online play comes back with: a screen, or `{ section }`, which shows the title screen on that extension's
 * section instead (the id of the extension; its `section.panel` draws the page), so the lobby or the room is a page of the title screen.
 */
export type OnlineScreenResult = Screen | { section: string };

/** The screens a build shows in place of the game's own lobby and room page. A screen that is left out stays the game's. */
export interface OnlineScreens {
  /**
   * Online play before a room: opened for each way in (the menu's cards and `app.openLobby`, an invite link, the list a match ends in, leaving
   * a room). `entry` is the page asked for; `options` is what `openLobby` was given (`mode`, `filter`).
   */
  lobby?: (app: App, entry: LobbyEntry, options?: LobbyOptions) => OnlineScreenResult;
  /** The room the player is in (the way back to a kept room, the room after a match, a room just joined or opened). A tournament's room stays the game's. */
  room?: (app: App) => OnlineScreenResult;
}

let screens: OnlineScreens = {};
/** The sections the build's screens were last shown as (`{ section }`): the pages that show the room, which the header badge of a kept room leaves out. */
const sectionPages = new Set<string>();

/**
 * Lets a build that embeds the game show its own screens for online play in place of the lobby and the room page of the game. Every way into the
 * lobby or into a room opens the given screen; a screen left out stays the game's, and the tournament screens are always the game's. Call it
 * before the game starts, as `setTitleScreen` is called; it is a setting of the build, not a field of an extension. The screens reach the game
 * through `App` and the exports of the extension API (`roomListBlock` and the others make a page of the lobby's own parts).
 */
export function setOnlineScreens(next: OnlineScreens): void {
  screens = { ...next };
  sectionPages.clear();
}

export const onlineScreens = (): OnlineScreens => screens;

/** Forgets the screens (for tests). */
export function resetOnlineScreens(): void {
  screens = {};
  sectionPages.clear();
}

/** Whether the section of this extension is a page of the build's online screens: it shows the lobby or the room, so the way back to a kept room is not offered on it. */
export const isOnlineSection = (extensionId: string): boolean => sectionPages.has(extensionId);

/** The screen the build gives for the room, if it gives one; remembers the section it is a page of. */
export function ownRoomScreen(app: App): OnlineScreenResult | null {
  if (!screens.room) return null;
  const result = screens.room(app);
  if ('section' in result) sectionPages.add(result.section);
  return result;
}

/** The screen the build gives for the lobby, if it gives one. */
export function ownLobbyScreen(app: App, entry: LobbyEntry, options?: LobbyOptions): OnlineScreenResult | null {
  if (!screens.lobby) return null;
  const result = screens.lobby(app, entry, options);
  if ('section' in result) sectionPages.add(result.section);
  return result;
}

/**
 * What the game's lobby does when it opens on a relay the player used before: it connects by itself, quietly. A screen of the build's own opens
 * the same way, so the room list is there when it is shown. A refused connection is the screen's business (it reads the connection).
 */
export function reconnectQuietly(session: MultiplayerSession): void {
  if (!onlineAllowed() || session.connected || session.connecting || session.room) return;
  const configured = Boolean(import.meta.env?.VITE_MULTIPLAYER_SERVER);
  const prefs = loadLobbyPrefs(DEFAULT_SERVER);
  if (!configured && !prefs.autoConnect) return;
  void session.connect(configured ? DEFAULT_SERVER : prefs.server).catch(() => undefined);
}
