import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineExtension, setLookOverlay, type CalloutText, type LookOverlay } from '../../src/extensions/api';
import main from '../../src/main.ts?raw';
import { ExtensionHost, problemsWith } from '../../src/extensions';
import { createMatch } from '../../src/game';
import { setLook } from '../../src/data/look';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { Effects } from '../../src/render/effects';
import { painterFor } from '../../src/render/looks';
import { classic } from '../../src/render/looks/classic';
import { forged } from '../../src/render/looks/forged';
import { holo } from '../../src/render/looks/holo';
import type { FrameInfo } from '../../src/render/looks/painter';
import type { App } from '../../src/ui/screens';

vi.mock('../../src/render/layout', async (original) => ({
  ...(await original<typeof import('../../src/render/layout')>()),
  safeArea: () => ({ top: 0, bottom: 0 }),
  touchScale: () => 1,
  applyUpright: () => undefined,
}));

const { Renderer } = await import('../../src/render/renderer');

const built = { classic, forged, holo } as const;
const looks = Object.keys(built) as (keyof typeof built)[];
const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];
const SPARK = '#123456';
const CALLOUT = '+820';

/** What a frame did, in order. */
let log: string[] = [];

interface State {
  transform: number[];
  globalAlpha: number;
  fillStyle: unknown;
  /** How many clips hold here. */
  clips: number;
}

