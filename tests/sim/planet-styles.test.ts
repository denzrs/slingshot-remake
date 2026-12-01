import { afterEach, describe, expect, it } from 'vitest';
import { SOLAR } from '../../src/sim/config';
import { planetDurability, type Planet } from '../../src/sim/physics';
import {
  builtinStyle, EXTRA_SUN_SEED, extraSunSeed, fallbackStyle, planetStyleDefinition, registerPlanetStyle, registerSunGeneration, registeredPlanetStyles,
  sunKindOfSeed, unregisterPlanetStyle, unregisterSunGeneration, type PlanetStyleDefinition,
} from '../../src/sim/planet-styles';
import { generateWorld, layoutWorld, PLANET_TINTS } from '../../src/sim/world';

const OPTIONS = { players: 2, maxPlanets: 6, blackHole: false };
const SOLAR_OPTIONS = { players: 3, maxPlanets: 5, blackHole: false, solar: true };

const glass: PlanetStyleDefinition = { id: 'test:glass', tints: ['#aaddee', '#bbccff'], weight: 0.6, density: { min: 2, max: 3 }, durability: 3 };

afterEach(() => {
  for (const id of registeredPlanetStyles()) unregisterPlanetStyle(id);
  unregisterSunGeneration('test:violet');
});

const seeds = Array.from({ length: 40 }, (_, i) => 1000 + i * 37);

describe('worlds that ask for nothing', () => {
  it('are the same with a style registered, with an empty ask, and without one', () => {
    const plain = seeds.map((seed) => JSON.stringify([generateWorld(seed, OPTIONS), generateWorld(seed, SOLAR_OPTIONS)]));
    expect(registerPlanetStyle(glass)).toBe(true);
    expect(registerSunGeneration({ id: 'test:violet', weight: 1 })).toBe(true);
    expect(seeds.map((seed) => JSON.stringify([generateWorld(seed, OPTIONS), generateWorld(seed, SOLAR_OPTIONS)]))).toEqual(plain);
    const empty = { worldStyles: { planets: [], suns: [] } };
    expect(seeds.map((seed) => JSON.stringify([generateWorld(seed, { ...OPTIONS, ...empty }), generateWorld(seed, { ...SOLAR_OPTIONS, ...empty })]))).toEqual(plain);
  });

  it('ignore a name that is not registered', () => {
    const plain = JSON.stringify(generateWorld(9, OPTIONS));
    expect(JSON.stringify(generateWorld(9, { ...OPTIONS, worldStyles: { planets: ['test:nothing'], suns: ['test:nothing'] } }))).toBe(plain);
  });
});

