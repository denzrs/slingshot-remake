import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import doubleStakes, { DoubleStakesMatch } from '../../src/extensions/bundled/double-stakes';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import type { Extension } from '../../src/extensions/types';
import { ClassicMatch, createMatch, HorizonMatch, registerGameMode, SolarMatch, unregisterGameMode } from '../../src/game';
import { createExtensionMatch } from '../../src/game/extension-modes';
import { withProtocol } from '../../src/net/net';
import { netMatch } from '../../src/net/netMatch';
import { allGameModes, baseMode, GAME_MODES, gameModeInfo, isAnyGameMode, isGameMode, registeredGameModes } from '../../src/sim/modes';
import type { VolleyShot } from '../../src/sim/volley';
import { modeArtName, modeName } from '../../src/ui/menu/mode-name';
import type { App } from '../../src/ui/screens';

const both = (text: string) => ({ de: text, en: text });
const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, seats, maxPlanets: 5, rounds: 3 };

const STAKES = 'double-stakes:stakes';

afterEach(() => {
  for (const id of registeredGameModes()) unregisterGameMode(id);
  vi.restoreAllMocks();
});

const start = (...extensions: Extension[]) => new ExtensionHost({ app: {} as App, extensions }).start();

describe('the registry of game modes', () => {
  it('lists the game\'s own first, then the extensions\' in the order they were added', () => {
    expect(allGameModes()).toEqual([...GAME_MODES]);
    start(doubleStakes);
    expect(allGameModes()).toEqual([...GAME_MODES, STAKES]);
    expect(isAnyGameMode(STAKES)).toBe(true);
    expect(isGameMode(STAKES)).toBe(false);
    expect(isAnyGameMode('mine:unknown')).toBe(false);
    expect(isAnyGameMode(undefined)).toBe(false);
  });

  it('takes well formed names only, and one name once', () => {
    const create = (s: never, o: never) => new ClassicMatch(s, o);
    const info = { family: 'classic' as const, title: both('A'), hint: both('A'), create };
    expect(registerGameMode({ ...info, id: 'no-colon' as never })).toBe(false);
    expect(registerGameMode({ ...info, id: 'Mine:Orbit' as never })).toBe(false);
    expect(registerGameMode({ ...info, id: 'mine:orbit', family: 'duel' as never })).toBe(false);
    expect(registerGameMode({ ...info, id: 'mine:orbit' })).toBe(true);
    expect(registerGameMode({ ...info, id: 'mine:orbit' })).toBe(false);
    expect(registeredGameModes()).toEqual(['mine:orbit']);
  });

  it('reads an extension\'s mode as the game\'s mode it is built on, and one it does not know as Classic', () => {
    start(doubleStakes);
    expect(baseMode(STAKES)).toBe('classic');
    expect(baseMode('solar')).toBe('solar');
    expect(baseMode('mine:gone')).toBe('classic');
  });

  it('names a mode in the language asked for, and one this build lacks by what follows its colon', () => {
    start(doubleStakes);
    expect(modeName(STAKES)).toBeTypeOf('string');
    expect(modeName(STAKES)).toMatch(/Doppelte Beute|Double stakes/);
    expect(modeName('mine:orbit')).toBe('orbit');
    expect(modeName('classic')).toBeTypeOf('string');
    expect(modeArtName(STAKES)).toBe('classic');
    expect(modeArtName('mine:orbit')).toBe('extension');
  });

  it('is announced in the address a client opens a socket on, by name', () => {
    expect(new URL(withProtocol('ws://relay.example')).searchParams.has('g')).toBe(false);
    start(doubleStakes);
    expect(new URL(withProtocol('ws://relay.example')).searchParams.get('g')).toBe(STAKES);
  });
});

describe('what the host does with a game mode', () => {
  it('registers it under the extension\'s name when the game starts, and gives the launcher a card', () => {
    const host = new ExtensionHost({ app: {} as App, extensions: [doubleStakes] });
    host.start();
    expect(gameModeInfo(STAKES)?.family).toBe('classic');
    const card = host.entries().find((entry) => entry.id === STAKES);
    expect(card?.slot).toBe('modes');
  });

  it('names a mode that was left out once on the console, and the game goes on', () => {
    const errors: unknown[][] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
    const copy = { ...doubleStakes, id: 'copy', gameModes: [{ ...doubleStakes.gameModes![0], id: 'Bad Name' }] };
    start(copy);
    expect(errors).toHaveLength(1);
    expect(registeredGameModes()).toEqual([]);
  });

  it('is checked by the registry: both languages, a family of the game\'s own and a function that makes the match', () => {
    const base = doubleStakes.gameModes![0];
    const ext = (mode: object): Extension => ({ ...doubleStakes, gameModes: [{ ...base, ...mode } as never] });
    expect(problemsWith(doubleStakes)).toEqual([]);
    expect(problemsWith(ext({ title: { de: 'x', en: '' } }))).toHaveLength(1);
    expect(problemsWith(ext({ hint: { de: '', en: 'x' } }))).toHaveLength(1);
    expect(problemsWith(ext({ family: 'duel' }))).toHaveLength(1);
    expect(problemsWith(ext({ create: undefined }))).toHaveLength(1);
    expect(problemsWith(ext({ id: 'Bad Name' }))).toHaveLength(1);
  });
});