/** A context that keeps the state the test reads (transform, alpha, fill) through `save` and `restore`, and records the calls. */
function fakeContext(): CanvasRenderingContext2D & { state(): State } {
  let state: State = { transform: [1, 0, 0, 1, 0, 0], globalAlpha: 1, fillStyle: '', clips: 0 };
  const stack: State[] = [];
  const gradient = { addColorStop: () => undefined };
  const methods: Record<string, (...args: never[]) => unknown> = {
    state: () => state,
    save: () => void stack.push({ ...state }),
    restore: () => void (state = stack.pop() ?? state),
    setTransform: (...t: number[]) => void (state.transform = t),
    fillRect: () => void (state.fillStyle === SPARK && log.push('sparks')),
    fillText: (text: string) => void (text === CALLOUT && log.push(`callout alpha=${state.globalAlpha}`)),
    clip: () => void state.clips++,
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    createConicGradient: () => gradient,
    createPattern: () => ({}),
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    measureText: () => ({ width: 10 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
  };
  const own: Record<string | symbol, unknown> = {};
  return new Proxy(own, {
    get: (_, key) => methods[key as string] ?? (key === 'globalAlpha' || key === 'fillStyle' ? state[key] : key in own ? own[key] : () => undefined),
    set: (_, key, value) => {
      if (key === 'globalAlpha' || key === 'fillStyle') state[key] = value as never;
      else own[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & { state(): State };
}

const fakeCanvas = (ctx = fakeContext()) => ({ width: 1280, height: 800, style: {}, getContext: (kind: string) => (kind === '2d' ? ctx : null) });

beforeEach(() => {
  log = [];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('document', { createElement: () => fakeCanvas(), documentElement: { style: { setProperty: () => undefined } }, hidden: false });
  vi.stubGlobal('ImageData', class { data = new Uint8ClampedArray(4); constructor(readonly width = 1, readonly height = 1) { this.data = new Uint8ClampedArray(width * height * 4); } });
  vi.stubGlobal('Image', class { src = ''; decode = () => new Promise<void>(() => undefined); addEventListener() {} });
  vi.stubGlobal('Path2D', class { constructor() { return new Proxy(this, { get: (t, k) => (k in t ? (t as never)[k] : () => undefined) }); } });
  vi.stubGlobal('DOMMatrix', class { constructor(readonly values: number[]) {} });
});

afterEach(() => {
  setLookOverlay(null);
  setLook('classic');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** An extension that lays an overlay on from `start`, as an extension would. */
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

/** A game's renderer in `look` with a spark and a callout on the field; `frame()` draws one frame of it. */
function game(look: keyof typeof built, camera?: { x: number; y: number; zoom: number }) {
  setLook(look);
  const sparks = built[look].effects.sparks;
  if (sparks) vi.spyOn(built[look].effects, 'sparks').mockImplementation(() => void log.push('sparks'));
  const ctx = fakeContext();
  const renderer = new Renderer(fakeCanvas(ctx) as unknown as HTMLCanvasElement, () => ({ width: 1280, height: 800 }));
  const dark = renderer as unknown as { drawDarkMatter(): void };
  vi.spyOn(dark, 'drawDarkMatter').mockImplementation(() => void log.push('dark'));
  const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats, menuBackground: false }, { seats, seed: 3 });
  if (camera) {
    const scene = match.scene.bind(match);
    match.scene = () => ({ ...scene(), camera });
  }
  const effects = new Effects(true, true, 'low');
  effects.burst(300, 300, 1, 1, 1, SPARK);
  effects.callout('points', CALLOUT, 300, 300, '#ffffff');
  const frame = () => renderer.draw(match, effects, { fullScreen: false, hud: false, touch: false } as never, 0.016);
  return { ctx, frame };
}

describe.each(looks)('an overlay that draws among the effects, in the %s look', (look) => {
  it('is called once a frame, after the sparks, before the callouts and under the dark matter', () => {
    install({ effects: () => void log.push('overlay') });
    const { frame } = game(look);
    frame();
    frame();
    const once = ['sparks', 'overlay', 'callout alpha=1', 'dark'];
    expect(log).toEqual([...once, ...once]);
  });

  it.each([
    ['without a camera', undefined],
    ['with a killcam\'s camera', { x: 420, y: 310, zoom: 1.8 }],
  ])('draws in the field\'s own transform %s', (_name, camera) => {
    const seen: { transform: number[]; field: number[]; frame: FrameInfo; clipped: boolean }[] = [];
    let sky: FrameInfo | undefined;
    install({
      sky: (_c, frame) => void (sky = frame),
      effects: (c, frame) =>
        void seen.push({ transform: (c as unknown as { state(): State }).state().transform, field: (frame.field as unknown as { values: number[] }).values, frame, clipped: (c as unknown as { state(): State }).state().clips > 0 }),
    });
    game(look, camera).frame();
    expect(seen).toHaveLength(1);
    expect(seen[0].transform).toEqual(seen[0].field);
    expect(seen[0].frame).toBe(sky);
    expect(seen[0].frame.camera).toEqual(camera ?? null);
    expect(seen[0].clipped).toBe(camera !== undefined);
  });

  it('keeps what it sets on the context from the callouts', () => {
    install({
      effects: (ctx) => {
        ctx.globalAlpha = 0.1;
        ctx.setTransform(9, 0, 0, 9, 0, 0);
      },
    });
    const { ctx, frame } = game(look);
    frame();
    expect(log).toEqual(['sparks', 'callout alpha=1', 'dark']);
    expect(ctx.state().globalAlpha).toBe(1);
  });

  it('is taken away when it throws, named once, and the frame goes on', () => {
    const effects = vi.fn(() => {
      throw new Error('boom');
    });
    install({ effects });
    const { frame } = game(look);
    frame();
    frame();
    expect(effects).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(log.filter((entry) => entry !== 'sparks')).toEqual(['callout alpha=1', 'dark', 'callout alpha=1', 'dark']);
    expect(painterFor(look)).toBe(built[look]);
  });

  it('adds nothing when left out', () => {
    game(look).frame();
    const plain = log;
    log = [];
    install({ post: () => undefined });
    expect(painterFor(look).overEffects).toBeUndefined();
    game(look).frame();
    expect(log).toEqual(plain);
    expect(plain).toEqual(['sparks', 'callout alpha=1', 'dark']);
  });
});

describe.each(looks)('an overlay that writes the floating texts, in the %s look', (look) => {
  it('leaves the game\'s text out when it says it drew it, and is told what the text is', () => {
    const seen: CalloutText[] = [];
    install({ callout: (_ctx, text) => (seen.push(text), true) });
    const { frame } = game(look);
    frame();
    frame();
    expect(log.filter((entry) => entry !== 'sparks')).toEqual(['dark', 'dark']);
    expect(seen[0]).toMatchObject({ text: CALLOUT, kind: 'points', color: '#ffffff', big: false, age: 0, life: 1.4 });
    expect(seen[1].seed).toBe(seen[0].seed);
  });

  it('keeps the game\'s text on false', () => {
    install({ callout: () => false });
    game(look).frame();
    expect(log).toEqual(['sparks', 'callout alpha=1', 'dark']);
  });

  it('keeps the game\'s text when it throws, named once', () => {
    const callout = vi.fn(() => {
      throw new Error('boom');
    });
    install({ callout });
    const { frame } = game(look);
    frame();
    frame();
    expect(callout).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(log.filter((entry) => entry === 'callout alpha=1')).toHaveLength(2);
    expect(painterFor(look)).toBe(built[look]);
  });
});

describe('the kind of a floating text', () => {
  // The calls stand in the game's entry, which no test can run: its source says which event writes which kind.
  it.each([
    ['intercepted', 'hud.intercepted'],
    ['armed', 'anomaly.armed'],
    ['clash', 'hud.highFive'],
    ['style', 'styleLabel(e.kind)'],
    ['friendlyFire', 'title.friendlyFire'],
    ['points', '+${r.points}'],
    ['multiKill', '×${e.kills}'],
    ['bonus', 'bonusName(b.kind)'],
    ['cheer', 'bets.cheer'],
    ['bet', 'bet.delta'],
  ])('is %s where the game writes %s', (kind, words) => {
    const line = main.split('\n').find((l) => l.includes('effects.callout(') && l.includes(words));
    expect(line).toContain(`effects.callout('${kind}', `);
  });
});
