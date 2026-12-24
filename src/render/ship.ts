import { COLORS } from '../sim/config';
import { rgba } from './color';

/** Nose at +x. */
export const SHIP_HULL: [number, number][] = [
  [15, 0], [-2, -5], [-11, -11], [-7, -3.5], [-11, 0], [-7, 3.5], [-11, 11], [-2, 5],
];

const EMBERS = 6;

export function hullPath(ctx: CanvasRenderingContext2D): void {
  ctx.beginPath();
  SHIP_HULL.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

/** Pre-baked 3-layer flame sprite in normalized coordinates: x in [-1.25, 0] (relative to -9), y in [-1, 1]. */
const flameSprites = new Map<string, HTMLCanvasElement>();
const FLAME_W = 128;
const FLAME_H = 48;

function flameSprite(color: string): HTMLCanvasElement {
  let c = flameSprites.get(color);
  if (!c) {
    if (flameSprites.size > 32) flameSprites.clear();
    c = document.createElement('canvas');
    c.width = FLAME_W;
    c.height = FLAME_H;
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'lighter';
    // Map normalized x in [-1.25, +0.08] -> [0, FLAME_W], y in [-1, +1] -> [0, FLAME_H].
    const xMin = -1.25;
    const xMax = 0.08;
    const toX = (u: number) => ((u - xMin) / (xMax - xMin)) * FLAME_W;
    const toY = (v: number) => (v * 0.5 + 0.5) * FLAME_H;
    const x0 = toX(0.06);
    for (const [reach, half, from, alpha] of [
      [1.25, 1, color, 0.5],
      [0.85, 0.62, COLORS.sodium, 0.8],
      [0.45, 0.3, COLORS.bone, 0.95],
    ] as const) {
      const tipX = toX(-reach);
      const midX = toX(-reach * 0.5);
      const grad = g.createLinearGradient(toX(0), toY(0), tipX, toY(0));
      grad.addColorStop(0, rgba(from, alpha));
      grad.addColorStop(1, rgba(from, 0));
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x0, toY(-half));
      g.quadraticCurveTo(midX, toY(-half * 0.7), tipX, toY(0));
      g.quadraticCurveTo(midX, toY(half * 0.7), x0, toY(half));
      g.closePath();
      g.fill();
    }
    flameSprites.set(color, c);
  }
  return c;
}

const emberDots = new Map<string, HTMLCanvasElement>();
function emberDot(color: string): HTMLCanvasElement {
  let c = emberDots.get(color);
  if (!c) {
    if (emberDots.size > 32) emberDots.clear();
    c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d')!;
    g.fillStyle = color;
    g.beginPath();
    g.arc(8, 8, 7, 0, Math.PI * 2);
    g.fill();
    emberDots.set(color, c);
  }
  return c;
}

/**
 * The engine plume behind a ship, nose along +x: a flame in three layers that flickers, swells while aiming
 * and tapers to nothing, and embers that leave the end and burn out. Added to what is under it: the caller has
 * set 'lighter'.
 */
export function drawEngineFlame(ctx: CanvasRenderingContext2D, color: string, time: number, thrust: number, phase: number): void {
  const flicker = 0.75 + 0.25 * Math.sin(time * 31 + phase) * Math.sin(time * 17 + phase * 2);
  const len = (10 + 17 * thrust) * flicker;
  const wide = 3.4 + 1.2 * thrust;
  ctx.drawImage(flameSprite(color), -9 - len * 1.25, -wide, len * 1.33, wide * 2);
  // Embers: specks that leave the flame, wander sideways and burn out.
  const baseAlpha = ctx.globalAlpha;
  const dotA = emberDot(color);
  const dotB = emberDot(COLORS.sodium);
  const speed = 0.7 + 0.5 * thrust;
  const dist = 22 + 26 * thrust;
  const sway = 4 + 3 * thrust;
  const bright = 0.85 * (0.6 + 0.4 * flicker);
  for (let i = 0; i < EMBERS; i++) {
    const age = (time * speed + i / EMBERS + phase * 0.13) % 1;
    const ex = -10 - age * dist;
    const ey = Math.sin(i * 7.3 + phase + time * 2.4) * (1 + age * sway);
    const r = (1.6 * (1 - age) + 0.3) * (8 / 7);
    ctx.globalAlpha = baseAlpha * bright * (1 - age);
    ctx.drawImage(i % 2 ? dotB : dotA, ex - r, ey - r, r * 2, r * 2);
  }
  ctx.globalAlpha = baseAlpha;
}
