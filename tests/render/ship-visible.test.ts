import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatch } from '../../src/game';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';

vi.mock('../../src/render/layout', async (original) => ({
  ...(await original<typeof import('../../src/render/layout')>()),
  safeArea: () => ({ top: 0, bottom: 0 }),
  touchScale: () => 1,
  applyUpright: () => undefined,
}));

const { Renderer } = await import('../../src/render/renderer');

afterEach(() => vi.unstubAllGlobals());

const seats: Seat[] = ['human', 'easy', 'easy', 'off', 'off', 'off'];

/** A renderer whose painter only records which ships it was asked to draw (the ship's colour says which). */
function drawnShips(hide: readonly number[]): { ships: string[]; selections: number } {
  vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('document', { documentElement: { style: { setProperty: () => {} } } });
  const ctx = new Proxy({} as CanvasRenderingContext2D, { get: () => () => {}, set: () => true });
  const canvas = { width: 1280, height: 800, style: {}, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const renderer = new Renderer(canvas, () => ({ width: 1280, height: 800 }));
  const ships: string[] = [];
  let selections = 0;
  (renderer as unknown as { painter: unknown }).painter = new Proxy({}, {
    get: (_, name) => {
      if (name === 'ship') return (_c: unknown, color: string) => ships.push(color);
      if (name === 'selection') return () => selections++;
      return () => {};
    },
  });
  const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats, menuBackground: false }, { seats, seed: 3 });
  match.shipVisible = (id: number) => !hide.includes(id);
  (renderer as unknown as { drawShips(m: typeof match, s: ReturnType<typeof match.scene>, numbers: boolean): void }).drawShips(match, match.scene(), false);
  return { ships, selections };
}

describe('a ship the match does not show', () => {
  it('is on by default: every ship of the world is drawn, as before', () => {
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats }, { seats, seed: 3 });
    expect([0, 1, 2].map((id) => match.shipVisible(id))).toEqual([true, true, true]);
    expect(drawnShips([]).ships).toHaveLength(3);
  });

  it('is left out of the picture, the others stay', () => {
    expect(drawnShips([1]).ships).toHaveLength(2);
    expect(drawnShips([0, 1, 2]).ships).toHaveLength(0);
  });

  it('takes what is drawn round it along: no selection ring for a ship that is not shown', () => {
    const shown = drawnShips([]);
    expect(shown.selections).toBe(1);
    expect(drawnShips([0, 1, 2]).selections).toBe(0);
  });
});
