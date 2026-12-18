import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadLobbyPrefs, saveLobbyPrefs } from '../../src/data/lobbyPrefs';
import { ROOM_COLORS, ROOM_SYMBOLS } from '../../src/data/roomLook';
import { defineExtension } from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import { ClassicMatch, unregisterGameMode } from '../../src/game';
import type { LobbyRoom } from '../../src/net/net';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { GAME_MODES, registeredGameModes } from '../../src/sim/modes';
import { createRoomFilter } from '../../src/ui/lobby/room-filter';
import { filterChips, lobbyFilter, lobbyLock, lobbyModes, lobbyState, roomsOfFilter, roomsOfLock } from '../../src/ui/lobby/lock';
import { createRoomOptions } from '../../src/ui/lobby/open-room';
import { modeName } from '../../src/ui/menu/mode-name';
import type { App } from '../../src/ui/screens';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const DUEL = 'my-ext:duel';
const RELAY = 'wss://relay.example';

/** An extension with one room game, as any extension of the game can have. */
const myExt = defineExtension({
  id: 'my-ext',
  title: { de: 'Mein Modus', en: 'My mode' },
  description: { de: 'Ein Spiel für Räume.', en: 'A game for rooms.' },
  gameModes: [{
    id: 'duel',
    title: { de: 'Duell', en: 'Duel' },
    hint: { de: 'Zwei Schiffe', en: 'Two ships' },
    family: 'classic',
    create: (settings, options) => new ClassicMatch(settings, options),
  }],
});

const room = (id: string, gameMode: LobbyRoom['gameMode']): LobbyRoom => ({
  id, name: id, host: 'Ada', number: 1, symbol: ROOM_SYMBOLS[0], color: ROOM_COLORS[0], mode: 'ffa', gameMode, mayhem: 0,
  players: 1, cpus: 0, maxPlayers: 4, locked: false, status: 'waiting', spectators: 0,
});
const rooms = [room('a', 'classic'), room('b', DUEL), room('c', 'solar'), room('d', DUEL)];

beforeEach(() => {
  setPlatform({ storage: memoryStorage() });
  new ExtensionHost({ app: {} as App, extensions: [myExt] }).start();
});
afterEach(() => {
  for (const id of registeredGameModes()) unregisterGameMode(id);
  resetPlatform();
});

