import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatch } from '../../src/game';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { Hud } from '../../src/render/hud';
import { HUD_TOP, hudField, hudInsets, hudScale } from '../../src/render/layout';
import type { View } from '../../src/render/backdrop';

vi.mock('../../src/render/layout', async (original) => ({
  ...(await original<typeof import('../../src/render/layout')>()),
  safeArea: () => ({ top: 0, bottom: 0 }),
  touchScale: () => 1,
  applyUpright: () => undefined,
}));

const { Renderer } = await import('../../src/render/renderer');

afterEach(() => vi.unstubAllGlobals());

const view = (over: Partial<View> = {}): View => ({ cssWidth: 1440, cssHeight: 900, scale: 1, offsetX: 80, offsetY: 50, dpr: 1, ...over });

describe('the margins of the HUD', () => {
  it('start the top row where the round label stands, and reach in from the right as far as the recording mark', () => {
    const v = view();
    const k = hudScale(v.scale, false);
    const field = hudField(v);
    const { top, right } = hudInsets(v, false);
    expect(top).toBeCloseTo(field.y + HUD_TOP.rowTop * k);
    // The field is 1280 wide, 80 in from each side: the mark reaches 66 units in from the field's edge.
    expect(right).toBeCloseTo(v.cssWidth - (field.x + field.w) + HUD_TOP.recReach * k);
    expect(right).toBeCloseTo(80 + 66);
  });

  it('follow the HUD\'s own unit: smaller field, smaller margin, with the floor of a touch screen', () => {
    const small = view({ scale: 0.4 });
    expect(hudScale(small.scale, false)).toBe(0.72);
    expect(hudScale(small.scale, true)).toBe(0.95);
    const touch = hudInsets(small, true);
    const mouse = hudInsets(small, false);
    expect(touch.top - small.offsetY).toBeCloseTo(18 * 0.95);
    expect(mouse.top - small.offsetY).toBeCloseTo(18 * 0.72);
  });

  it('use the stage held upright on a phone, the whole width', () => {
    const v = view({ cssWidth: 390, cssHeight: 844, scale: 0.3, stage: { x: 0, y: 47, w: 390, h: 700 }, rotated: true });
    const { top, right } = hudInsets(v, true);
    expect(top).toBeCloseTo(47 + 18 * 0.95);
    expect(right).toBeCloseTo(66 * 0.95);
  });

  it('are what the HUD draws with: the recording mark stands exactly at the reach it announces', () => {
    const arcs: number[][] = [];
    const ctx = new Proxy({} as CanvasRenderingContext2D, {
      get: (_, prop) => {
        if (prop === 'measureText') return (text: string) => ({ width: (text?.length ?? 1) * 8 });
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop: () => {} });
        if (prop === 'arc') return (...args: number[]) => arcs.push(args);
        return () => {};
      },
      set: () => true,
    });
    const seats = ['human', 'medium', 'medium'] as const;
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats: [...seats], menuBackground: false }, { seats: [...seats], seed: 7 });
    const v = view();
    const opts = { touch: false, fullScreen: false, recording: true, keyHints: true, aimCardDodge: false, seatNumbers: false, hud: true };
    new Hud(ctx).draw(match, v, opts, 1, () => ({ x: 100, y: 100 }));
    const rec = arcs.find((a) => a[3] === 0 && a[4] === Math.PI * 2 && Math.abs(a[2] - 5 * hudScale(v.scale, false)) < 1e-9)!;
    expect(rec).toBeDefined();
    const k = hudScale(v.scale, false);
    // The dot's left edge is the mark's outer edge; `recReach` leaves a little room beyond it.
    const dotLeftFromScreenRight = v.cssWidth - (rec[0] - 5 * k);
    expect(dotLeftFromScreenRight).toBeLessThanOrEqual(hudInsets(v, false).right);
    expect(hudInsets(v, false).right - dotLeftFromScreenRight).toBeLessThan(2 * k);
    expect(rec[1]).toBeCloseTo(hudField(v).y + HUD_TOP.recY * k);
  });
});

describe('the margins on the page', () => {
  function rendererWithRoot() {
    const set = vi.fn();
    vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('document', { documentElement: { style: { setProperty: set } } });
    const canvas = { width: 1440, height: 900, style: {}, getContext: () => ({}) } as unknown as HTMLCanvasElement;
    const renderer = new Renderer(canvas, () => ({ width: 1440, height: 900 }));
    const publish = (v: View, touch = false) => (renderer as unknown as { publishHudInsets(v: View, touch: boolean): void }).publishHudInsets(v, touch);
    return { set, publish };
  }

  it('are set on the root as CSS variables, from the numbers the HUD uses', () => {
    const { set, publish } = rendererWithRoot();
    const v = view();
    publish(v);
    const { top, right } = hudInsets(v, false);
    expect(set).toHaveBeenCalledWith('--hud-inset-top', `${top}px`);
    expect(set).toHaveBeenCalledWith('--hud-inset-right', `${right}px`);
  });

  it('are written when they change and not again every frame', () => {
    const { set, publish } = rendererWithRoot();
    publish(view());
    publish(view());
    expect(set).toHaveBeenCalledTimes(2);
    publish(view({ cssWidth: 1600, offsetX: 160 }));
    expect(set).toHaveBeenCalledTimes(4);
  });

  it('are left alone where there is no page', () => {
    const { publish } = rendererWithRoot();
    vi.stubGlobal('document', undefined);
    expect(() => publish(view())).not.toThrow();
  });
});

describe('the margins in the stylesheet', () => {
  const css = readFileSync(new URL('../../src/styles/touch.css', import.meta.url), 'utf8');

  it('declare the three variables, with values that stand before the first frame', () => {
    for (const name of ['--hud-inset-left', '--hud-inset-top', '--hud-inset-right']) expect(css, name).toMatch(new RegExp(`${name}:`));
  });

  it('place the pause button by the same values that the left margin is made of, so the two cannot drift', () => {
    const button = css.slice(css.indexOf('#pause-button {'), css.indexOf('}', css.indexOf('#pause-button {')));
    expect(button).toContain('left: var(--hud-pause-left)');
    expect(button).toContain('width: var(--hud-pause-size)');
    expect(css).toMatch(/--hud-inset-left: calc\(var\(--hud-pause-left\) \+ var\(--hud-pause-size\) \+ var\(--hud-pause-gap\)\)/);
  });

  it('keep the upright button as wide as the round label\'s dodge assumes', () => {
    expect(css).toMatch(new RegExp(`--hud-pause-size: 36px;\\s*--hud-pause-gap: 10px;`));
    expect(12 + 36 + 10).toBe(HUD_TOP.pauseReach);
  });
});
