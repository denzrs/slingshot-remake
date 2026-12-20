import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registeredRuleIds, unregisterRule } from '../../src/data/extraRules';
import { loadLobbyPrefs, saveLobbyPrefs } from '../../src/data/lobbyPrefs';
import { ROOM_COLORS, ROOM_SYMBOLS } from '../../src/data/roomLook';
import { defineExtension } from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import { ClassicMatch, unregisterGameMode } from '../../src/game';
import type { LobbyRoom } from '../../src/net/net';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';
import { GAME_MODES, registeredGameModes } from '../../src/sim/modes';
import { lobbyExtra, lobbyLock, lobbyModes, lobbyState, roomsOfLock, type LobbyOptions } from '../../src/ui/lobby/lock';
import { createRoomOptions } from '../../src/ui/lobby/open-room';
import type { App } from '../../src/ui/screens';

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
  rules: [
    { id: 'objective', kind: 'choice', default: 0, options: [0, 1, 2], label: { de: 'Ziel', en: 'Objective' }, hint: { de: 'Was zählt.', en: 'What counts.' }, group: 'match', modes: [DUEL] },
    { id: 'fog', kind: 'flag', default: false, options: [], label: { de: 'Nebel', en: 'Fog' }, hint: { de: 'Nebel.', en: 'Fog.' }, group: 'field', modes: ['horizon'] },
    { id: 'tags', kind: 'set', default: [], options: ['a', 'b', 'c'], label: { de: 'Marken', en: 'Tags' }, hint: { de: 'Marken.', en: 'Tags.' }, group: 'twists' },
  ],
});

const room = (id: string, gameMode: LobbyRoom['gameMode']): LobbyRoom => ({
  id, name: id, host: 'Ada', number: 1, symbol: ROOM_SYMBOLS[0], color: ROOM_COLORS[0], mode: 'ffa', gameMode, mayhem: 0,
  players: 1, cpus: 0, maxPlayers: 4, locked: false, status: 'waiting', spectators: 0,
});

beforeEach(() => {
  setPlatform({ storage: memoryStorage() });
  new ExtensionHost({ app: {} as App, extensions: [myExt] }).start();
});
afterEach(() => {
  for (const id of registeredGameModes()) unregisterGameMode(id);
  for (const id of registeredRuleIds()) unregisterRule(id);
  resetPlatform();
});

describe('a lobby locked to the game mode of an extension', () => {
  it('is locked to a mode this build has, and to nothing else', () => {
    expect(lobbyLock({ mode: DUEL })).toBe(DUEL);
    expect(lobbyLock({ mode: 'solar' })).toBe('solar');
    expect(lobbyLock({ mode: 'my-ext:gone' })).toBeNull();
    expect(lobbyLock({})).toBeNull();
    expect(lobbyLock()).toBeNull();
  });

  it('offers the pager that mode only, where the open lobby offers every mode', () => {
    expect(lobbyModes(null)).toEqual([...GAME_MODES, DUEL]);
    expect(lobbyModes(DUEL)).toEqual([DUEL]);
  });

  it('lists the rooms that play the mode, where the open lobby lists them all', () => {
    const rooms = [room('a', 'classic'), room('b', DUEL), room('c', 'solar'), room('d', DUEL)];
    expect(roomsOfLock(rooms, null)).toEqual(rooms);
    expect(roomsOfLock(rooms, DUEL).map((r) => r.id)).toEqual(['b', 'd']);
    expect(roomsOfLock([room('a', 'classic')], DUEL)).toEqual([]);
  });

  it('opens a room that plays the mode, whatever the player picked last', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(RELAY), gameMode: 'horizon' });
    const open = lobbyState(RELAY, null);
    expect(createRoomOptions(open.prefs, 'Ada', 'Ada\'s room', '').gameMode).toBe('horizon');
    const locked = lobbyState(RELAY, DUEL);
    expect(locked.prefs.gameMode).toBe(DUEL);
    const options = createRoomOptions(locked.prefs, 'Ada', 'Ada\'s room', 'secret');
    expect(options).toMatchObject({ gameMode: DUEL, mode: 'ffa', roomName: 'Ada\'s room', password: 'secret' });
  });

  it('leaves the pick of the open lobby alone, and keeps the rest the player filled in', () => {
    saveLobbyPrefs({ ...loadLobbyPrefs(RELAY), gameMode: 'solar', capacity: 3 });
    const before = loadLobbyPrefs(RELAY);
    const locked = lobbyState(RELAY, DUEL);
    locked.prefs.name = 'Ada';
    locked.prefs.capacity = 5;
    locked.prefs.rules = { ...locked.prefs.rules, mayhem: 2 };
    locked.save();
    const after = loadLobbyPrefs(RELAY);
    expect(after.gameMode).toBe('solar');
    expect(after.rules).toEqual(before.rules);
    expect(after.name).toBe('Ada');
    expect(after.capacity).toBe(5);
    // The open lobby saves what it is given, mode included.
    const open = lobbyState(RELAY, null);
    open.prefs.gameMode = 'horizon';
    open.save();
    expect(loadLobbyPrefs(RELAY).gameMode).toBe('horizon');
  });
});

