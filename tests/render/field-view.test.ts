import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../src/extensions/api';
import { ExtensionHost } from '../../src/extensions/host';
import { allLooks, getLook, setLook } from '../../src/data/look';
import { seatColor } from '../../src/data/palette';
import { LOOKS } from '../../src/data/look';
import { classic } from '../../src/render/looks/classic';
import { painterFor } from '../../src/render/looks';
import { isTurned, setTurned } from '../../src/render/orientation';
import { shipDesignFor } from '../../src/render/ship-designs';
import { FIELD } from '../../src/sim/config';
import type { App } from '../../src/ui/screens';

/** The pixels of a canvas that has none: what a painter asks for to fill in a texture. */
class FakeImageData {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

/** A canvas context that records what is drawn on it by name; the shaders' stage (WebGL) is not there, as in any build without it. */
function fakeContext(calls: string[]): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => {} };
  return new Proxy({} as Record<string | symbol, unknown>, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'createRadialGradient' || key === 'createLinearGradient' || key === 'createConicGradient') return () => gradient;
      if (key === 'measureText') return () => ({ width: 10 });
      if (key === 'createPattern') return () => ({});
      if (key === 'createImageData') return (w: number, h: number) => new FakeImageData(w, h);
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (key === 'isPointInPath') return () => false;
      return (...args: unknown[]) => {
        calls.push(String(key));
        return args.length ? undefined : undefined;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

interface FakeCanvas {
  width: number;
  height: number;
  style: Record<string, string>;
  calls: string[];
  removed: boolean;
  getContext(kind: string): CanvasRenderingContext2D | null;
  remove(): void;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
}

const canvases: FakeCanvas[] = [];

function fakeCanvas(): FakeCanvas {
  const calls: string[] = [];
  const context = fakeContext(calls);
  const canvas: FakeCanvas = {
    width: 0,
    height: 0,
    style: {},
    calls,
    removed: false,
    getContext: (kind) => (kind === '2d' ? context : null),
    remove() {
      canvas.removed = true;
    },
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 640, height: 400 }),
  };
  canvases.push(canvas);
  return canvas;
}

const fakeHost = () => {
  const children: unknown[] = [];
  return { clientWidth: 0, isConnected: true, children, append: (child: unknown) => void children.push(child) } as unknown as HTMLElement & { children: unknown[] };
};

/** A frame that fails is named on the console and not thrown, so a test reads the console. */
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  canvases.length = 0;
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('document', { createElement: () => fakeCanvas(), hidden: false });
  vi.stubGlobal('ImageData', FakeImageData);
  // The Forged look's renders load from files: here none ever arrives, and it draws without them while it waits.
  vi.stubGlobal('Image', class { src = ''; decode = () => new Promise<void>(() => {}); addEventListener() {} });
  // A path is only ever handed on to a context, which draws nothing here.
  vi.stubGlobal('Path2D', class { constructor() { return new Proxy(this, { get: (t, k) => (k in t ? (t as never)[k] : () => {}) }); } });
  vi.stubGlobal('DOMMatrix', class { constructor(public readonly values: number[]) {} });
});

afterEach(() => {
  errors.mockRestore();
  vi.unstubAllGlobals();
  setLook('classic');
  setTurned(false);
  api.setLookOverlay(null);
  api.chooseShipDesigns(null);
});

/** What the extension's look and ship design drew, for a test to read. */
const drawn = { design: [] as { colour: string; turned: boolean }[], look: [] as string[] };

/** The extension: a look on top of Forged, and a ship design, as any extension adds them. The registries are the game's, so it is installed once. */
function install() {
  const extension: api.Extension = {
    id: 'my-ext',
    title: { de: 'Meine', en: 'Mine' },
    description: { de: 'Eine Erweiterung.', en: 'An extension.' },
    looks: [
      {
        id: 'glow',
        title: { de: 'Glühen', en: 'Glow' },
        extends: 'forged',
        painter: { ship: (_ctx, color) => void drawn.look.push(color) },
      },
    ],
    ships: [{ id: 'falcon', ship: (_ctx, color) => void drawn.design.push({ colour: color, turned: isTurned() }) }],
  };
  new ExtensionHost({ app: {} as App, extensions: [extension] }).start();
}