describe('worlds that ask for a style', () => {
  const asked = { worldStyles: { planets: ['test:glass'] } };

  it('keep every planet where it was and change only some dresses', () => {
    registerPlanetStyle(glass);
    let changed = 0;
    for (const seed of seeds) {
      const before = generateWorld(seed, OPTIONS);
      const after = generateWorld(seed, { ...OPTIONS, ...asked });
      expect(after.planets.map((p) => [p.x, p.y, p.radius, p.seed])).toEqual(before.planets.map((p) => [p.x, p.y, p.radius, p.seed]));
      expect(after.ships).toEqual(before.ships);
      after.planets.forEach((p, i) => {
        if (p.style === 'test:glass') {
          changed++;
          expect(glass.tints).toContain(p.tint);
        } else expect(p).toEqual(before.planets[i]);
      });
    }
    // Some, not all: a weight of 0.6 over 40 worlds of a few planets.
    const total = seeds.length * 4;
    expect(changed).toBeGreaterThan(total * 0.2);
    expect(changed).toBeLessThan(total);
  });

  it('is deterministic and stays plain data', () => {
    registerPlanetStyle(glass);
    const a = generateWorld(77, { ...OPTIONS, ...asked });
    expect(JSON.stringify(generateWorld(77, { ...OPTIONS, ...asked }))).toBe(JSON.stringify(a));
    expect(structuredClone(a)).toEqual(a);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  });

  it('is never drawn when its weight is 0, whatever the ask', () => {
    registerPlanetStyle({ ...glass, weight: 0 });
    for (const seed of seeds) expect(generateWorld(seed, { ...OPTIONS, ...asked }).planets.every((p) => p.style !== 'test:glass')).toBe(true);
  });

  it('honours where it may turn up', () => {
    registerPlanetStyle({ ...glass, weight: 1, from: ['gas'] });
    for (const seed of seeds) {
      const before = generateWorld(seed, OPTIONS);
      const after = generateWorld(seed, { ...OPTIONS, ...asked });
      after.planets.forEach((p, i) => expect(p.style === 'test:glass').toBe(before.planets[i].style === 'gas'));
    }
    unregisterPlanetStyle('test:glass');
    registerPlanetStyle({ ...glass, weight: 1, radius: { min: 40 } });
    for (const seed of seeds) for (const p of generateWorld(seed, { ...OPTIONS, ...asked }).planets) expect(p.style === 'test:glass').toBe(p.radius >= 40);
    unregisterPlanetStyle('test:glass');
    registerPlanetStyle({ ...glass, weight: 1, solar: false });
    expect(generateWorld(5, { ...SOLAR_OPTIONS, ...asked }).planets.some((p) => p.style === 'test:glass')).toBe(false);
    expect(generateWorld(5, { ...OPTIONS, ...asked }).planets.every((p) => p.style === 'test:glass')).toBe(true);
  });

  it('gives its planets its density and toughness, in a Solar System too', () => {
    registerPlanetStyle({ ...glass, weight: 1 });
    for (const [options, heavy] of [[OPTIONS, 1], [SOLAR_OPTIONS, SOLAR.PLANET_HEAVY]] as const) {
      const planets = generateWorld(5, { ...options, ...asked }).planets.filter((p) => !p.sun);
      expect(planets.length).toBeGreaterThan(0);
      for (const p of planets) {
        expect(p.style).toBe('test:glass');
        const density = p.mass / (p.radius ** 3 * heavy);
        expect(density).toBeGreaterThanOrEqual(2 - 1e-9);
        expect(density).toBeLessThanOrEqual(3 + 1e-9);
        expect(p.tough).toBe(3);
        expect(planetDurability(p)).toBe(Math.max(2, Math.ceil((p.radius / 12) * 3)));
      }
    }
  });

  it('keeps a planet of the game\'s own as hard as ever', () => {
    expect(planetDurability({ radius: 30 })).toBe(3);
    expect(planetDurability({ radius: 30, tough: undefined })).toBe(3);
  });
});

describe('a planet placed by hand', () => {
  it('may be of a style of an extension, and of an unknown one', () => {
    registerPlanetStyle({ ...glass, weight: 0 });
    const world = layoutWorld({ planets: [{ x: 300, y: 300, radius: 30, style: 'test:glass' }, { x: 600, y: 300, radius: 30, style: 'gone:missing' }, { x: 900, y: 300, radius: 30, density: 1 }], ships: [{ x: 100, y: 100 }] });
    const [own, unknown, plain] = world.planets;
    expect(own.style).toBe('test:glass');
    expect(glass.tints).toContain(own.tint);
    expect(own.mass).toBeCloseTo(2.5 * 30 ** 3);
    expect(own.tough).toBe(3);
    expect(unknown.style).toBe('gone:missing');
    expect(PLANET_TINTS[fallbackStyle('gone:missing')]).toContain(unknown.tint);
    expect(plain.tough).toBeUndefined();
  });

  it('keeps a density somebody gave', () => {
    registerPlanetStyle({ ...glass, weight: 0 });
    const [p] = layoutWorld({ planets: [{ x: 300, y: 300, radius: 30, style: 'test:glass', density: 1.2 }], ships: [{ x: 100, y: 100 }] }).planets;
    expect(p.mass).toBeCloseTo(1.2 * 30 ** 3);
  });
});

