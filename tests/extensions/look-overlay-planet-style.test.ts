import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineExtension, PLANET_TINTS, setLookOverlay, type LookOverlay } from '../../src/extensions/api';
import { ExtensionHost, problemsWith } from '../../src/extensions';
import { painterFor, type LookPainter } from '../../src/render/looks';
import { classic } from '../../src/render/looks/classic';
import { forged } from '../../src/render/looks/forged';
import { forgedPlanetTraits } from '../../src/render/looks/forged-planet';
import { holo } from '../../src/render/looks/holo';
import type { PlanetSprite } from '../../src/render/planet-common';
import { planetSprite, registerPlanetStyle, registeredPlanetStyleArts, unregisterPlanetStyleArt } from '../../src/render/planet-style-art';
import { planetDurability, type Planet } from '../../src/sim/physics';
import { isLocked, lockFace } from '../../src/sim/world';
import type { App } from '../../src/ui/screens';

const built = { classic, forged, holo } as const;
const looks = Object.keys(built) as (keyof typeof built)[];

const seedWhere = (fits: (seed: number) => boolean): number => {
  for (let seed = 1; ; seed++) if (fits(seed)) return seed;
};

const rock = (seed = 7): Planet => ({ x: 300, y: 200, radius: 31, mass: 5000, seed, style: 'rocky', tint: '#c9a77c', tough: 1.5 });

/** An extension that lays an overlay on from `start`, and takes it away on request: how an extension would hold one. */
function install(overlay: LookOverlay) {
  const extension = defineExtension({
    id: 'my-ext',
    title: { de: 'Meine', en: 'Mine' },
    description: { de: 'x', en: 'x' },
    start: () => setLookOverlay(overlay),
  });
  expect(problemsWith(extension)).toEqual([]);
  new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
}

/** What a look is asked for and what it is handed to draw: the real painters, with their `planet` replaced by a recorder. */
function watch(look: keyof typeof built) {
  const asked: Planet[] = [];
  const drawn: (Planet | undefined)[] = [];
  const instability: Planet[] = [];
  vi.spyOn(built[look], 'planet').mockImplementation((p: Planet): PlanetSprite => {
    asked.push(p);
    return { size: 40, draw: (_c, _x, _y, _s, _t, planet) => void drawn.push(planet) };
  });
  vi.spyOn(built[look], 'planetInstability').mockImplementation((_ctx, planet) => void instability.push(planet));
  return { asked, drawn, instability };
}