const scene: api.FieldScene = {
  planets: [
    { x: 580, y: 460, radius: 90, style: 'crystal', seed: 3 },
    { x: 200, y: 600, radius: 40, style: 'gone:style', seed: 4 },
  ],
  ships: [
    { x: 300, y: 300, angle: -0.2, seat: 0, design: 'my-ext:falcon', thrust: 0.4 },
    { x: 900, y: 300, angle: Math.PI, seat: 1 },
  ],
  shots: [
    { seat: 0, points: [320, 300, 360, 270, 410, 255], live: true },
    { seat: 1, points: [880, 300, 800, 280, 700, 300] },
  ],
};

beforeAll(install);

beforeEach(() => {
  drawn.design.length = 0;
  drawn.look.length = 0;
});

describe('a field view', () => {
  it('draws a frame of a scene in every built-in look and in a look of an extension, and leaves what the player has set as it was', () => {
    expect(allLooks()).toEqual([...LOOKS, 'my-ext:glow']);

    // What the player has: a look, no overlay, the game's palette, no ship chooser, and a field turned on a phone held upright.
    setLook('holo');
    setTurned(true);
    const colours = [0, 1, 2, 3].map(seatColor);
    const before = { look: getLook(), classic: painterFor('classic'), palette: colours };
    const sky = vi.fn();
    const planetLayer = vi.fn();

    for (const look of allLooks()) {
      const host = fakeHost();
      const view = api.createFieldView(host, { look, width: 640 });
      view.setOverlay({ sky, planet: planetLayer });
      view.setColours(['#ff8660', '#6fe3c8']);
      view.setScene(scene);
      const canvas = host.children[0] as unknown as FakeCanvas;
      expect(host.children).toContain(canvas);
      canvas.calls.length = 0;
      view.draw();
      expect(errors, look).not.toHaveBeenCalled();
      // Something was painted: the plate, the planets, the shots and the ships.
      expect(canvas.calls.length, look).toBeGreaterThan(20);
      expect(canvas.calls, look).toContain('drawImage');
      view.dispose();
      expect(canvas.removed).toBe(true);
    }

    // The view's own colours reached the ships, the player's palette did not change.
    expect(drawn.design.every((d) => d.colour === '#ff8660')).toBe(true);
    expect(drawn.design.length).toBe(allLooks().length);
    expect(drawn.look).toContain('#6fe3c8');
    // The overlay was drawn over each view, and not into the game's own painters.
    expect(sky).toHaveBeenCalledTimes(allLooks().length);
    expect(planetLayer).toHaveBeenCalled();

    expect(getLook()).toBe(before.look);
    expect(painterFor('classic')).toBe(before.classic);
    expect(painterFor('classic')).toBe(classic);
    expect([0, 1, 2, 3].map(seatColor)).toEqual(before.palette);
    expect(shipDesignFor(0)).toBeNull();
    // A view is drawn straight whatever turn the field is in; the field's own turn is put back.
    expect(drawn.design.every((d) => !d.turned)).toBe(true);
    expect(isTurned()).toBe(true);
  });

  it('draws in the look it names while the player plays another, and follows the player when it names none', () => {
    setLook('classic');
    const spy = vi.spyOn(classic, 'ship');
    const host = fakeHost();
    const view = api.createFieldView(host, { look: 'my-ext:glow' });
    view.setScene({ ships: [{ x: 10, y: 10 }] });
    view.draw();
    expect(errors).not.toHaveBeenCalled();
    expect(drawn.look).toHaveLength(1);
    expect(spy).not.toHaveBeenCalled();
    view.setLook(null);
    view.draw();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    view.dispose();
  });

  it('keeps its own planet sprites, so two views in two looks do not evict each other', () => {
    const make = (look: api.Look) => {
      const view = api.createFieldView(fakeHost(), { look, width: 400 });
      view.setScene({ planets: [{ x: 300, y: 300, radius: 60, seed: 9 }] });
      return view;
    };
    const planet = vi.spyOn(classic, 'planet');
    const a = make('classic');
    const b = make('holo');
    for (let i = 0; i < 3; i++) {
      a.draw();
      b.draw();
    }
    expect(planet).toHaveBeenCalledTimes(1);
    planet.mockRestore();
    a.dispose();
    b.dispose();
  });

  it('draws a look this build does not have as the fallback, and a design it does not have as the look\'s own ship', () => {
    const view = api.createFieldView(fakeHost(), { look: 'nobody:none', width: 320 });
    view.setScene({ ships: [{ x: 1, y: 1, design: 'nobody:none' }], planets: [{ x: 5, y: 5, radius: 20, style: 'x:y' }] });
    const spy = vi.spyOn(classic, 'ship');
    expect(() => view.draw()).not.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    view.dispose();
  });

  it('calls the overlay\'s effects once a frame, after the ships and before post, in field units', () => {
    setLook('classic');
    const order: string[] = [];
    const ship = vi.spyOn(classic, 'ship').mockImplementation(() => void order.push('ship'));
    const view = api.createFieldView(fakeHost(), { look: 'classic', width: 320 });
    const canvas = canvases.at(-1)!;
    let frame: unknown;
    view.setOverlay({
      sky: (_ctx, info) => void (frame = info),
      effects: (_ctx, info) => {
        expect(info).toBe(frame);
        order.push('effects');
        canvas.calls.push('effects');
      },
      post: () => void order.push('post'),
    });
    view.setScene(scene);
    view.draw();
    expect(errors).not.toHaveBeenCalled();
    expect(order).toEqual(['ship', 'effects', 'post']);
    // Inside the save that holds the field's transform: a ship without a design is the last thing drawn before it.
    expect(canvas.calls.slice(canvas.calls.indexOf('effects') + 1)).toContain('restore');
    ship.mockRestore();
    view.dispose();
  });

  it('takes an overlay away for itself when it throws, and names it', () => {
    const view = api.createFieldView(fakeHost(), { look: 'classic', width: 320 });
    view.setOverlay({ sky: () => { throw new Error('nope'); } });
    view.setScene({});
    view.draw();
    view.draw();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(painterFor('classic')).toBe(classic);
    view.dispose();
  });

  it('sizes the canvas in the field\'s proportions and turns a pointer into field units', () => {
    const view = api.createFieldView(fakeHost(), { width: 640 });
    const canvas = canvases.at(-1)!;
    expect(canvas.style.width).toBe('640px');
    expect(canvas.height / canvas.width).toBeCloseTo(FIELD.height / FIELD.width);
    // The box on the page is 640 x 400 at (100, 50): its middle is the field's.
    expect(view.fieldPoint(420, 250)).toEqual({ x: FIELD.width / 2, y: FIELD.height / 2 });
    expect(view.fieldPoint(100, 50)).toEqual({ x: 0, y: 0 });
    view.setWidth(320);
    expect(canvas.style.width).toBe('320px');
    expect(canvas.width).toBe(320);
    view.dispose();
  });

  it.each(LOOKS)('draws up close through a camera in the %s look, and a point lands where fieldPoint says', (look) => {
    const view = api.createFieldView(fakeHost(), { look, width: 640 });
    const canvas = canvases.at(-1)!;
    let frame: api.FrameInfo | undefined;
    view.setOverlay({ effects: (_ctx, info) => void (frame = info) });
    view.setScene(scene);
    view.setSize(800, 600);
    view.setCamera({ x: 300, y: 300, zoom: 3 });
    view.draw();
    expect(errors).not.toHaveBeenCalled();
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    const [a, , , d, e, f] = (frame!.field as unknown as { values: number[] }).values;
    // Zoom 3 on the fit of 800 px to the field's width.
    expect(a).toBeCloseTo((800 / FIELD.width) * 3);
    // The camera's point is in the middle of the canvas; the box on the page is 640 x 400 at (100, 50).
    expect([a * 300 + e, d * 300 + f]).toEqual([400, 300]);
    for (const [x, y] of [[300, 300], [420, 260]]) {
      const at = view.fieldPoint(100 + ((a * x + e) / 800) * 640, 50 + ((d * y + f) / 600) * 400);
      expect(at.x).toBeCloseTo(x);
      expect(at.y).toBeCloseTo(y);
    }
    view.setCamera(null);
    view.draw();
    // The whole field, centred in the size of its own.
    expect((frame!.field as unknown as { values: number[] }).values).toEqual([0.625, 0, 0, 0.625, 0, 50]);
    view.dispose();
  });

  it('draws as before once the camera is taken away', () => {
    const view = api.createFieldView(fakeHost(), { look: 'classic', width: 640 });
    const canvas = canvases.at(-1)!;
    view.setScene(scene);
    const frameCalls = () => {
      canvas.calls.length = 0;
      view.draw();
      return [...canvas.calls];
    };
    view.draw();
    const before = frameCalls();
    view.setCamera({ x: 640, y: 400, zoom: 2 });
    view.draw();
    view.setCamera(null);
    expect(frameCalls()).toEqual(before);
    view.dispose();
  });

  it('keeps sprites and backdrop when only the camera\'s centre moves', () => {
    const planet = vi.spyOn(classic, 'planet');
    const view = api.createFieldView(fakeHost(), { look: 'classic', width: 640 });
    view.setScene({ planets: [{ x: 300, y: 300, radius: 60 }] });
    view.setCamera({ x: 300, y: 300, zoom: 2 });
    view.draw();
    const made = canvases.length;
    view.setCamera({ x: 500, y: 320, zoom: 2 });
    view.draw();
    expect(canvases.length).toBe(made);
    expect(planet).toHaveBeenCalledTimes(1);
    view.setCamera({ x: 500, y: 320, zoom: 3 });
    view.draw();
    expect(planet).toHaveBeenCalledTimes(2);
    planet.mockRestore();
    view.dispose();
  });

  it('does nothing after it is disposed', () => {
    const view = api.createFieldView(fakeHost(), { width: 320 });
    const canvas = canvases.at(-1)!;
    view.dispose();
    canvas.calls.length = 0;
    view.setScene(scene);
    view.start();
    view.draw();
    view.dispose();
    expect(canvas.calls).toEqual([]);
  });

  it('runs its own loop on the clock, pauses while the host is hidden and goes on when it is back', () => {
    const queue: ((now: number) => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: (now: number) => void) => queue.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => queue.length = 0);
    let watch: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal('IntersectionObserver', class { constructor(run: typeof watch) { watch = run; } observe() {} disconnect() {} });
    const frame = (now: number) => queue.shift()?.(now);
    const host = fakeHost();
    const view = api.createFieldView(host, { look: 'classic', width: 320 });
    const canvas = host.children[0] as unknown as FakeCanvas;
    // A change draws one frame while the view is not running.
    view.setScene({ ships: [{ x: 5, y: 5 }] });
    frame(0);
    const still = canvas.calls.filter((c) => c === 'drawImage').length;
    expect(still).toBeGreaterThan(0);
    expect(queue).toHaveLength(0);

    view.start();
    frame(1000);
    frame(1016);
    expect(canvas.calls.filter((c) => c === 'drawImage').length).toBeGreaterThan(still);
    expect(queue).toHaveLength(1);

    watch([{ isIntersecting: false }]);
    const hidden = canvas.calls.length;
    frame(1032);
    expect(canvas.calls.length).toBe(hidden);
    expect(queue).toHaveLength(0);

    watch([{ isIntersecting: true }]);
    expect(queue).toHaveLength(1);
    frame(5000);
    expect(canvas.calls.length).toBeGreaterThan(hidden);
    view.stop();
    expect(queue).toHaveLength(0);
    expect(errors).not.toHaveBeenCalled();
    view.dispose();
  });
});