describe('a match of a game mode', () => {
  it('is made by createMatch like the game\'s own, and is Classic where this build does not have the mode', () => {
    start(doubleStakes);
    const made = createMatch(STAKES, settings, { seats, seed: 5 });
    expect(made).toBeInstanceOf(DoubleStakesMatch);
    expect(made.mode).toBe('classic');
    expect(made.round).toBeGreaterThan(0);
    expect(createMatch('mine:gone', settings, { seats, seed: 5 })).not.toBeInstanceOf(DoubleStakesMatch);
  });

  it('has to be a match of the family it names', () => {
    registerGameMode({ id: 'mine:wrong', family: 'horizon', title: both('W'), hint: both('W'), create: (s, o) => new ClassicMatch(s, o) as never });
    expect(() => createExtensionMatch('mine:wrong', settings, { seats })).toThrow(/built on horizon/);
    registerGameMode({ id: 'mine:sun', family: 'solar', title: both('S'), hint: both('S'), create: (s, o) => new SolarMatch(s, o) });
    registerGameMode({ id: 'mine:ring', family: 'horizon', title: both('R'), hint: both('R'), create: (s, o) => new HorizonMatch(s, o) });
    expect(createExtensionMatch('mine:sun', settings, { seats })?.mode).toBe('solar');
    expect(createExtensionMatch('mine:ring', settings, { seats })?.mode).toBe('horizon');
    expect(createExtensionMatch('mine:nothing', settings, { seats })).toBeNull();
  });

  it('pays double for a hit: the scoring changes, the flight does not', () => {
    const plain = createMatch('classic', settings, { seats, seed: 5 });
    const stakes = new DoubleStakesMatch(settings, { seats, seed: 5 });
    stakes.newMatch();
    const hit = { owner: 0, shot: { power: 60, style: [] } } as unknown as VolleyShot;
    const points = (match: ClassicMatch) => (match as unknown as { killPoints(vs: VolleyShot): { points: number } }).killPoints(hit).points;
    expect(points(plain as ClassicMatch)).toBeGreaterThan(0);
    expect(points(stakes)).toBe(points(plain as ClassicMatch) * 2);
    // The same seed deals the same field.
    expect(stakes.world.planets.map((p) => p.mass)).toEqual(plain.world.planets.map((p) => p.mass));
  });
});

describe('a game mode in an online game', () => {
  const game = (gameMode: string, seed = 4) => ({ gameMode, mode: 'ffa' as const, seed, rules: {}, players: [{ cpu: null, team: null }, { cpu: 'easy' as const, team: null }] });

  it('builds the match from the room\'s game mode, for the host, the guests and a replay alike', () => {
    start(doubleStakes);
    const built = netMatch(game(STAKES) as never, DEFAULT_SETTINGS);
    expect(built).toBeInstanceOf(DoubleStakesMatch);
    expect(netMatch(game('solar') as never, DEFAULT_SETTINGS)?.mode).toBe('solar');
  });

  it('builds none for a mode this build does not have, rather than a Classic game by mistake', () => {
    expect(netMatch(game(STAKES) as never, DEFAULT_SETTINGS)).toBeNull();
  });

  it('is followed by a guest from the host\'s snapshots', () => {
    start(doubleStakes);
    const make = () => netMatch(game(STAKES) as never, DEFAULT_SETTINGS, { online: true })!;
    const host = make();
    const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
    let compared = 0;
    for (let frame = 0; frame < 60 * 40; frame++) {
      host.update(1 / 60);
      if (frame % 60 !== 0) continue;
      const sent = wire(host.snapshot());
      const guest = make();
      guest.restoreSnapshot(sent as never);
      expect(wire(guest.snapshot())).toEqual(sent);
      compared++;
    }
    expect(compared).toBeGreaterThan(30);
  });
});
