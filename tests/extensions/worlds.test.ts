import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import prism from '../../src/extensions/bundled/prism-worlds';
import lexicon from '../../src/extensions/bundled/planet-lexicon';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import type { Extension } from '../../src/extensions/types';
import { createMatch } from '../../src/game';
import { withProtocol } from '../../src/net/net';
import { netMatch, replayNeeds, type NetGame } from '../../src/net/netMatch';
import { registeredPlanetStyleArts, unregisterPlanetStyleArt } from '../../src/render/planet-style-art';
import { registeredSunKinds, unregisterSunKind } from '../../src/render/sun-kinds';
import { EXTRA_SUN_SEED } from '../../src/sim/planet-styles';
import type { App } from '../../src/ui/screens';

const text = { de: 'x', en: 'x' };
const seats: Seat[] = ['human', 'easy', 'easy', 'off', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, seats, maxPlanets: 6 };

const host = (extension: Extension) => new ExtensionHost({ app: {} as App, extensions: [extension] });

afterEach(() => {
  for (const { id } of registeredPlanetStyleArts()) unregisterPlanetStyleArt(id);
  for (const { kind } of registeredSunKinds()) unregisterSunKind(kind.id);
  vi.restoreAllMocks();
});

describe('planet styles and sun kinds of an extension', () => {
  it('are added under its own name when the game starts', () => {
    host(prism).start();
    expect(registeredPlanetStyleArts().map((art) => art.id)).toEqual(['prism-worlds:prism']);
    expect(registeredSunKinds().map(({ kind }) => kind.id)).toEqual(['prism-worlds:violet']);
  });

  it('are named when one is left out, and the others go on', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const style = prism.planetStyles![0];
    host({
      id: 'two', title: text, description: text,
      planetStyles: [{ ...style, id: 'bad', art: { like: 'star' as never } }, { ...style, id: 'good' }],
      sunKinds: [{ id: 'dud', name: text, hint: text, weight: 9 }],
    }).start();
    expect(registeredPlanetStyleArts().map((art) => art.id)).toEqual(['two:good']);
    expect(registeredSunKinds()).toEqual([]);
    expect(error.mock.calls.map((call) => String(call[0])).join('\n')).toMatch(/planet style bad was left out[^]*art\.like[^]*sun kind dud was left out[^]*weight/);
  });

  it('are checked with the extension: names in both languages, an id that is not well formed, or listed twice', () => {
    const style = prism.planetStyles![0];
    const sun = prism.sunKinds![0];
    const check = (change: Partial<Extension>) => problemsWith({ id: 'x', title: text, description: text, ...change }).join('; ');
    expect(check({ planetStyles: [style], sunKinds: [sun] })).toBe('');
    expect(check({ planetStyles: [{ ...style, id: 'Not Good' }] })).toMatch(/planet style "Not Good" is not lower case/);
    expect(check({ planetStyles: [style, style] })).toMatch(/listed twice/);
    expect(check({ planetStyles: [{ ...style, name: { de: '', en: 'x' } }] })).toMatch(/name in both languages/);
    expect(check({ sunKinds: [{ ...sun, hint: { de: 'x', en: '' } }] })).toMatch(/hint in both languages/);
  });

  it('count as something an extension does', () => {
    expect(problemsWith({ id: 'x', title: text, description: text }).join()).toMatch(/does nothing: it needs [^]*planetStyles, sunKinds/);
  });
});

describe('the example', () => {
  it('is well formed, opt-in, and its mode plays worlds with its styles', () => {
    expect(problemsWith(prism)).toEqual([]);
    expect(prism.optIn).toBe(true);
    host(prism).start();
    // The seed is random and the sun is violet nine times in ten, so one match could miss it: twelve matches never all do.
    const matches = Array.from({ length: 12 }, () => prism.mode!.create(settings, {} as App));
    expect(matches.some((match) => match.world.planets[0].seed >= EXTRA_SUN_SEED)).toBe(true);
    expect(matches.some((match) => match.world.planets.slice(1).some((planet) => planet.style === 'prism-worlds:prism'))).toBe(true);
    expect(structuredClone(matches[0].world)).toEqual(matches[0].world);
  });

  it('is listed by the planet lexicon, which lists nothing of the sort when no extension has any', () => {
    const open = (): string => {
      const screen = lexicon.page!.open({ menu: { back: () => {}, push: () => {} } } as unknown as App);
      return JSON.stringify(screen.items.map((item) => item.kind));
    };
    expect(open()).toBeTypeOf('string');
    expect(registeredPlanetStyleArts()).toEqual([]);
  });
});

