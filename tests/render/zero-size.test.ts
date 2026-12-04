import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/render/layout', async (original) => ({
  ...(await original<typeof import('../../src/render/layout')>()),
  safeArea: () => ({ top: 0, bottom: 0 }),
  touchScale: () => 1,
  applyUpright: () => undefined,
}));

const { Renderer } = await import('../../src/render/renderer');

afterEach(() => vi.unstubAllGlobals());

describe('a window with no pixels', () => {
  it('draws nothing instead of drawing a 0-size backdrop (drawImage throws on one)', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2, matchMedia: () => ({ matches: false }) });
    const drawImage = vi.fn(() => {
      throw new Error('The image argument is a canvas element with a width or height of 0.');
    });
    const canvas = { width: 0, height: 0, style: {}, getContext: () => ({ drawImage, setTransform: () => undefined }) } as unknown as HTMLCanvasElement;
    const renderer = new Renderer(canvas, () => ({ width: 0, height: 0 }));
    expect(() => renderer.drawEmpty()).not.toThrow();
    expect(() => renderer.draw({} as never, {} as never, { fullScreen: false } as never, 0.016)).not.toThrow();
    expect(drawImage).not.toHaveBeenCalled();
  });
});
