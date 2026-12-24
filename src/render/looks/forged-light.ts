import { COLORS } from '../../sim/config';
import type { AnyPowerUp } from '../../sim/powerups';
import { isTrailBreak } from '../../sim/physics';
import { createRng } from '../../sim/rng';
import { rgba } from '../color';
import { drawPowerUpSymbol } from '../powerup-art';
import { drawEngineFlame, hullPath } from '../ship';

/**
 * Field pieces of the forged look's light that have no classic counterpart to branch inside: they draw light (additive
 * halos, stacked strokes) where the classic look draws a plate and a line. Each draws round the origin, in the
 * caller's frame.
 */

const pickupHalos = new Map<string, HTMLCanvasElement>();
function pickupHaloSprite(color: string): HTMLCanvasElement {
  let c = pickupHalos.get(color);
  if (!c) {
    if (pickupHalos.size > 32) pickupHalos.clear();
    c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 7.5, 64, 64, 64);
    grad.addColorStop(0, rgba(color, 1));
    grad.addColorStop(1, rgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    pickupHalos.set(color, c);
  }
  return c;
}

const pickupBadges = new Map<string, HTMLCanvasElement>();
function pickupBadgeSprite(kind: AnyPowerUp, color: string, coin: CanvasImageSource | null, coinSpan: number): HTMLCanvasElement {
  const key = `${kind}|${color}|${coin ? coinSpan : 0}`;
  let c = pickupBadges.get(key);
  if (!c) {
    if (pickupBadges.size > 64) pickupBadges.clear();
    c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const s = 128 / 46;
    g.setTransform(s, 0, 0, s, 64, 64);
    if (coin) {
      g.drawImage(coin, -coinSpan / 2, -coinSpan / 2, coinSpan, coinSpan);
    } else {
      g.fillStyle = rgba(COLORS.plate, 0.55);
      g.beginPath();
      g.arc(0, 0, 15, 0, Math.PI * 2);
      g.fill();
    }
    g.globalCompositeOperation = 'lighter';
    for (const [width, alpha] of [[7, 0.1], [4, 0.2], [2, 0.95]] as const) {
      g.strokeStyle = rgba(color, alpha);
      g.lineWidth = width;
      g.beginPath();
      g.arc(0, 0, 15, 0, Math.PI * 2);
      g.stroke();
    }
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.fillStyle = color;
    for (const [width, alpha] of [[5, 0.14], [3, 0.3], [1.8, 1]] as const) {
      g.strokeStyle = rgba(width === 1.8 ? COLORS.bone : color, alpha);
      g.lineWidth = width;
      drawPowerUpSymbol(g, kind, 0, 0, 8);
    }
    pickupBadges.set(key, c);
  }
  return c;
}

