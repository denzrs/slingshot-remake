import { afterEach, describe, expect, it } from 'vitest';
import { registerSunKind, registeredSunKinds, SUN_KINDS, sunBeat, sunHeat, sunKind, towardsGiant, unregisterSunKind } from '../../src/render/sun-kinds';
import { extraSunSeed } from '../../src/sim/planet-styles';

describe('sun kinds', () => {
  it('picks a kind from the seed alone, every kind turning up, a yellow sun most often', () => {
    const counts = new Map<string, number>();
    for (let seed = 0; seed < 20_000; seed++) {
      const id = sunKind({ seed: seed * 7919 }).id;
      expect(sunKind({ seed: seed * 7919 }).id).toBe(id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const id of SUN_KINDS) expect(counts.get(id) ?? 0).toBeGreaterThan(1000);
    expect(Math.max(...counts.values())).toBe(counts.get('yellow'));
  });

  it('turns every kind into the same red giant', () => {
    const yellow = sunKind({ seed: [...Array(200).keys()].find((s) => sunKind({ seed: s }).id === 'yellow')! });
    for (const id of SUN_KINDS) {
      const seed = [...Array(2000).keys()].find((s) => sunKind({ seed: s }).id === id)!;
      const giant = towardsGiant(sunKind({ seed }), 1);
      expect(giant.ramp).toEqual(yellow.ramp);
      expect(giant.glows).toEqual(yellow.glows);
    }
  });

  it('runs the ramp from its coolest colour to its hottest', () => {
    const kind = sunKind({ seed: 1 });
    expect(sunHeat(kind, -1)).toEqual([...kind.ramp[0]]);
    expect(sunHeat(kind, 2)).toEqual([...kind.ramp[4]]);
  });

  it('keeps a steady star steady, and lets a pulsing one breathe and a red dwarf flare', () => {
    const seedOf = (id: string): number => [...Array(2000).keys()].find((s) => sunKind({ seed: s }).id === id)!;
    const over = (id: string) => Array.from({ length: 400 }, (_, i) => sunBeat(sunKind({ seed: seedOf(id) }), seedOf(id), i * 0.05));
    for (const beat of over('yellow')) expect(beat).toEqual({ glow: 1, flare: 0 });
    const glows = over('pulsing').map((b) => b.glow);
    expect(Math.max(...glows) - Math.min(...glows)).toBeGreaterThan(0.4);
    expect(Math.max(...over('red').map((b) => b.flare))).toBeGreaterThan(0.3);
  });
});

describe('kinds of extensions', () => {
  const violet = { id: 'test:violet' as const, name: { de: 'Violett', en: 'Violet' }, hint: { de: 'Heiß', en: 'Hot' } };
  afterEach(() => unregisterSunKind('test:violet'));

  it('read from a sun\'s seed, wherever only the seed is known, and leave the game\'s own as they were', () => {
    const before = Array.from({ length: 300 }, (_, i) => sunKind({ seed: i * 7919 }).id);
    expect(registerSunKind({ ...violet, from: 'blue', weight: 1, holo: '#c49aff', beat: 'pulsing' })).toEqual([]);
    expect(Array.from({ length: 300 }, (_, i) => sunKind({ seed: i * 7919 }).id)).toEqual(before);
    const kind = sunKind({ seed: extraSunSeed('test:violet', 12345) });
    expect(kind.id).toBe('test:violet');
    expect(kind.holo).toBe('#c49aff');
    // Whatever it does not change is the kind it is built on.
    expect(kind.ramp).toEqual(sunKind({ seed: [...Array(2000).keys()].find((s) => sunKind({ seed: s }).id === 'blue')! }).ramp);
    expect(registeredSunKinds().map((k) => k.kind.id)).toEqual(['test:violet']);
  });

  it('beat as they say, and swell into a red giant like the rest', () => {
    registerSunKind({ ...violet, from: 'blue', beat: 'pulsing' });
    const kind = sunKind({ seed: extraSunSeed('test:violet', 1) });
    const glow = Array.from({ length: 200 }, (_, i) => sunBeat(kind, 1, i * 0.05).glow);
    expect(Math.max(...glow) - Math.min(...glow)).toBeGreaterThan(0.3);
    expect(towardsGiant(kind, 1).ramp).toEqual(towardsGiant(sunKind({ seed: [...Array(2000).keys()].find((s) => sunKind({ seed: s }).id === 'blue')! }), 1).ramp);
    unregisterSunKind('test:violet');
    registerSunKind({ ...violet, from: 'red', beat: 'steady' });
    expect(sunBeat(sunKind({ seed: extraSunSeed('test:violet', 1) }), 1, 3)).toEqual({ glow: 1, flare: 0 });
  });

  it('read as a kind of the game\'s, the same one each time, when this build does not have them', () => {
    const seed = extraSunSeed('gone:kind', 4242);
    const id = sunKind({ seed }).id;
    expect(SUN_KINDS).toContain(id);
    expect(sunKind({ seed }).id).toBe(id);
  });

  it('say what is wrong', () => {
    const wrong = (change: object) => registerSunKind({ ...violet, ...change } as never).join();
    expect(wrong({ name: { de: '', en: 'x' } })).toMatch(/name/);
    expect(wrong({ from: 'green' })).toMatch(/from/);
    expect(wrong({ ramp: [[0, 0, 0]] })).toMatch(/ramp/);
    expect(wrong({ glows: [['#fff', '#fff']] })).toMatch(/glows/);
    expect(wrong({ wash: '1 2 3' })).toMatch(/wash/);
    expect(wrong({ beat: 'wild' })).toMatch(/beat/);
    expect(wrong({ weight: 3 })).toMatch(/weight/);
    expect(registeredSunKinds()).toEqual([]);
  });
});
