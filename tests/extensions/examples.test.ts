import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { createMatch } from '../../src/game';
import ghost from '../../src/extensions/bundled/ghost-shot';
import { ExtensionHost } from '../../src/extensions/host';
import { powerUpColor, powerUpName, unregisterPowerUpLook } from '../../src/render/powerup-art';
import type { Shot } from '../../src/sim/physics';
import { allPowerUps, isPowerUp, registeredPowerUps, unregisterPowerUp } from '../../src/sim/powerups';
import heavy, { HeavyPlanetsMatch } from '../../src/extensions/bundled/heavy-planets';
import longRange, { FAR } from '../../src/extensions/bundled/long-range';
import { bonusColor, bonusName, registeredBonuses, unregisterBonus, type BonusContext } from '../../src/game/bonuses';
import lexicon from '../../src/extensions/bundled/planet-lexicon';
import ticker, { tickerSegments } from '../../src/extensions/bundled/kill-ticker';
import type { PlayerInfo } from '../../src/extensions/types';
import type { App } from '../../src/ui/screens';

const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, seats, maxPlanets: 5 };

const players: PlayerInfo[] = [
  { id: 0, name: 'Ada', color: '#aaa', team: null, cpu: false },
  { id: 1, name: 'Bo', color: '#bbb', team: null, cpu: true },
];

describe('the kill ticker', () => {
  it('names who took whom, in the language asked for', () => {
    const line = tickerSegments({ killer: 0, victim: 1, self: false }, players, 'en');
    expect(line.map((s) => s.text)).toEqual(['Ada', 'takes', 'Bo']);
    expect(line[0].color).toBe('#aaa');
    expect(tickerSegments({ killer: 0, victim: 1, self: false }, players, 'de')[1].text).toBe('trifft');
  });

  it('says so when a player hit themselves or was lost to the hole', () => {
    expect(tickerSegments({ killer: 1, victim: 1, self: true }, players, 'en').map((s) => s.text)).toEqual(['Bo', 'hit themselves']);
    expect(tickerSegments({ killer: null, victim: 0, self: false }, players, 'en').map((s) => s.text)).toEqual(['Ada', 'was lost']);
  });

  it('leaves a line out for a player it does not know', () => {
    expect(tickerSegments({ killer: 0, victim: 7, self: false }, players, 'en')).toEqual([]);
  });

  it('only observes: it has no page and no mode, and is off until asked for', () => {
    expect(ticker.observe).toBeTypeOf('function');
    expect(ticker.page).toBeUndefined();
    expect(ticker.mode).toBeUndefined();
    expect(ticker.optIn).toBe(true);
  });
});

describe('the heavy planets mode', () => {
  it('plays Classic on a field whose planets pull twice as hard', () => {
    const plain = createMatch('classic', settings, { seats, seed: 11 });
    const made = heavy.mode!.create(settings, {} as App);
    expect(made).toBeInstanceOf(HeavyPlanetsMatch);
    // The same seed deals the same field, so every planet differs by the factor alone.
    const heavyMatch = new HeavyPlanetsMatch(settings, { seats, seed: 11 });
    heavyMatch.newMatch();
    expect(heavyMatch.world.planets.length).toBe(plain.world.planets.length);
    expect(heavyMatch.world.planets.length).toBeGreaterThan(0);
    heavyMatch.world.planets.forEach((planet, i) => {
      expect(planet.mass).toBeCloseTo(plain.world.planets[i].mass * 2);
    });
  });

  it('is still a mode the rest of the game knows', () => {
    const made = heavy.mode!.create(settings, {} as App);
    expect(made.mode).toBe('classic');
  });
});

describe('the planet lexicon', () => {
  it('opens a page with a way back', () => {
    let back = 0;
    const app = { menu: { back: () => back++ } } as unknown as App;
    const screen = lexicon.page!.open(app);
    expect(screen.items).toHaveLength(1);
    const item = screen.items[0];
    if (item.kind !== 'action') throw new Error('an action was expected');
    item.run();
    expect(back).toBe(1);
  });
});

describe('the ghost shot', () => {
  afterEach(() => {
    for (const id of registeredPowerUps()) {
      unregisterPowerUp(id);
      unregisterPowerUpLook(id);
    }
  });

  it('is a power-up of its own, named after the extension, once the game starts', () => {
    expect(isPowerUp('ghost-shot:ghost')).toBe(false);
    new ExtensionHost({ app: {} as App, extensions: [ghost] }).start();
    expect(isPowerUp('ghost-shot:ghost')).toBe(true);
    expect(powerUpName('ghost-shot:ghost')).toBeTruthy();
    expect(powerUpColor('ghost-shot:ghost')).toBe('#c9b8ff');
    expect(allPowerUps()).toContain('ghost-shot:ghost');
  });

  it('lets a shot through planets and nothing else', () => {
    const planet = ghost.powerUps![0].mechanic!.hit!;
    const shot = { memory: (_id: string, create: () => unknown) => create(), note: () => {}, time: 0 } as unknown as Shot;
    expect(planet(shot, { kind: 'planet', index: 0 })).toBe(true);
    expect(planet(shot, { kind: 'ship', index: 0 })).toBe(false);
    expect(planet(shot, { kind: 'hole', index: 0 })).toBe(false);
  });

  it('draws its symbol without throwing', () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => void calls.push(`${String(name)}:${args.length}`) }) as unknown as CanvasRenderingContext2D;
    expect(() => ghost.powerUps![0].symbol(ctx, 0, 0, 8)).not.toThrow();
    expect(calls.length).toBeGreaterThan(5);
  });
});

describe('the long-range bonus', () => {
  afterEach(() => {
    for (const id of registeredBonuses()) unregisterBonus(id);
  });

  const hit = (distance: number, stray = false) => ({ shot: { distance, stray } }) as unknown as BonusContext;

  it('is a bonus of its own, named after the extension, once the game starts', () => {
    expect(registeredBonuses()).toEqual([]);
    new ExtensionHost({ app: {} as App, extensions: [longRange] }).start();
    expect(registeredBonuses()).toEqual(['long-range:far-hit']);
    expect(bonusName('long-range:far-hit')).toBeTruthy();
    expect(bonusColor('long-range:far-hit', '#fff')).toBe('#7fd1ff');
  });

  it('pays for a hit from far away, and only that', () => {
    const { detect, points } = longRange.bonuses![0];
    expect(points).toBe(150);
    expect(detect(hit(FAR))).toBe(true);
    expect(detect(hit(FAR - 1))).toBe(false);
    expect(detect(hit(FAR + 300, true))).toBe(false);
  });
});
