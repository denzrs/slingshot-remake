import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LookPainter } from '../../src/render/looks';
import type { PlanetSprite } from '../../src/render/planet-common';
import { planetSprite, registerPlanetStyle, registeredPlanetStyleArts, unregisterPlanetStyleArt } from '../../src/render/planet-style-art';
import type { Planet } from '../../src/sim/physics';
import { fallbackStyle } from '../../src/sim/planet-styles';

const text = { de: 'Glas', en: 'Glass' };
const rules = { id: 'test:glass' as const, name: text, hint: text, tints: ['#aaddee'], weight: 0 };

/** A painter that only records what it is asked to draw. */
function recorder() {
  const asked: Planet[] = [];
  const drawn: (Planet | undefined)[] = [];
  const painter = {
    id: 'classic',
    planet(p: Planet): PlanetSprite {
      asked.push(p);
      return { size: 40, draw: (_c, _x, _y, _s, _t, planet) => void drawn.push(planet) };
    },
  } as unknown as LookPainter;
  return { painter, asked, drawn };
}

const planet = (style: Planet['style']): Planet => ({ x: 10, y: 20, radius: 20, mass: 1, seed: 5, style, tint: '#aaddee' });

afterEach(() => {
  for (const { id } of registeredPlanetStyleArts()) unregisterPlanetStyleArt(id);
  vi.unstubAllGlobals();
});

describe('the sprite of a planet', () => {
  it('is the painter\'s own for a style of the game, untouched', () => {
    const { painter, asked } = recorder();
    const p = planet('lava');
    planetSprite(painter, p, 2);
    expect(asked).toEqual([p]);
    expect(asked[0]).toBe(p);
  });

  it('draws a style this build does not have as a plain world, and never gives the painter the unknown name', () => {
    const { painter, asked, drawn } = recorder();
    const sprite = planetSprite(painter, planet('gone:style'), 2);
    expect(asked[0].style).toBe(fallbackStyle('gone:style'));
    const live = planet('gone:style');
    sprite.draw({} as CanvasRenderingContext2D, 0, 0, 2, 0, live);
    expect(drawn[0]?.style).toBe(fallbackStyle('gone:style'));
    // The live planet is not changed.
    expect(live.style).toBe('gone:style');
  });

  it('is drawn like the style it names, for a registered style without a picture of its own', () => {
    expect(registerPlanetStyle({ ...rules, art: { like: 'crystal' } })).toEqual([]);
    const { painter, asked } = recorder();
    planetSprite(painter, planet('test:glass'), 2);
    expect(asked[0].style).toBe('crystal');
    expect(asked[0].tint).toBe('#aaddee');
  });

  it('lays the picture of its own over it, once, and stamps it each frame', () => {
    const calls: string[] = [];
    const context = { setTransform: () => {}, beginPath: () => {}, arc: () => {}, clip: () => calls.push('clip'), clearRect: () => {}, drawImage: () => calls.push('stamp') };
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
    const paint = vi.fn(() => void calls.push('paint'));
    expect(registerPlanetStyle({ ...rules, art: { like: 'ice', paint } })).toEqual([]);
    const { painter, drawn } = recorder();
    const sprite = planetSprite(painter, planet('test:glass'), 2);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(paint.mock.calls[0]).toMatchObject([context, { radius: 20, seed: 5, tint: '#aaddee', look: 'classic', ps: 2 }]);
    expect(calls).toEqual(['clip', 'paint']);
    sprite.draw(context as unknown as CanvasRenderingContext2D, 0, 0, 2, 0, planet('test:glass'));
    sprite.draw(context as unknown as CanvasRenderingContext2D, 0, 0, 2, 0, planet('test:glass'));
    expect(paint).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === 'stamp')).toHaveLength(2);
    expect(drawn.every((p) => p?.style === 'ice')).toBe(true);
  });

  it('survives a picture that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = { setTransform: () => {}, beginPath: () => {}, arc: () => {}, clip: () => {}, clearRect: () => {}, drawImage: () => {} };
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
    registerPlanetStyle({ ...rules, art: { like: 'ice', paint: () => { throw new Error('no'); } } });
    const { painter } = recorder();
    expect(() => planetSprite(painter, planet('test:glass'), 2).draw(context as unknown as CanvasRenderingContext2D, 0, 0, 2, 0)).not.toThrow();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('registering a style', () => {
  it('says what is wrong', () => {
    const problems = (change: object) => registerPlanetStyle({ ...rules, art: { like: 'ice' }, ...change } as never);
    expect(problems({ name: { de: '', en: 'x' } }).join()).toMatch(/name in both languages/);
    expect(problems({ hint: { de: 'x', en: '' } }).join()).toMatch(/hint in both languages/);
    expect(problems({ art: undefined }).join()).toMatch(/art/);
    expect(problems({ art: { like: 'star' } }).join()).toMatch(/art\.like/);
    expect(problems({ art: { like: 'ice', paint: 3 } }).join()).toMatch(/art\.paint/);
    expect(problems({ art: { like: 'ice', reach: 9 } }).join()).toMatch(/art\.reach/);
    expect(problems({ id: 'glass' }).join()).toMatch(/not well formed/);
    expect(registeredPlanetStyleArts()).toEqual([]);
    expect(problems({})).toEqual([]);
    expect(problems({}).join()).toMatch(/taken/);
  });
});