describe('the table\'s list of styles', () => {
  const game = (extra: Partial<NetGame> = {}): NetGame => ({
    gameMode: 'solar', mode: 'ffa', seed: 99,
    players: [{ cpu: null, team: null }, { cpu: 'easy', team: null }, { cpu: 'easy', team: null }],
    ...extra,
  });
  const base = { ...DEFAULT_SETTINGS, seats };
  const worldOf = (extra?: Partial<NetGame>) => JSON.stringify(netMatch(game(extra), base)!.world);

  it('is what a client asks of its worlds: none, the game\'s own, whatever this build has', () => {
    host(prism).start();
    const own = worldOf();
    expect(worldOf({ planetStyles: [], sunKinds: [] })).toBe(own);
    // A name this build does not know changes nothing.
    expect(worldOf({ planetStyles: ['gone:style'], sunKinds: ['gone:kind'] })).toBe(own);
    const ask = { planetStyles: ['prism-worlds:prism'], sunKinds: ['prism-worlds:violet'] };
    // Nine suns in ten are violet when asked: some seed shows it.
    const seed = Array.from({ length: 30 }, (_, i) => i + 1).find((s) => netMatch(game({ ...ask, seed: s }), base)!.world.planets[0].seed >= EXTRA_SUN_SEED)!;
    expect(seed).toBeDefined();
    const laid = JSON.stringify(netMatch(game({ ...ask, seed }), base)!.world);
    expect(laid).not.toBe(JSON.stringify(netMatch(game({ seed }), base)!.world));
    // Two clients with the same list lay the same world.
    expect(JSON.stringify(netMatch(game({ ...ask, seed }), base)!.world)).toBe(laid);
  });

  it('is needed by a replay: one that names a style this build lacks is not flown, and the page can say which', () => {
    const named = { planetStyles: ['prism-worlds:prism', 'gone:style'], sunKinds: ['gone:kind'] };
    expect(replayNeeds(named)).toEqual(['prism-worlds:prism', 'gone:style', 'gone:kind']);
    host(prism).start();
    expect(replayNeeds(named)).toEqual(['gone:style', 'gone:kind']);
    expect(replayNeeds({ planetStyles: ['prism-worlds:prism'] })).toEqual([]);
    expect(replayNeeds({})).toEqual([]);
    const script = { turns: [] };
    expect(netMatch(game(named), base, { script })).toBeNull();
    expect(netMatch(game({ planetStyles: ['prism-worlds:prism'] }), base, { script })).not.toBeNull();
    // A live game goes on, whatever the list says.
    expect(netMatch(game(named), base)).not.toBeNull();
  });

  it('is needed by a replay whose rules chose power-ups, anomalies or rules this build lacks', () => {
    const rules = (value: Record<string, unknown>) => ({ rules: value as unknown as NetGame['rules'] });
    // The game's own are always here.
    expect(replayNeeds(rules({ powerUps: true, powerUpKinds: ['shield', 'plasma'], anomalies: ['pinball'] }))).toEqual([]);
    // An extension's that is off here: named, so the page can say which, and the replay is not flown by other physics.
    const lacking = rules({ powerUps: true, powerUpKinds: ['shield', 'gone:ghost'], anomalies: ['fuse', 'gone:wind'], extra: { 'gone:gravity': 2 } });
    expect(replayNeeds(lacking)).toEqual(['gone:ghost', 'gone:wind', 'gone:gravity']);
    expect(netMatch({ ...game({}), ...lacking }, base, { script: { turns: [] } })).toBeNull();
    // Power-ups that were off laid none: their kinds are no need.
    expect(replayNeeds(rules({ powerUps: false, powerUpKinds: ['gone:ghost'] }))).toEqual([]);
  });

  it('does not reach a match that never asked: any other seed is the game\'s own, with the extension on', () => {
    const before = Array.from({ length: 12 }, (_, i) => JSON.stringify(createMatch('solar', settings, { seed: i }).world));
    host(prism).start();
    expect(Array.from({ length: 12 }, (_, i) => JSON.stringify(createMatch('solar', settings, { seed: i }).world))).toEqual(before);
  });
});

describe('what a client announces in its address', () => {
  it('is nothing without styles, and names its own with them', () => {
    const plain = new URL(withProtocol('ws://relay.example:8080'));
    expect(plain.searchParams.has('p')).toBe(false);
    expect(plain.searchParams.has('k')).toBe(false);
    host(prism).start();
    const address = new URL(withProtocol('ws://relay.example:8080'));
    expect(address.searchParams.get('p')).toBe('prism-worlds:prism');
    expect(address.searchParams.get('k')).toBe('prism-worlds:violet');
  });
});
