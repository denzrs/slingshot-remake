import { loadLobbyPrefs, saveLobbyPrefs, type LobbyPrefs } from '../../data/lobbyPrefs';
import type { LobbyRoom } from '../../net/net';
import { allGameModes, isAnyGameMode, type AnyGameMode } from '../../sim/modes';

/** How the online lobby is opened beyond the page it starts on. */
export interface LobbyOptions {
  /**
   * Lock the lobby to one game mode, the game's own or an extension's. The mode pager shows that mode only, the room list shows its rooms
   * only, a room opened here plays it, and the page names it. The player's own pick (`prefs.gameMode`) is left as it was.
   */
  mode?: AnyGameMode;
}

/**
 * The mode a lobby is locked to: none for no options, and none for a mode this build does not have (a lock on a mode nobody can play
 * would show an empty lobby; the lobby stays as it is without options instead).
 */
export function lobbyLock(options?: LobbyOptions): AnyGameMode | null {
  return options?.mode && isAnyGameMode(options.mode) ? options.mode : null;
}

/** The modes the pager offers: all of them, or the one the lobby is locked to. */
export const lobbyModes = (lock: AnyGameMode | null): AnyGameMode[] => (lock ? [lock] : allGameModes());

/** The rooms the list shows: all of them, or the rooms that play the mode the lobby is locked to. */
export const roomsOfLock = (rooms: LobbyRoom[], lock: AnyGameMode | null): LobbyRoom[] => (lock ? rooms.filter((room) => room.gameMode === lock) : rooms);

/** What the lobby works on, and what writing it down keeps. */
export interface LobbyState {
  prefs: LobbyPrefs;
  save(): void;
}

/**
 * The lobby's preferences. Without a lock they are the player's, and saved as they are. A locked lobby plays its mode and the rules of that
 * mode, which are not the player's pick: everything else (the relay, the name, the look, the capacity, the avatar) is saved as usual,
 * and the mode and the rules the player had stay what they were.
 */
export function lobbyState(defaultServer: string, lock: AnyGameMode | null): LobbyState {
  const stored = loadLobbyPrefs(defaultServer);
  if (!lock) return { prefs: stored, save: () => saveLobbyPrefs(stored) };
  const prefs: LobbyPrefs = { ...stored, gameMode: lock };
  return { prefs, save: () => saveLobbyPrefs({ ...prefs, gameMode: stored.gameMode, rules: stored.rules }) };
}
