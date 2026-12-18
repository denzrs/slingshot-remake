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
  /**
   * Narrow the room list by game mode without locking anything: the list shows a row of chips ("All" and one per mode, each with the number
   * of rooms that play it) with this one chosen, and the player can switch. A room opened while a mode is chosen starts on that mode, and its
   * host can still pick any other in the pager. The chips stay for the visit, the room list a match ends in included; the chosen chip is not
   * saved. With `mode` the lobby is locked and has no chips. A mode this build does not have counts as `'all'`.
   */
  filter?: AnyGameMode | 'all';
}

/** What the chips of a filtered lobby choose between: a game mode, or all of them. */
export type RoomFilter = AnyGameMode | 'all';

/**
 * The chip a filtered lobby starts on, and none for a lobby without a filter: the lobby is then as it is without options. `mode` wins over
 * `filter` (a locked lobby has no chips).
 */
export function lobbyFilter(options?: LobbyOptions): RoomFilter | null {
  if (options?.mode || !options?.filter) return null;
  return options.filter !== 'all' && isAnyGameMode(options.filter) ? options.filter : 'all';
}

/** One chip: "all" or a mode, and how many of the listed rooms it shows. */
export interface FilterChip {
  value: RoomFilter;
  count: number;
}

/** The chips of the room list: "All" first, then one for every mode this build has, each with its number of rooms. */
export function filterChips(rooms: LobbyRoom[]): FilterChip[] {
  return [{ value: 'all', count: rooms.length }, ...allGameModes().map((mode) => ({ value: mode, count: rooms.filter((room) => room.gameMode === mode).length }))];
}

/** The rooms the chosen chip shows: all of them for "All" and for no chip. */
export const roomsOfFilter = (rooms: LobbyRoom[], chip: RoomFilter | null): LobbyRoom[] => (chip && chip !== 'all' ? rooms.filter((room) => room.gameMode === chip) : rooms);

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
  /**
   * A filtered lobby's chip was chosen: a mode puts the lobby on that mode (not the player's pick), `null` gives the player's own pick back.
   * A locked lobby stays on its mode.
   */
  pin(mode: AnyGameMode | null): void;
}

/**
 * The lobby's preferences. Without a lock or a chosen mode they are the player's, and saved as they are. A locked lobby, or a filtered one
 * with a mode chosen, plays that mode and the rules of that mode, which are not the player's pick: everything else (the relay, the name, the
 * look, the capacity, the avatar) is saved as usual, and the mode and the rules the player had stay what they were.
 */
export function lobbyState(defaultServer: string, lock: AnyGameMode | null, filter: RoomFilter | null = null): LobbyState {
  const stored = loadLobbyPrefs(defaultServer);
  if (!lock && !filter) return { prefs: stored, save: () => saveLobbyPrefs(stored), pin: () => {} };
  let pinned: AnyGameMode | null = lock ?? (filter && filter !== 'all' ? filter : null);
  const prefs: LobbyPrefs = { ...stored, gameMode: pinned ?? stored.gameMode };
  return {
    prefs,
    save: () => saveLobbyPrefs(pinned ? { ...prefs, gameMode: stored.gameMode, rules: stored.rules } : prefs),
    pin: (mode) => {
      if (lock) return;
      // What was picked while no mode was chosen is the player's own pick again afterwards.
      if (!pinned) {
        stored.gameMode = prefs.gameMode;
        stored.rules = prefs.rules;
      }
      pinned = mode;
      prefs.gameMode = mode ?? stored.gameMode;
    },
  };
}
