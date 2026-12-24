import { COLORS, type EdgeMode, type FieldSize } from '../sim/config';
import { createRng } from '../sim/rng';
import { plateUnits } from './layout';
import { rgba } from './color';
import type { LookPainter } from './looks/painter';

export interface View {
  /** CSS pixel size of the canvas. */
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  /** CSS pixels per field unit, and the field's top-left in CSS pixels. */
  scale: number;
  offsetX: number;
  offsetY: number;
  /** Held upright on a phone, the HUD gets this box (above the controls, the whole width) instead of the field's. */
  stage?: { x: number; y: number; w: number; h: number };
  /** The field is turned a quarter round (its left side at the bottom): see `layout.ts`. */
  rotated?: boolean;
  /** How big the field on screen is (`FIELD` when left out). */
  field?: FieldSize;
}

/**
 * The static plate behind everything: ink gradient, stars, emulsion grain, whatever the look adds behind them and its
 * border (the plotter frame with registration marks, in the engraved plan). Rebuilt only on resize, when edges change or
 * the look does.
 */
export function renderBackdrop(view: View, edges: EdgeMode, painter: Pick<LookPainter, 'backdropArt' | 'border'>, drawFrame = true): HTMLCanvasElement {
  const { cssWidth, cssHeight, dpr, scale, offsetX, offsetY } = view;
  const plate = plateUnits(!!view.rotated, view.field);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);

  const cx = offsetX + (plate.w * scale) / 2;
  const cy = offsetY + (plate.h * scale) / 2;
  const g = ctx.createRadialGradient(cx, cy * 0.9, 0, cx, cy, Math.hypot(cssWidth, cssHeight) * 0.62);
  g.addColorStop(0, COLORS.plateLift);
  g.addColorStop(1, COLORS.plate);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const rng = createRng(0x5eed);
  // Emulsion grain: bucket into 8 alpha levels (step 0.00375 < 1/255 = bit-identical 8-bit pixels) so 14k grains take 8 fills instead of 14,400 fillRect calls.
  const grains = Math.round((cssWidth * cssHeight) / 90);
  const GRAIN_BUCKETS = 8;
  const bucketCoords: number[][] = Array.from({ length: GRAIN_BUCKETS }, () => []);
  for (let i = 0; i < grains; i++) {
    const u = rng();
    const gx = rng() * cssWidth;
    const gy = rng() * cssHeight;
    const b = Math.min(GRAIN_BUCKETS - 1, (u * GRAIN_BUCKETS) | 0);
    bucketCoords[b].push(gx, gy);
  }
  for (let b = 0; b < GRAIN_BUCKETS; b++) {
    const coords = bucketCoords[b];
    if (!coords.length) continue;
    ctx.fillStyle = rgba(COLORS.bone, 0.012 + ((b + 0.5) / GRAIN_BUCKETS) * 0.03);
    ctx.beginPath();
    for (let j = 0; j < coords.length; j += 2) ctx.rect(coords[j], coords[j + 1], 1, 1);
    ctx.fill();
  }
  // Stars: mostly pin-pricks, a few bright ones with a soft halo.
  const stars = Math.round((cssWidth * cssHeight) / 2600);
  for (let i = 0; i < stars; i++) {
    const x = rng() * cssWidth;
    const y = rng() * cssHeight;
    const m = Math.pow(rng(), 3);
    const r = 0.35 + m * 1.1;
    if (m > 0.55) {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 5);
      halo.addColorStop(0, rgba(COLORS.bone, 0.22));
      halo.addColorStop(1, rgba(COLORS.bone, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(x - r * 5, y - r * 5, r * 10, r * 10);
    }
    ctx.fillStyle = rgba(rng() < 0.15 ? COLORS.sodium : COLORS.bone, 0.35 + m * 0.6);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  painter.backdropArt(ctx, cssWidth, cssHeight);
  if (drawFrame) painter.border(ctx, { scale, offsetX, offsetY, plate, cssWidth, cssHeight }, edges);
  return canvas;
}

/** The engraved border: ruler ticks, registration marks in the corners, a solid line along the wall when shots bounce, a dashed one along the edge of a loop. */
export function drawPlotterFrame(ctx: CanvasRenderingContext2D, { scale, offsetX: ox, offsetY: oy, plate }: { scale: number; offsetX: number; offsetY: number; plate: { w: number; h: number } }, edges: EdgeMode): void {
  const W = plate.w * scale;
  const H = plate.h * scale;
  ctx.save();
  ctx.translate(ox, oy);
  ctx.lineWidth = 1;

  // A wall is a solid line; the edge of a loop is dashed, because a shot flies through it.
  if (edges !== 'void') {
    ctx.strokeStyle = rgba(COLORS.line, edges === 'wall' ? 0.6 : 0.5);
    ctx.lineWidth = 1.5;
    if (edges === 'loop') ctx.setLineDash([9, 7]);
    ctx.strokeRect(0.75, 0.75, W - 1.5, H - 1.5);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  }

  // Ruler ticks every 40 field units, longer every 200.
  ctx.strokeStyle = rgba(COLORS.line, 0.45);
  ctx.beginPath();
  for (let u = 40; u < plate.w; u += 40) {
    const len = u % 200 === 0 ? 9 : 4;
    const x = Math.round(u * scale) + 0.5;
    ctx.moveTo(x, 0); ctx.lineTo(x, len);
    ctx.moveTo(x, H); ctx.lineTo(x, H - len);
  }
  for (let u = 40; u < plate.h; u += 40) {
    const len = u % 200 === 0 ? 9 : 4;
    const y = Math.round(u * scale) + 0.5;
    ctx.moveTo(0, y); ctx.lineTo(len, y);
    ctx.moveTo(W, y); ctx.lineTo(W - len, y);
  }
  ctx.stroke();

  // Registration marks in the corners.
  ctx.strokeStyle = rgba(COLORS.bone, 0.4);
  for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H]]) {
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.moveTo(x - 13, y); ctx.lineTo(x + 13, y);
    ctx.moveTo(x, y - 13); ctx.lineTo(x, y + 13);
    ctx.stroke();
  }
  ctx.restore();
}