describe('the values a locked lobby opens its rooms with', () => {
  const told = (options: Parameters<typeof lobbyExtra>[0]) => {
    const messages: string[] = [];
    return { extra: lobbyExtra(options, (message) => messages.push(message)), messages };
  };

  it('keeps the values of the rules of the locked mode, in the shape of the rule', () => {
    const { extra, messages } = told({ mode: DUEL, extra: { 'my-ext:objective': 1, 'my-ext:tags': ['c', 'a'] } });
    expect(extra).toEqual({ 'my-ext:objective': 1, 'my-ext:tags': ['a', 'c'] });
    expect(messages).toEqual([]);
  });

  it('is nothing for a lobby without values, and leaves a value at the rule\'s default out', () => {
    expect(told({ mode: DUEL })).toEqual({ extra: {}, messages: [] });
    expect(told({ mode: DUEL, extra: {} })).toEqual({ extra: {}, messages: [] });
    expect(told({ mode: DUEL, extra: { 'my-ext:objective': 0 } })).toEqual({ extra: {}, messages: [] });
    expect(lobbyExtra()).toEqual({});
  });

  it('drops a name that is no rule of the mode, and a value the rule does not have, and says so', () => {
    const { extra, messages } = told({ mode: DUEL, extra: { 'my-ext:objective': 2, 'my-ext:gone': true, 'my-ext:fog': true, 'my-ext:tags': ['z'] } });
    expect(extra).toEqual({ 'my-ext:objective': 2 });
    expect(messages).toHaveLength(3);
    expect(messages.join('\n')).toMatch(/my-ext:gone is not a rule of my-ext:duel/);
    expect(messages.join('\n')).toMatch(/my-ext:fog is not a rule of my-ext:duel/);
    expect(messages.join('\n')).toMatch(/\["z"\] is not a value of my-ext:tags/);
    expect(told({ mode: DUEL, extra: { 'my-ext:objective': 7 } }).extra).toEqual({});
    expect(told({ mode: DUEL, extra: { 'my-ext:objective': '1' as never } }).extra).toEqual({});
  });

  it('needs a locked mode: a filter or a mode this build lacks leaves all of it out', () => {
    const values = { 'my-ext:objective': 1 };
    const cases: LobbyOptions[] = [{ extra: values }, { filter: DUEL, extra: values }, { mode: 'my-ext:gone' as never, extra: values }];
    for (const options of cases) {
      const { extra, messages } = told(options);
      expect(extra).toEqual({});
      expect(messages).toHaveLength(1);
    }
  });

  it('does not touch the options it was given', () => {
    const options: LobbyOptions = { mode: DUEL, extra: { 'my-ext:tags': ['c', 'a'] } };
    lobbyExtra(options);
    expect(options.extra).toEqual({ 'my-ext:tags': ['c', 'a'] });
  });
});