describe('a lobby whose room list is filtered by game mode', () => {
  it('starts on the chip it was opened with: one mode, or all of them', () => {
    expect(lobbyFilter({ filter: DUEL })).toBe(DUEL);
    expect(lobbyFilter({ filter: 'solar' })).toBe('solar');
    expect(lobbyFilter({ filter: 'all' })).toBe('all');
    // A mode this build does not have is not a chip: the list shows every room.
    expect(lobbyFilter({ filter: 'my-ext:gone' })).toBe('all');
  });

  it('has no chips without a filter, and none in a locked lobby, where `mode` wins', () => {
    expect(lobbyFilter()).toBeNull();
    expect(lobbyFilter({})).toBeNull();
    expect(lobbyFilter({ mode: DUEL, filter: 'solar' })).toBeNull();
    expect(lobbyLock({ mode: DUEL, filter: 'solar' })).toBe(DUEL);
    expect(lobbyLock({ filter: DUEL })).toBeNull();
  });

  it('has a chip for "All" and for every mode, each with the number of rooms it shows', () => {
    expect(filterChips(rooms)).toEqual([
      { value: 'all', count: 4 },
      ...GAME_MODES.map((mode) => ({ value: mode, count: rooms.filter((r) => r.gameMode === mode).length })),
      { value: DUEL, count: 2 },
    ]);
    expect(filterChips([]).every((chip) => chip.count === 0)).toBe(true);
  });

  it('lists the rooms of the chosen mode, and all of them for "All" and for no chip', () => {
    expect(roomsOfFilter(rooms, DUEL).map((r) => r.id)).toEqual(['b', 'd']);
    expect(roomsOfFilter(rooms, 'solar').map((r) => r.id)).toEqual(['c']);
    expect(roomsOfFilter(rooms, 'all')).toEqual(rooms);
    expect(roomsOfFilter(rooms, null)).toEqual(rooms);
    // It narrows what a lock has narrowed already, and a lock is not set here.
    expect(roomsOfFilter(roomsOfLock(rooms, null), 'horizon')).toEqual([]);
  });

  it('does not lock the pager: the host of a room opened there can pick any mode', () => {
    const lock = lobbyLock({ filter: DUEL });
    expect(lobbyModes(lock)).toEqual([...GAME_MODES, DUEL]);
    expect(lobbyModes(lobbyLock({ mode: DUEL }))).toEqual([DUEL]);
  });

  it('opens a room on the chosen mode, and on the player\'s own pick for "All"', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(RELAY), gameMode: 'horizon' });
    const state = lobbyState(RELAY, null, lobbyFilter({ filter: DUEL }));
    expect(createRoomOptions(state.prefs, 'Ada', 'Ada\'s room', '').gameMode).toBe(DUEL);
    state.pin('solar');
    expect(createRoomOptions(state.prefs, 'Ada', 'Ada\'s room', '').gameMode).toBe('solar');
    state.pin(null);
    expect(createRoomOptions(state.prefs, 'Ada', 'Ada\'s room', '').gameMode).toBe('horizon');
    expect(lobbyState(RELAY, null, 'all').prefs.gameMode).toBe('horizon');
  });

  it('leaves the player\'s own pick alone while a mode is chosen, and saves the rest', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(RELAY), gameMode: 'solar', capacity: 3 });
    const before = loadLobbyPrefs(RELAY);
    const state = lobbyState(RELAY, null, DUEL);
    state.prefs.name = 'Ada';
    state.prefs.capacity = 5;
    state.prefs.rules = { ...state.prefs.rules, mayhem: 2 };
    state.save();
    const after = loadLobbyPrefs(RELAY);
    expect(after.gameMode).toBe('solar');
    expect(after.rules).toEqual(before.rules);
    expect(after.name).toBe('Ada');
    expect(after.capacity).toBe(5);
  });

  it('saves what the player picks while "All" is chosen, as the open lobby does', () => {
    const state = lobbyState(RELAY, null, 'all');
    state.prefs.gameMode = 'horizon';
    state.save();
    expect(loadLobbyPrefs(RELAY).gameMode).toBe('horizon');
    // Choosing a mode and going back to "All" gives that pick back.
    state.pin(DUEL);
    expect(state.prefs.gameMode).toBe(DUEL);
    state.pin(null);
    expect(state.prefs.gameMode).toBe('horizon');
  });

  it('keeps a locked lobby on its mode, whatever chip is chosen', () => {
    const state = lobbyState(RELAY, DUEL, null);
    state.pin(null);
    expect(state.prefs.gameMode).toBe(DUEL);
  });

  it('is the open lobby without a filter: the preferences are the stored ones', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(RELAY), gameMode: 'horizon' });
    const open = lobbyState(RELAY, null);
    open.prefs.gameMode = 'solar';
    open.save();
    expect(loadLobbyPrefs(RELAY).gameMode).toBe('solar');
  });
});

describe('the chips above the room list of a filtered lobby', () => {
  beforeEach(installFakeDom);
  afterEach(removeFakeDom);

  const chipsOf = (el: FakeElement) => el.all('lobby__chip');

  it('shows a chip for "All" and for every mode with its count, the chosen one pressed', () => {
    const row = createRoomFilter({ chosen: () => DUEL, choose: () => {} });
    row.paint(rooms);
    const chips = chipsOf(row.el as unknown as FakeElement);
    expect(chips.map((chip) => chip.textContent)).toEqual(['Alle4', `${modeName('classic')}1`, `${modeName('horizon')}0`, `${modeName('solar')}1`, `${modeName(DUEL)}2`]);
    expect(chips.map((chip) => chip.attributes.get('aria-pressed'))).toEqual(['false', 'false', 'false', 'false', 'true']);
    expect(row.el.hidden).toBe(false);
  });

  it('presses "All" when that is chosen', () => {
    const row = createRoomFilter({ chosen: () => 'all', choose: () => {} });
    row.paint(rooms);
    expect(chipsOf(row.el as unknown as FakeElement)[0].attributes.get('aria-pressed')).toBe('true');
  });

  it('has no chips without a filter, so the lobby is as it is without options', () => {
    const row = createRoomFilter(null);
    row.paint(rooms);
    expect(chipsOf(row.el as unknown as FakeElement)).toEqual([]);
    expect(row.el.hidden).toBe(true);
  });
});
