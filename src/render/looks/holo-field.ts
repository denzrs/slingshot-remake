import { rgba } from '../color';
import type { BorderView, FrameInfo } from './painter';
import type { EdgeMode } from '../../sim/config';

/**
 * What the holo look puts behind and over the field as a whole, so the field is a projection and not the engraved plate
 * with a projection drawn on it: dark glass, corner brackets (and a wall, where shots bounce) and a faint hex lattice round
 * the plate (never in the field, where the lines of gravity must stay clear), baked into the backdrop, and over the
 * finished field a soft glow on the bright lines. Nothing moves by itself and nothing blinks; the lattice lights up in a
 * wave only when something explodes.
 */

/** The colour of the light the projector throws; the same as the lines of `holo-art.ts`. */
const GLOW = '#7fe8ff';
/** The glass the picture is projected on, as rgb for gradients. */
const GLASS = '0,10,18';

// ----------------------------------------------------------------- backdrop ----

/** A hex of `cell` CSS pixels from its middle to a corner makes the lattice; a column is `col` wide and a row `row` apart. Smaller on a phone, where the margin is narrow and the same cells would look huge. */
interface Lattice {
  cell: number;
  col: number;
  row: number;
}
function latticeFor(width: number): Lattice {
  const cell = width < 600 ? 15 : 26;
  return { cell, col: Math.sqrt(3) * cell, row: cell * 1.5 };
}

/** The middle of the lattice's cell in column `c` and row `r` (every other row is pushed half a column over). */
const cellX = (lat: Lattice, c: number, r: number): number => c * lat.col + (r % 2 ? lat.col / 2 : 0);

/** A pointy-topped hexagon of `radius` round (x, y), added to `path`. */
function hexAt(path: Path2D, x: number, y: number, radius: number): void {
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 6 + (k * Math.PI) / 3;
    if (k) path.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
    else path.moveTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  }
  path.closePath();
}

/** Dark glass over the plate, painted once onto the backdrop (CSS pixels). */
export function paintHoloBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  // The ink of the plate goes teal-black; the stars stay, as if they were behind the glass.
  const veil = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  veil.addColorStop(0, `rgba(${GLASS},0.1)`);
  veil.addColorStop(1, `rgba(${GLASS},0.22)`);
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** The lattice in the margin round the plate: the field itself stays clear, so the lines of gravity can be read. */
function paintLattice(ctx: CanvasRenderingContext2D, w: number, h: number, plate: { x: number; y: number; w: number; h: number }): void {
  ctx.save();
  const margin = new Path2D();
  margin.rect(0, 0, w, h);
  margin.rect(plate.x, plate.y, plate.w, plate.h);
  ctx.clip(margin, 'evenodd');

  const lat = latticeFor(w);
  const lattice = new Path2D();
  for (let r = 0; r <= Math.ceil(h / lat.row); r++) {
    for (let c = 0; c <= Math.ceil(w / lat.col); c++) hexAt(lattice, cellX(lat, c, r), r * lat.row, lat.cell);
  }
  // Brightest next to the plate and fading out towards the edges of the screen; a wide faint pass under the line makes it glow.
  const cx = plate.x + plate.w / 2;
  const cy = plate.y + plate.h / 2;
  const fade = (alpha: number): CanvasGradient => {
    const g = ctx.createRadialGradient(cx, cy, Math.min(plate.w, plate.h) / 2, cx, cy, Math.hypot(w, h) / 2);
    g.addColorStop(0, rgba(GLOW, alpha));
    g.addColorStop(1, rgba(GLOW, 0));
    return g;
  };
  for (const [width, alpha] of [[3, 0.03], [1, 0.13]] as const) {
    ctx.strokeStyle = fade(alpha);
    ctx.lineWidth = width;
    ctx.stroke(lattice);
  }
  ctx.restore();
}

// ------------------------------------------------------------------- border ----