/** A power-up lying on the field: a glowing ring with a pulsing halo, a dot circling it and the symbol lit from within. */
export function drawLightPickup(ctx: CanvasRenderingContext2D, kind: AnyPowerUp, color: string, time: number, pulse: number, coin: CanvasImageSource | null = null, coinSpan = 0): void {
  const baseAlpha = ctx.globalAlpha;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = baseAlpha * (0.32 + 0.14 * pulse);
  ctx.drawImage(pickupHaloSprite(color), -34, -34, 68, 68);
  ctx.globalAlpha = baseAlpha;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(pickupBadgeSprite(kind, color, coin, coinSpan), -23, -23, 46, 46);
  ctx.globalCompositeOperation = 'lighter';
  const a = time * 1.4;
  ctx.fillStyle = rgba(COLORS.bone, 0.9);
  ctx.beginPath();
  ctx.arc(Math.cos(a) * 15, Math.sin(a) * 15, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const selDots = new Map<string, HTMLCanvasElement>();
function selDotSprite(color: string): HTMLCanvasElement {
  let c = selDots.get(color);
  if (!c) {
    if (selDots.size > 32) selDots.clear();
    c = document.createElement('canvas');
    c.width = c.height = 24;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(12, 12, 0, 12, 12, 12);
    grad.addColorStop(0, rgba(color, 0.55));
    grad.addColorStop(1, rgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 24, 24);
    selDots.set(color, c);
  }
  return c;
}

/** The ship whose turn it is: a ring of dots circling it, each swelling in turn as a wave runs round the ring. */
export function drawLightSelection(ctx: CanvasRenderingContext2D, color: string, time: number): void {
  const dots = 12;
  const baseAlpha = ctx.globalAlpha;
  const sprite = selDotSprite(color);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(color, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 25, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < dots; i++) {
    const angle = (i / dots) * Math.PI * 2 + time * 0.8;
    const swell = 0.5 + 0.5 * Math.sin(time * 2.6 - i * 0.7);
    const x = Math.cos(angle) * (25 + 1.2 * swell);
    const y = Math.sin(angle) * (25 + 1.2 * swell);
    ctx.globalAlpha = baseAlpha * Math.min(1, 0.4 + swell);
    ctx.drawImage(sprite, x - 5, y - 5, 10, 10);
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = rgba(COLORS.bone, 0.7 + 0.3 * swell);
    ctx.beginPath();
    ctx.arc(x, y, 0.7 + 0.8 * swell, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A shot in flight: a bright core in a wide halo, and a short comet tail of the points it has just flown through. */
export function drawLightShot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, trail: readonly number[]): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const tail = Math.min(12, trail.length / 2 - 1);
  for (let k = 0; k < tail; k++) {
    const i = trail.length - 2 - k * 2;
    // A shot that was carried across a loop's edge has no tail across the field.
    if (i < 2 || isTrailBreak(trail, i, [])) continue;
    const f = 1 - k / tail;
    ctx.strokeStyle = rgba(color, 0.55 * f * f);
    ctx.lineWidth = 3.2 * f;
    ctx.beginPath();
    ctx.moveTo(trail[i - 2], trail[i - 1]);
    ctx.lineTo(trail[i], trail[i + 1]);
    ctx.stroke();
  }
  const halo = ctx.createRadialGradient(x, y, 0, x, y, 15);
  halo.addColorStop(0, rgba(COLORS.bone, 0.95));
  halo.addColorStop(0.25, rgba(color, 0.65));
  halo.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(x - 15, y - 15, 30, 30);
  ctx.restore();
}

/** The shield round a ship: a ring in light with a faint glow inside it. */
export function drawLightShield(ctx: CanvasRenderingContext2D, color: string, pulse: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(0, 0, 10, 0, 0, 27);
  glow.addColorStop(0, rgba(color, 0.02));
  glow.addColorStop(0.75, rgba(color, 0.14 + 0.06 * pulse));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(-27, -27, 54, 54);
  for (const [width, alpha] of [[5, 0.1], [3, 0.2], [1.4, 0.8]] as const) {
    ctx.strokeStyle = rgba(color, alpha * (0.8 + 0.2 * pulse));
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** A portal's bloom: a pulsing halo squeezed to the doorway's oval and a double rim in light. In the portal's frame. */
export function drawLightPortalGlow(ctx: CanvasRenderingContext2D, rx: number, ry: number, color: string, time: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.scale(rx / ry, 1);
  const pulse = 0.75 + 0.25 * Math.sin(time * 2.6);
  const halo = ctx.createRadialGradient(0, 0, ry * 0.8, 0, 0, ry * 2.1);
  halo.addColorStop(0, rgba(color, 0.32 * pulse));
  halo.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, ry * 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [width, alpha] of [[8, 0.07], [4.5, 0.14]] as const) {
    ctx.strokeStyle = rgba(color, alpha * pulse);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** A nebula lit from inside: a soft tinted glow over the haze and motes that drift and twinkle in it. */
export function drawLightNebulaGlow(ctx: CanvasRenderingContext2D, n: { x: number; y: number; radius: number; seed: number }, color: string, time: number): void {
  const rng = createRng(n.seed);
  ctx.save();
  ctx.translate(n.x, n.y);
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, n.radius);
  glow.addColorStop(0, rgba(color, 0.1));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, n.radius, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 26; i++) {
    const a = rng() * Math.PI * 2 + time * (0.03 + 0.05 * rng());
    const d = Math.sqrt(rng()) * n.radius * 0.85;
    const twinkle = 0.5 + 0.5 * Math.sin(time * (1 + 2 * rng()) + i * 3);
    ctx.fillStyle = rgba(COLORS.bone, 0.5 * twinkle);
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 0.7 + 0.8 * twinkle, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A planetary defense's bloom, in the defense's frame (turret at the origin, outside of the planet towards +x): the zones' rims in light. */
export function drawLightDefenseGlow(ctx: CanvasRenderingContext2D, color: string, radius: number, inner: number, middle: number, open: number, time: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const breathe = 0.7 + 0.3 * Math.sin(time * 2.4);
  for (const [width, alpha] of [[7, 0.06], [3.5, 0.12]] as const) {
    ctx.strokeStyle = rgba(color, alpha * breathe);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(0, 0, inner, Math.PI + open, Math.PI * 3 - open);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, middle, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  const bloom = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
  bloom.addColorStop(0, rgba(color, 0.5));
  bloom.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = bloom;
  ctx.fillRect(-16, -16, 32, 32);
  ctx.restore();
}

/**
 * A ship in light, in its own frame (centred, nose along +x): the classic hull in its solid colour, glowing the way
 * the player arrows of the menus do — a soft halo that breathes, a bloom hugging the silhouette and blinking wing lights — with an engine
 * plume behind it: a flame in three layers, always idling and roaring while the ship aims, and embers that fly off
 * the end and die. `thrust` is 0 (idle) to 1 (aiming); `phase` keeps the ships from flickering in step.
 */
export function drawLightShip(ctx: CanvasRenderingContext2D, color: string, time: number, thrust: number, phase: number): void {
  const breathe = 0.85 + 0.15 * Math.sin(time * 2.2 + phase);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // The glow: a wide soft halo, and the silhouette's own bloom (stacked wide strokes, which cost far less than shadowBlur).
  const halo = ctx.createRadialGradient(0, 0, 3, 0, 0, 30);
  halo.addColorStop(0, rgba(color, 0.3 * breathe));
  halo.addColorStop(0.5, rgba(color, 0.1 * breathe));
  halo.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(-30, -30, 60, 60);
  hullPath(ctx);
  ctx.lineJoin = 'round';
  for (const [width, alpha] of [[11, 0.05], [6.5, 0.09], [3.4, 0.15]] as const) {
    ctx.strokeStyle = rgba(color, alpha * breathe);
    ctx.lineWidth = width;
    ctx.stroke();
  }

  drawEngineFlame(ctx, color, time, thrust, phase);
  ctx.restore();

  // The hull: the colour brightening to the nose, a dark edge, a lit spine and a canopy with some depth.
  hullPath(ctx);
  const body = ctx.createLinearGradient(15, 0, -11, 0);
  body.addColorStop(0, rgba(COLORS.bone, 0.95));
  body.addColorStop(0.35, color);
  body.addColorStop(1, rgba(color, 0.78));
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = rgba(COLORS.plate, 0.85);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = rgba(COLORS.bone, 0.5);
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(-9, 0);
  ctx.stroke();
  const canopy = ctx.createLinearGradient(0, -2, 0, 2);
  canopy.addColorStop(0, COLORS.plateLift);
  canopy.addColorStop(1, COLORS.plate);
  ctx.fillStyle = canopy;
  ctx.beginPath();
  ctx.ellipse(4, 0, 3.4, 1.9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Wing lights, blinking in turn.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const side of [-1, 1]) {
    const on = 0.5 + 0.5 * Math.sin(time * 4 + phase + (side > 0 ? 0 : Math.PI));
    const light = ctx.createRadialGradient(-10.5, side * 10.5, 0, -10.5, side * 10.5, 4.5);
    light.addColorStop(0, rgba(COLORS.bone, 0.95 * on));
    light.addColorStop(0.35, rgba(color, 0.7 * on));
    light.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = light;
    ctx.fillRect(-15.5, side * 10.5 - 5, 10, 10);
  }
  ctx.restore();
}