const context = { drawImage: () => undefined } as unknown as CanvasRenderingContext2D;
/** Makes the sprite as the renderer does, and stamps it once as the live planet. */
function stamp(look: keyof typeof built, planet: Planet): PlanetSprite {
  const sprite = planetSprite(painterFor(look), planet, 2);
  sprite.draw(context, planet.x, planet.y, 2, 0, planet);
  return sprite;
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  setLookOverlay(null);
  for (const { id } of registeredPlanetStyleArts()) unregisterPlanetStyleArt(id);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(looks)('an overlay that names the style of a planet, in the %s look', (look) => {
  it('draws a rocky planet as the style named, with that style\'s own tint, over the same place, size and seed', () => {
    install({ planetStyle: () => 'ice' });
    const { asked, drawn } = watch(look);
    const planet = rock();
    stamp(look, planet);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ style: 'ice', seed: 7, radius: 31, x: 300, y: 200, mass: 5000 });
    expect(PLANET_TINTS.ice).toContain(asked[0].tint);
    // The look reads the live planet when it draws, so that shows the style as well.
    expect(drawn[0]).toMatchObject({ style: 'ice', tint: asked[0].tint, seed: 7 });
    // The tint depends on the seed alone.
    stamp(look, rock());
    expect(asked[1].tint).toBe(asked[0].tint);
  });

  it('leaves the planet in the world as it was: its style, tint, density and toughness', () => {
    install({ planetStyle: () => 'lava' });
    watch(look);
    const planet = rock();
    const before = { ...planet };
    stamp(look, planet);
    expect(planet).toEqual(before);
    expect(planet.style).toBe('rocky');
    expect(planet.mass / planet.radius ** 3).toBe(before.mass / before.radius ** 3);
    expect(planet.tough).toBe(1.5);
    expect(planetDurability(planet)).toBe(planetDurability(before));
  });

  it('gives a seed that locks an ice or lava world its locked variant', () => {
    const ice = seedWhere((seed) => isLocked({ seed, style: 'ice' }) && !isLocked({ seed, style: 'rocky' }));
    install({ planetStyle: ({ seed }) => (seed === ice ? 'ice' : 'lava') });
    const { asked } = watch(look);
    stamp(look, rock(ice));
    expect(asked[0].style).toBe('ice');
    expect(isLocked(asked[0])).toBe(true);
    expect(['molten', 'sea', 'rock']).toContain(lockFace(asked[0]));
    if (look === 'forged') expect(forgedPlanetTraits(asked[0]).locked).toBe(true);
    // The same seed, asked for on any device that asks for the same style, gives the same world.
    expect(lockFace(asked[0])).toBe(lockFace({ seed: ice, style: 'ice' }));

    const lava = seedWhere((seed) => isLocked({ seed, style: 'lava' }));
    install({ planetStyle: () => 'lava' });
    stamp(look, rock(lava));
    expect(lockFace(asked[1])).toBe('molten');
    if (look === 'forged') expect(forgedPlanetTraits(asked[1]).locked).toBe(true);
  });

  it('keeps the planet as it is for null, a name the game does not draw, or anything that is not a name', () => {
    for (const answer of [null, undefined, 'my-ext:glass', 'nope', 'star', '__proto__', 'constructor', '', 7, {}, ['ice']]) {
      install({ planetStyle: () => answer as never });
      const { asked, drawn } = watch(look);
      const planet = rock();
      stamp(look, planet);
      expect(asked[0], String(answer)).toBe(planet);
      expect(drawn[0], String(answer)).toBe(planet);
      vi.restoreAllMocks();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
    }
  });

  it('keeps the planet as it is when the overlay throws, names it once and takes the overlay away', () => {
    install({
      planetStyle: () => {
        throw new Error('boom');
      },
    });
    const { asked } = watch(look);
    const planet = rock();
    const sprite = stamp(look, planet);
    sprite.draw(context, 0, 0, 2, 0, planet);
    stamp(look, rock(8));
    expect(asked.every((p) => p.style === 'rocky')).toBe(true);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(painterFor(look)).toBe(built[look]);
  });

  it('draws the original again when the overlay is taken away', () => {
    install({ planetStyle: () => 'ice' });
    const { asked, drawn } = watch(look);
    const planet = rock();
    stamp(look, planet);
    expect(drawn[0]?.style).toBe('ice');
    setLookOverlay(null);
    expect(painterFor(look)).toBe(built[look]);
    expect(planetSprite(painterFor(look), planet, 2)).toBeDefined();
    expect(asked.at(-1)).toBe(planet);
  });

  it('draws the planets anew when the answer changes, and not before', () => {
    let style: 'ice' | 'ocean' = 'ice';
    install({ planetStyle: () => style });
    const { asked, drawn } = watch(look);
    const planet = rock();
    const sprite = stamp(look, planet);
    sprite.draw(context, planet.x, planet.y, 2, 1, planet);
    expect(asked.map((p) => p.style)).toEqual(['ice']);
    style = 'ocean';
    sprite.draw(context, planet.x, planet.y, 2, 2, planet);
    expect(asked.map((p) => p.style)).toEqual(['ice', 'ocean']);
    expect(drawn.at(-1)?.style).toBe('ocean');
    expect(PLANET_TINTS.ocean).toContain(drawn.at(-1)?.tint);
  });

  it('hands the instability glow the style shown', () => {
    install({ planetStyle: () => 'ice' });
    const { instability } = watch(look);
    const planet = { ...rock(), fractures: [0.3] };
    painterFor(look).planetInstability(context, planet, 1);
    expect(instability[0]).toMatchObject({ style: 'ice', x: 300, y: 200, fractures: [0.3] });
    expect(planet.style).toBe('rocky');
  });

  it('hands the overlay\'s own planet part the style shown', () => {
    const layer = { setTransform: () => undefined, save: () => undefined, restore: () => undefined, drawImage: () => undefined };
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => layer }) });
    const seen: unknown[] = [];
    install({ planetStyle: () => 'desert', planet: (_c, planet) => void seen.push({ ...planet }) });
    watch(look);
    const planet = rock();
    stamp(look, planet);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ style: 'desert', radius: 31, seed: 7 });
    expect(PLANET_TINTS.desert).toContain((seen[0] as { tint: string }).tint);
  });

  it('asks about the style the look would draw a world of an extension as', () => {
    const text = { de: 'Glas', en: 'Glass' };
    expect(registerPlanetStyle({ id: 'my-ext:glass', name: text, hint: text, tints: ['#aaddee'], weight: 0, art: { like: 'crystal' } })).toEqual([]);
    const questions: string[] = [];
    install({ planetStyle: ({ style }) => (questions.push(style), 'ocean') });
    const { asked } = watch(look);
    stamp(look, { ...rock(), style: 'my-ext:glass' });
    expect(questions[0]).toBe('crystal');
    expect(asked[0].style).toBe('ocean');
  });
});

describe('an overlay that does not name styles', () => {
  it('leaves every planet and the instability glow to the look, with nothing added to a frame', () => {
    const base: LookPainter = painterFor('classic');
    install({ planet: () => undefined });
    const painter = painterFor('classic');
    expect(painter).not.toBe(base);
    expect(painter.planetInstability).toBe(classic.planetInstability);
    const { asked } = watch('classic');
    const planet = rock();
    stamp('classic', planet);
    expect(asked[0]).toBe(planet);
  });
});