describe('registering', () => {
  it('refuses a name that is not well formed, a taken one and numbers that make no sense', () => {
    expect(registerPlanetStyle({ ...glass, id: 'glass' as never })).toBe(false);
    expect(registerPlanetStyle({ ...glass, id: 'Test:Glass' as never })).toBe(false);
    expect(registerPlanetStyle({ ...glass, tints: [] })).toBe(false);
    expect(registerPlanetStyle({ ...glass, tints: ['red'] })).toBe(false);
    expect(registerPlanetStyle({ ...glass, weight: 2 })).toBe(false);
    expect(registerPlanetStyle({ ...glass, weight: -1 })).toBe(false);
    expect(registerPlanetStyle({ ...glass, density: { min: 3, max: 2 } })).toBe(false);
    expect(registerPlanetStyle({ ...glass, durability: 0 })).toBe(false);
    expect(registerPlanetStyle(glass)).toBe(true);
    expect(registerPlanetStyle(glass)).toBe(false);
    expect(planetStyleDefinition('test:glass')?.tints).toEqual(glass.tints);
  });

  it('copies what it is given', () => {
    const tints = ['#aaddee'];
    registerPlanetStyle({ ...glass, tints });
    tints.push('#000000');
    expect(planetStyleDefinition('test:glass')?.tints).toEqual(['#aaddee']);
  });
});

describe('a style this build does not have', () => {
  it('stands in as a plain world of the game, the same one every time', () => {
    const plain = ['rocky', 'ice', 'desert', 'gas', 'iron', 'ocean'];
    const names = Array.from({ length: 30 }, (_, i) => `gone:style-${i}`);
    for (const name of names) {
      expect(plain).toContain(fallbackStyle(name));
      expect(fallbackStyle(name)).toBe(fallbackStyle(name));
      expect(builtinStyle(name as Planet['style'])).toBe(fallbackStyle(name));
    }
    expect(new Set(names.map(fallbackStyle)).size).toBeGreaterThan(2);
    expect(builtinStyle('lava')).toBe('lava');
  });
});

describe('suns', () => {
  it('get a seed that names the kind when the match asks, and keep their own low bits', () => {
    registerSunGeneration({ id: 'test:violet', weight: 1 });
    const plain = generateWorld(3, SOLAR_OPTIONS).planets[0];
    const sun = generateWorld(3, { ...SOLAR_OPTIONS, worldStyles: { suns: ['test:violet'] } }).planets[0];
    expect(plain.seed).toBeLessThan(EXTRA_SUN_SEED);
    expect(sun.seed).toBe(extraSunSeed('test:violet', plain.seed));
    expect(sun.seed & 0xfffff).toBe(plain.seed & 0xfffff);
    expect(sunKindOfSeed(sun.seed)).toBe('test:violet');
    expect(sunKindOfSeed(plain.seed)).toBeUndefined();
    // Everything else about the world is the same.
    const a = generateWorld(3, SOLAR_OPTIONS);
    const b = generateWorld(3, { ...SOLAR_OPTIONS, worldStyles: { suns: ['test:violet'] } });
    expect(b.planets.slice(1)).toEqual(a.planets.slice(1));
    expect(b.ships).toEqual(a.ships);
  });

  it('are the game\'s own with weight 0, and an open field has none to change', () => {
    registerSunGeneration({ id: 'test:violet', weight: 0 });
    expect(generateWorld(3, { ...SOLAR_OPTIONS, worldStyles: { suns: ['test:violet'] } }).planets[0].seed).toBeLessThan(EXTRA_SUN_SEED);
    expect(JSON.stringify(generateWorld(3, { ...OPTIONS, worldStyles: { suns: ['test:violet'] } }))).toBe(JSON.stringify(generateWorld(3, OPTIONS)));
  });

  it('refuse two names that read the same in a seed, and bad numbers', () => {
    expect(registerSunGeneration({ id: 'test:violet', weight: 2 })).toBe(false);
    expect(registerSunGeneration({ id: 'violet', weight: 0.5 })).toBe(false);
    expect(registerSunGeneration({ id: 'test:violet', weight: 0.5 })).toBe(true);
    expect(registerSunGeneration({ id: 'test:violet', weight: 0.5 })).toBe(false);
  });
});
