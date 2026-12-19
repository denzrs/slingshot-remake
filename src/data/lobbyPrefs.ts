import { isAnyGameMode, type AnyGameMode } from '../sim/modes';
import { avatarFrom, DEFAULT_AVATAR, type Avatar } from './avatars';
import { DEFAULT_ROOM_LOOK, roomLookFrom, type RoomLook } from './roomLook';
import { defaultRoomRules, roomRulesFrom, type RoomRules } from './roomRules';
import { platform } from '../platform/ports';
import { seatLimit } from '../sim/config';

/** What the multiplayer lobby remembers between visits, so it needn't be filled in again. */
export interface LobbyPrefs {
  server: string;
  name: string;
  /** Connect on opening the lobby: set once a connection worked. */
  autoConnect: boolean;
  /** The game's own or an extension's mode (a saved one whose extension is off in this build starts as Classic). */
  gameMode: AnyGameMode;
  capacity: number;
  /** The name, listing, symbol and colour the next room starts with. */
  look: RoomLook;
  /** The symbol the player shows in online games. */
  avatar: Avatar;
  rules: RoomRules;
}

const KEY = 'slingshot.lobby.v1';
/** What older versions started everybody with; a name nobody chose. */
const LEGACY_NAME = 'Player';

/**
 * The name to go online with: none while the player has not chosen one, so the lobby asks. The placeholder older
 * versions saved counts as none here, but stays saved: a daily run posted under it is still found by it.
 */
export function onlineName(prefs: LobbyPrefs): string {
  return prefs.name === LEGACY_NAME ? '' : prefs.name;
}

export function loadLobbyPrefs(defaultServer: string): LobbyPrefs {
  const fresh: LobbyPrefs = { server: defaultServer, name: '', autoConnect: false, gameMode: 'classic', capacity: 4, look: { ...DEFAULT_ROOM_LOOK }, avatar: DEFAULT_AVATAR, rules: defaultRoomRules() };
  try {
    const raw = platform().storage.getItem(KEY);
    if (!raw) return fresh;
    const saved = JSON.parse(raw) as Partial<LobbyPrefs>;
    return {
      server: typeof saved.server === 'string' && saved.server && saved.server !== 'ws://localhost:8080' ? saved.server : fresh.server,
      // No name yet: the lobby asks for one on entering (see `onlineName` for the placeholder older versions saved).
      name: typeof saved.name === 'string' ? saved.name : fresh.name,
      autoConnect: saved.autoConnect === true,
      gameMode: isAnyGameMode(saved.gameMode) ? saved.gameMode : 'classic',
      capacity: Number.isInteger(saved.capacity) && saved.capacity! >= 2 && saved.capacity! <= seatLimit() ? saved.capacity! : fresh.capacity,
      look: roomLookFrom(saved.look),
      avatar: avatarFrom(saved.avatar),
      rules: roomRulesFrom(saved.rules),
    };
  } catch {
    // Storage blocked or corrupt — start from scratch.
    return fresh;
  }
}

const savedListeners = new Set<() => void>();

/** Calls `listener` after the lobby's preferences were written down (the name, the relay). Returns the way to stop. */
export function onLobbyPrefsSaved(listener: () => void): () => void {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}

export function saveLobbyPrefs(prefs: LobbyPrefs): void {
  try {
    platform().storage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Not fatal: the lobby just starts empty next time.
  }
  for (const listener of [...savedListeners]) listener();
}