/** The frame: brackets in the corners, an outline where shots bounce off the edge (dashed for a loop), and the lattice round it. */
export function paintHoloBorder(ctx: CanvasRenderingContext2D, view: BorderView, edges: EdgeMode): void {
  const { scale, offsetX: ox, offsetY: oy, plate } = view;
  const W = plate.w * scale;
  const H = plate.h * scale;
  paintLattice(ctx, view.cssWidth, view.cssHeight, { x: ox, y: oy, w: W, h: H });
  ctx.save();
  // A wall is a solid line and the edge of a loop a dashed one; where shots fly out there is no outline, so nothing looks like something they would bounce off.
  if (edges !== 'void') {
    if (edges === 'loop') ctx.setLineDash([10, 8]);
    for (const [width, alpha] of [[4, 0.04], [1, 0.7]] as const) {
      ctx.strokeStyle = rgba(GLOW, alpha);
      ctx.lineWidth = width;
      ctx.strokeRect(ox, oy, W, H);
    }
    ctx.setLineDash([]);
  }

  const arm = 22;
  for (const [x, y, sx, sy] of [[ox, oy, 1, 1], [ox + W, oy, -1, 1], [ox, oy + H, 1, -1], [ox + W, oy + H, -1, -1]] as const) {
    ctx.beginPath();
    ctx.moveTo(x - sx * 5 + sx * arm, y - sy * 5);
    ctx.lineTo(x - sx * 5, y - sy * 5);
    ctx.lineTo(x - sx * 5, y - sy * 5 + sy * arm);
    for (const [width, alpha] of [[4, 0.05], [1.4, 0.8]] as const) {
      ctx.strokeStyle = rgba(GLOW, alpha);
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ------------------------------------------------------------------ ripples ----

/** A wave runs out through the margin's lattice from an explosion: at this many field units a second, for this long (s), this wide (units). */
const RIPPLE_SPEED = 520;
const RIPPLE_LIFE = 1.8;
const RIPPLE_BAND = 140;
/** Waves running at once, at most. */
const RIPPLES = 6;

interface Ripple {
  x: number;
  y: number;
  /** 0 → 1, by the size of the blast. */
  strength: number;
  born: number;
}
let ripples: Ripple[] = [];
const started = new WeakSet<object>();
let current: FrameInfo | null = null;

/** Keeps the frame for the calls that follow it, and lets old waves go. */
export function holoBegin(frame: FrameInfo): void {
  current = frame;
  ripples = ripples.filter((r) => frame.time >= r.born && frame.time - r.born < RIPPLE_LIFE);
}

/** A blast has gone off: a wave runs out from it through the margin. Called for each blast on every frame; it starts once. */
export function startRipple(blast: { x: number; y: number; size: number }): void {
  if (!current || blast.size < 40 || started.has(blast)) return;
  started.add(blast);
  ripples.push({ x: blast.x, y: blast.y, strength: Math.min(1, blast.size / 150), born: current.time });
  if (ripples.length > RIPPLES) ripples.shift();
}

/** The lit cell is kept at this many places between two pixels each way, so a stamped one stands where the lattice's line does. */
const PLACES = 4;
let litCells: { key: string; canvas: HTMLCanvasElement; side: number } | null = null;

/** A cell of the lattice in full light, at every place between pixels: a wave lights hundreds a frame, too many paths for a phone's GPU. */
function litCell(radius: number, line: number): NonNullable<typeof litCells> {
  const key = `${radius}|${line}`;
  if (litCells?.key === key) return litCells;
  const side = Math.ceil(radius * 2 + line) + 4;
  const canvas = Object.assign(document.createElement('canvas'), { width: side * PLACES, height: side * PLACES });
  const c = canvas.getContext('2d')!;
  c.globalCompositeOperation = 'lighter';
  for (let j = 0; j < PLACES; j++) {
    for (let i = 0; i < PLACES; i++) {
      const cell = new Path2D();
      hexAt(cell, side * i + side / 2 + i / PLACES, side * j + side / 2 + j / PLACES, radius);
      c.fillStyle = rgba(GLOW, 0.08);
      c.fill(cell);
      c.strokeStyle = rgba(GLOW, 0.6);
      c.lineWidth = line;
      c.stroke(cell);
    }
  }
  return (litCells = { key, canvas, side });
}

/** Over the backdrop, under the field: the cells of the margin's lattice that a wave is passing light up. */
export function holoSky(ctx: CanvasRenderingContext2D, f: FrameInfo): void {
  if (!ripples.length) return;
  const { plate, dpr } = f;
  const scale = Math.hypot(f.field.a, f.field.b);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const lat = latticeFor(f.width / dpr);
  const rows = Math.ceil(f.height / dpr / lat.row);
  const cols = Math.ceil(f.width / dpr / lat.col);
  const inner = lat.cell * dpr;
  const { canvas, side } = litCell(inner, dpr * 1.2);
  // Only the cells on the plate's edge need the clip.
  const margin = new Path2D();
  margin.rect(0, 0, f.width, f.height);
  margin.rect(plate.x, plate.y, plate.w, plate.h);
  const reach = side / 2 + 1;
  for (const onEdge of [false, true]) {
    if (onEdge) ctx.clip(margin, 'evenodd');
    for (const ripple of ripples) {
      const at = f.field.transformPoint(new DOMPoint(ripple.x, ripple.y));
      const age = f.time - ripple.born;
      const radius = age * RIPPLE_SPEED * scale;
      const band = RIPPLE_BAND * scale;
      const fade = (1 - age / RIPPLE_LIFE) ** 1.5 * ripple.strength;
      for (let r = 0; r <= rows; r++) {
        for (let c = 0; c <= cols; c++) {
          const x = cellX(lat, c, r) * dpr;
          const y = r * lat.row * dpr;
          // Cells well inside the plate are under the field's clear glass: nothing to light.
          if (x > plate.x + inner && x < plate.x + plate.w - inner && y > plate.y + inner && y < plate.y + plate.h - inner) continue;
          const edge = x + reach > plate.x && x - reach < plate.x + plate.w && y + reach > plate.y && y - reach < plate.y + plate.h;
          if (edge !== onEdge) continue;
          const lit = Math.exp(-(((Math.hypot(x - at.x, y - at.y) - radius) / band) ** 2)) * fade;
          if (lit < 0.03) continue;
          // The cell's middle to the nearest place between pixels.
          const px = Math.round((x - side / 2) * PLACES);
          const py = Math.round((y - side / 2) * PLACES);
          const i = ((px % PLACES) + PLACES) % PLACES;
          const j = ((py % PLACES) + PLACES) % PLACES;
          ctx.globalAlpha = lit;
          ctx.drawImage(canvas, i * side, j * side, side, side, (px - i) / PLACES, (py - j) / PLACES, side, side);
        }
      }
    }
  }
  ctx.restore();
}

// -------------------------------------------------------------------- post ----

interface Level {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}
/** The glow's work canvases at ¼ and ⅛ of the screen, kept for each size that is drawn. */
const chains = new Map<string, [Level, Level]>();

function chainFor(w: number, h: number): [Level, Level] {
  const key = `${w}×${h}`;
  let chain = chains.get(key);
  if (!chain) {
    if (chains.size >= 4) chains.clear();
    const make = (d: number): Level => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(w / d));
      canvas.height = Math.max(1, Math.ceil(h / d));
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'low';
      return { canvas, ctx };
    };
    chain = [make(4), make(8)];
    chains.set(key, chain);
  }
  return chain;
}

function shrink(from: CanvasImageSource, to: Level): void {
  to.ctx.globalCompositeOperation = 'copy';
  to.ctx.drawImage(from, 0, 0, to.canvas.width, to.canvas.height);
  to.ctx.globalCompositeOperation = 'source-over';
}

let holoVignette: { key: string; gradient: CanvasGradient } | null = null;

/**
 * Over the finished field: a soft glow round the bright lines (the picture shrunk in two bilinear steps, its dull parts
 * dropped at ⅛ resolution, and added back) and a cached light vignette. The flash and the supernova's white-out widen the glow.
 */
export function holoPost(ctx: CanvasRenderingContext2D, f: FrameInfo): void {
  const main = ctx.canvas;
  const { plate } = f;
  const [c4, c8] = chainFor(main.width, main.height);
  shrink(main, c4);
  shrink(c4.canvas, c8);
  // Squared twice (to the fourth power) at ⅛ resolution: 4× fewer multiply pixels than ¼ while avoiding an 8× single-step mipmap stall on `main`.
  c8.ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 2; i++) c8.ctx.drawImage(c8.canvas, 0, 0);
  c8.ctx.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = Math.min(1, 0.35 + 0.4 * f.flash + 0.3 * f.whiteout);
  ctx.drawImage(c8.canvas, 0, 0, main.width, main.height);

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  const vKey = `${main.width}×${main.height}|${plate.x}|${plate.y}|${plate.w}|${plate.h}`;
  if (holoVignette?.key !== vKey) {
    const cx = plate.x + plate.w / 2;
    const cy = plate.y + plate.h / 2;
    const reach = Math.hypot(plate.w, plate.h) * 0.62;
    const gradient = ctx.createRadialGradient(cx, cy, reach * 0.5, cx, cy, reach);
    gradient.addColorStop(0, `rgba(${GLASS},0)`);
    gradient.addColorStop(1, `rgba(${GLASS},0.15)`);
    holoVignette = { key: vKey, gradient };
  }
  ctx.fillStyle = holoVignette.gradient;
  ctx.fillRect(0, 0, main.width, main.height);
  ctx.restore();
}
