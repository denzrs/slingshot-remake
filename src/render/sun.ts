import type { Planet } from '../sim/physics';
import { rgba } from './color';
import { fbm } from './noise';
import { renderSunCoronaGl, renderSunPlasmaGl } from './sun-gl';
import { RAMP_STEPS, sunBeat, sunKind, towardsGiant, type SunKind } from './sun-kinds';

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The plasma is worked out on a small grid and drawn up to the sun's size: it is all soft flow, so nothing is lost. */
const PLASMA = 120;
/** How often the surface is worked out again (s): the flow is slow, so this is plenty. */
const PLASMA_STEP = 1 / 24;

interface Plasma {
  canvas: HTMLCanvasElement;
  img: ImageData | null;
  at: number;
}
const plasmas = new Map<number, Plasma>();

/** Precomputed sphere geometry for the CPU plasma fallback (avoids 14k Math.hypot/sqrt calls every tick). */
let plasmaGrid: { idx: Int32Array; x: Float32Array; y: Float32Array; z: Float32Array; limb: Float32Array; alpha: Uint8Array; count: number } | null = null;
function getPlasmaGrid() {
  if (plasmaGrid) return plasmaGrid;
  const max = PLASMA * PLASMA;
  const idx = new Int32Array(max);
  const gx = new Float32Array(max);
  const gy = new Float32Array(max);
  const gz = new Float32Array(max);
  const limb = new Float32Array(max);
  const alpha = new Uint8Array(max);
  let count = 0;
  for (let py = 0; py < PLASMA; py++) {
    const y = ((py + 0.5) / PLASMA) * 2 - 1;
    for (let px = 0; px < PLASMA; px++) {
      const x = ((px + 0.5) / PLASMA) * 2 - 1;
      const rr = Math.hypot(x, y);
      if (rr >= 1) continue;
      const z = Math.sqrt(1 - rr * rr);
      idx[count] = (py * PLASMA + px) * 4;
      gx[count] = x;
      gy[count] = y;
      gz[count] = z;
      limb[count] = 0.5 + 0.5 * Math.sqrt(z);
      alpha[count] = Math.round(255 * smooth(1, 0.97, rr));
      count++;
    }
  }
  return (plasmaGrid = { idx, x: gx, y: gy, z: gz, limb, alpha, count });
}

/**
 * The sun's surface at `time`: gas that flows. One flow field warps another, so the gas folds in on itself and
 * churns; it is hot and bright in the middle of a fold and cool and dark in the seams, and the edge is dimmed and
 * reddened as on a ball seen from outside. Rendered on WebGL2 when available (same hash/fbm), falling back to CPU.
 */
function plasma(seed: number, time: number, giant = 0): HTMLCanvasElement {
  const kind = towardsGiant(sunKind({ seed }), giant);
  let p = plasmas.get(seed);
  if (!p) {
    if (plasmas.size > 8) plasmas.clear();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PLASMA;
    p = { canvas, img: null, at: -Infinity };
    plasmas.set(seed, p);
  }
  if (time >= p.at && time - p.at < PLASMA_STEP) return p.canvas;
  p.at = time;
  if (renderSunPlasmaGl(p.canvas, PLASMA, seed, time, giant, kind)) return p.canvas;
  p.img ??= p.canvas.getContext('2d')!.createImageData(PLASMA, PLASMA);
  const t = time * 0.16 * kind.churn;
  const g = kind.grain;
  const g19 = 1.9 * g;
  const g28 = 2.8 * g;
  const giantCool = 1 - 0.62 * giant;
  const spotThr = 0.6 + 0.08 * (1 - kind.spots);
  const ramp = kind.ramp;
  const data = p.img.data;
  const grid = getPlasmaGrid();
  for (let k = 0; k < grid.count; k++) {
    const x = grid.x[k];
    const y = grid.y[k];
    const z = grid.z[k];
    const qx = fbm(x * g19 + t, y * g19, z * g19, seed, 3);
    const qy = fbm(x * g19, y * g19 + t * 0.8, z * g19 + 4, seed + 7, 3);
    const f = fbm(x * g28 + qx * 2.6 + 1.7, y * g28 + qy * 2.6 + 9.2, z * g28 + t * 0.6, seed + 13, 3);
    const spot = kind.spots > 0 ? kind.spots * smooth(spotThr, 0.7, fbm(x * 3.4 - t * 0.25, y * 3.4, z * 3.4 + 7, seed + 21, 3)) : 0;
    const temp = (0.12 + 1.05 * Math.pow(f, 1.4)) * grid.limb[k] * giantCool * (1 - 0.5 * spot);
    const tx = temp <= 0 ? 0 : temp >= 1 ? 1 : temp;
    let r0 = ramp[4][0], g0 = ramp[4][1], b0 = ramp[4][2];
    for (let s = 1; s < RAMP_STEPS.length; s++) {
      if (tx <= RAMP_STEPS[s]) {
        const frac = (tx - RAMP_STEPS[s - 1]) / (RAMP_STEPS[s] - RAMP_STEPS[s - 1]);
        const a = ramp[s - 1], b = ramp[s];
        r0 = a[0] + (b[0] - a[0]) * frac;
        g0 = a[1] + (b[1] - a[1]) * frac;
        b0 = a[2] + (b[2] - a[2]) * frac;
        break;
      }
    }
    const i = grid.idx[k];
    data[i] = r0;
    data[i + 1] = g0;
    data[i + 2] = b0;
    data[i + 3] = grid.alpha[k];
  }
  p.canvas.getContext('2d')!.putImageData(p.img, 0, 0);
  return p.canvas;
}

/** How far the corona sprite reaches, in sun radii, and how many pixels across it is. */
const CORONA_REACH = 3.6;
const CORONA_TEX = 400;

/**
 * The corona, drawn once per sun in polar terms: a soft glow that thins out with distance, and rays of gas along it that
 * bend a little with the distance, from a noise on the angle. White-gold at the surface, orange, then deep red.
 */
function makeCorona(seed: number, giant: number): HTMLCanvasElement {
  const kind = towardsGiant(sunKind({ seed }), giant);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CORONA_TEX;
  if (renderSunCoronaGl(canvas, CORONA_TEX, CORONA_REACH, seed, kind)) return canvas;
  const [near, far] = kind.corona;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(CORONA_TEX, CORONA_TEX);
  for (let py = 0; py < CORONA_TEX; py++) {
    for (let px = 0; px < CORONA_TEX; px++) {
      const u = (((px + 0.5) / CORONA_TEX) * 2 - 1) * CORONA_REACH;
      const v = (((py + 0.5) / CORONA_TEX) * 2 - 1) * CORONA_REACH;
      const rho = Math.hypot(u, v);
      if (rho >= CORONA_REACH || rho < 0.85) continue;
      // The angle, bent by the distance so the rays curve; read as a circle so there is no seam.
      const bend = rho * 0.22;
      const theta = Math.atan2(v, u) + bend;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const broad = fbm(c * 1.7 + 4, s * 1.7, rho * 0.18, seed + 5, 3);
      const fine = fbm(c * 4.6, s * 4.6 + 9, rho * 0.35, seed + 13, 3);
      const ray = Math.pow(smooth(0.3, 0.78, broad * 0.65 + fine * 0.35), 1.5);
      const falloff = Math.exp(-(rho - 1) * 1.1);
      const glow = 0.16 * Math.exp(-(rho - 1) * 1.9);
      const a = Math.min(1, (ray * falloff * 0.9 + glow) * smooth(CORONA_REACH, CORONA_REACH * 0.7, rho) * smooth(0.85, 1.05, rho));
      const t = Math.min(1, (rho - 1) / 1.9);
      const i = (py * CORONA_TEX + px) * 4;
      img.data[i] = mix(near[0], far[0], t);
      img.data[i + 1] = mix(near[1], far[1], t);
      img.data[i + 2] = mix(near[2], far[2], t);
      img.data[i + 3] = 255 * a;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const coronas = new Map<string, HTMLCanvasElement>();

/** A seeded [0, 1) for one slot of a sun's loose parts (streamers, loops), the same on every screen. */
const slot = (seed: number, k: number): number => {
  const h = Math.sin((seed + k * 0.618) * 127.1) * 43758.5453;
  return h - Math.floor(h);
};

const LOOPS = 4;

/** One ring of the glow round a sun: a radial gradient from `inner` to `outer` (the colour at 0 fills what is inside), each stop at, colour, alpha. */
export interface GlowRing {
  inner: number;
  outer: number;
  stops: readonly (readonly [number, string, number])[];
}

/** Parts of the sun a look draws itself, in the sun's frame; each says false when it could not, and the sprite is drawn instead. */
export interface SunStyle {
  /** The corona, out to `reach` from the middle, added up as light. */
  corona(ctx: CanvasRenderingContext2D, seed: number, reach: number, time: number, flare: number, giant: number): boolean;
  /** The ball, of radius `R`. */
  surface(ctx: CanvasRenderingContext2D, seed: number, R: number, time: number, giant: number): boolean;
  /** The glow round the ball, its rings added up as light (concentric, so they can be one gradient); false draws them one by one. */
  glow?(ctx: CanvasRenderingContext2D, rings: readonly GlowRing[], sun: { R: number; giant: number; kind: SunKind; flare: number; beat: number }): boolean;
  /** Magnetic arches behind the ball, added up as light; false keeps the drawn arches. */
  prominences?(ctx: CanvasRenderingContext2D, seed: number, R: number, time: number, flare: number, giant: number): boolean;
  /** Near-side magnetic plasma over the finished sphere, in the same local frame. */
  prominencesFront?(ctx: CanvasRenderingContext2D, seed: number, R: number, time: number, flare: number, giant: number): void;
}

/**
 * The sun of the Solar System mode: a ball of flowing plasma that folds and churns, a thin chromosphere round it,
 * magnetic loops that rise off the surface and fall back, a corona of curving rays, and a wide glow, all in the colours
 * of its kind (`sun-kinds`: yellow, orange, a red dwarf that flares on its own, a hot blue-white star, a pulsing one).
 * `flare` (0 → 1) is the storm breaking out: the glow swells, the loops leap high and the disc whitens. A sun turning
 * into a red giant (`sun.giant`, 0 → 1) cools whatever its kind: its surface reddens, its middle dims and a deep red glow spreads round it.
 */
export function drawSun(ctx: CanvasRenderingContext2D, sun: Planet, time: number, alpha = 1, stormFlare = 0, style?: SunStyle): void {
  const R = sun.radius;
  const seed = sun.seed;
  const giant = sun.giant ?? 0;
  const kind = towardsGiant(sunKind(sun), giant);
  const beat = sunBeat(kind, seed, time);
  const flare = Math.max(stormFlare, beat.flare);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(sun.x, sun.y);
  ctx.globalCompositeOperation = 'lighter';

  // The glow: a tight bright one under a wide, deeper one; a pulsing star's breathes with it. A red giant has a deep red
  // swollen glow under them, and its glows are deep red whatever the star was.
  const swell = 1 + flare * 0.9;
  const rings: GlowRing[] = [];
  if (giant > 0) rings.push({ inner: R * 0.8, outer: R * 2.4, stops: [[0, '#c41e0c', 0.45 * giant], [1, '#5a0804', 0]] });
  const glows = giant > 0.3
    ? ([[7, 0.2, '#ff3a1c', '#8a1008'], [3.2, 0.42, '#ff5a2a', '#c8200c'], [1.7, 0.5, '#ff8a5a', '#ff3a1c']] as const)
    : ([[7, 0.2, ...kind.glows[0]], [3.2, 0.42, ...kind.glows[1]], [1.7, 0.5, ...kind.glows[2]]] as const);
  for (const [reach, strength, inner, outer] of glows) {
    const s = strength * beat.glow;
    rings.push({ inner: R * 0.7, outer: R * reach * (reach > 3 ? 1 : swell), stops: [[0, inner, Math.min(1, s * swell)], [0.35, outer, s * 0.3 * swell], [1, outer, 0]] });
  }
  if (!style?.glow?.(ctx, rings, { R, giant, kind, flare, beat: beat.glow })) {
    for (const ring of rings) {
      const halo = ctx.createRadialGradient(0, 0, ring.inner, 0, 0, ring.outer);
      for (const [at, color, a] of ring.stops) halo.addColorStop(at, rgba(color, a));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, ring.outer, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // The corona: its rays turn slowly, two layers against each other, and swell and ebb.
  const reach = R * CORONA_REACH * kind.reach * (1 + flare * 0.45) * (0.9 + 0.1 * beat.glow);
  if (!style?.corona(ctx, seed, reach, time, flare, giant)) {
    // Its colours slide to a red giant's in a few steps, each drawn once.
    const step = Math.round(Math.min(1, giant * 1.6) * 4) / 4;
    const key = `${seed}:${step}`;
    let corona = coronas.get(key);
    if (!corona) {
      if (coronas.size > 8) coronas.clear();
      coronas.set(key, (corona = makeCorona(seed, step / 1.6)));
    }
    for (const [spin, turn0, strength] of [[0.02, 0, 0.9], [-0.034, 2.1, 0.55]] as const) {
      ctx.save();
      ctx.rotate(time * spin * kind.churn + turn0);
      ctx.globalAlpha = alpha * Math.min(1, strength * beat.glow * (0.82 + 0.18 * Math.sin(time * 0.5 + turn0 * 3)) * (1 + flare * 0.7));
      ctx.drawImage(corona, -reach, -reach, reach * 2, reach * 2);
      ctx.restore();
    }
  }
  ctx.globalAlpha = alpha;

  // Magnetic loops: arches that rise off the surface, hang there a while, and sink back, each on its own beat.
  if (!style?.prominences?.(ctx, seed, R, time, flare, giant)) {
    ctx.lineCap = 'round';
    const [loopBody, loopMid, loopThread] = kind.loops;
    for (let i = 0; i < LOOPS; i++) {
      const period = 11 + slot(seed, i + 80) * 9;
      const cycle = (time / period + slot(seed, i + 90)) % 1;
      const life = Math.sin(Math.PI * cycle) ** 1.6;
      const lift = Math.min(1, life + flare * 0.9);
      if (lift < 0.04) continue;
      const a0 = slot(seed, i + 100) * Math.PI * 2 + time * 0.01 + Math.floor(time / period + slot(seed, i + 90)) * 2.3;
      const span = 0.3 + slot(seed, i + 110) * 0.45;
      const a1 = a0 + span;
      const rise = R * (0.55 + slot(seed, i + 120) * 0.55) * lift * (1 + flare);
      const mid = a0 + span / 2;
      const base = (a: number, r: number): [number, number] => [Math.cos(a) * r, Math.sin(a) * r];
      const [x0, y0] = base(a0, R * 0.96);
      const [x1, y1] = base(a1, R * 0.96);
      const [cx0, cy0] = base(a0 + span * 0.12, R + rise * 1.35);
      const [cx1, cy1] = base(a1 - span * 0.12, R + rise * 1.35);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(cx0, cy0, cx1, cy1, x1, y1);
      ctx.strokeStyle = rgba(loopBody, 0.14 * lift);
      ctx.lineWidth = R * 0.34;
      ctx.stroke();
      ctx.strokeStyle = rgba(loopMid, 0.5 * lift);
      ctx.lineWidth = R * 0.12;
      ctx.stroke();
      ctx.strokeStyle = rgba(loopThread, 0.45 * lift);
      ctx.lineWidth = R * 0.04;
      ctx.stroke();
      // A glint where the arch peaks.
      const [px, py] = base(mid, R + rise);
      const spark = ctx.createRadialGradient(px, py, 0, px, py, R * 0.3);
      spark.addColorStop(0, rgba(loopThread, 0.55 * lift));
      spark.addColorStop(1, rgba(loopMid, 0));
      ctx.fillStyle = spark;
      ctx.beginPath();
      ctx.arc(px, py, R * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'source-over';

  // The chromosphere: a thin rim just outside the ball.
  const chromo = ctx.createRadialGradient(0, 0, R * 0.96, 0, 0, R * 1.14);
  chromo.addColorStop(0, rgba(kind.chromosphere, 0));
  chromo.addColorStop(0.3, rgba(kind.chromosphere, 0.8));
  chromo.addColorStop(1, rgba(kind.chromosphere, 0));
  ctx.fillStyle = chromo;
  ctx.beginPath();
  ctx.arc(0, 0, R * 1.14, 0, Math.PI * 2);
  ctx.fill();

  // The surface: flowing plasma.
  if (!style?.surface(ctx, seed, R, time, giant)) ctx.drawImage(plasma(seed, time, giant), -R, -R, R * 2, R * 2);
  // A red giant's surface is red all through: tinted over (only the disc, so the field round it keeps its colour).
  if (giant > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = rgba('#ff4a30', giant * 0.85);
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Light from inside: a hot pulsing middle, a bright thin rim, and in a flare the whole disc whitens.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.globalCompositeOperation = 'lighter';
  const pulse = (0.85 + 0.15 * Math.sin(time * 1.3)) * beat.glow;
  const [centre, half, edge] = kind.core;
  const core = ctx.createRadialGradient(-R * 0.12, -R * 0.14, 0, 0, 0, R);
  core.addColorStop(0, rgba(centre, Math.min(1, (0.34 * pulse * (1 - 0.7 * giant) + flare * 0.5) * alpha)));
  core.addColorStop(0.55, rgba(half, (0.1 + flare * 0.3) * alpha));
  core.addColorStop(1, rgba(edge, 0));
  ctx.fillStyle = core;
  ctx.fillRect(-R, -R, R * 2, R * 2);
  const rim = ctx.createRadialGradient(0, 0, R * 0.78, 0, 0, R);
  rim.addColorStop(0, rgba(edge, 0));
  rim.addColorStop(1, rgba(half, 0.32 * alpha));
  ctx.fillStyle = rim;
  ctx.fillRect(-R, -R, R * 2, R * 2);
  ctx.restore();
  style?.prominencesFront?.(ctx, seed, R, time, flare, giant);
  ctx.restore();
}

/** How many pixels across the planetary nebula's sprite is, and how far it reaches round its star when grown. */
const NEBULA_TEX = 320;
export const NEBULA_REACH = 270;

/**
 * The planetary nebula, drawn once per star: a shell of glowing gas, thicker on two opposite sides so it reads as a
 * ring seen at a slant. Faint blue-green gas fills the middle, the shell burns teal into pink, and its outer rim is
 * deep red; noise tears the shell into knots and filaments, so no two look alike.
 */
function makePlanetaryNebula(seed: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = NEBULA_TEX;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(NEBULA_TEX, NEBULA_TEX);
  for (let py = 0; py < NEBULA_TEX; py++) {
    for (let px = 0; px < NEBULA_TEX; px++) {
      const u = ((px + 0.5) / NEBULA_TEX) * 2 - 1;
      const v = ((py + 0.5) / NEBULA_TEX) * 2 - 1;
      const n = fbm(u * 2.4 + 3, v * 2.4, 0.7, seed + 31, 4);
      const fine = fbm(u * 7, v * 7, 1.9, seed + 47, 3);
      // A slanted ring: an ellipse, its radius pushed in and out by the noise.
      const rr = Math.hypot(u, v / 0.78) * (0.92 + 0.22 * n);
      if (rr >= 1) continue;
      const shell = Math.exp(-(((rr - 0.62) / 0.16) ** 2));
      const rim = Math.exp(-(((rr - 0.82) / 0.07) ** 2));
      const core = 0.22 * smooth(0.65, 0.1, rr);
      // Brighter where the ring is seen edge-on (left and right), torn into knots by the fine noise.
      const ends = 0.6 + 0.4 * Math.abs(u) / Math.max(0.01, Math.hypot(u, v));
      const knots = 0.45 + 0.9 * smooth(0.35, 0.75, fine);
      const gas = shell * ends * knots;
      const t = smooth(0.45, 0.8, rr);
      const i = (py * NEBULA_TEX + px) * 4;
      img.data[i] = Math.min(255, mix(90, 255, t) * gas + 255 * rim * 0.9 + 120 * core);
      img.data[i + 1] = Math.min(255, mix(220, 90, t) * gas + 60 * rim + 200 * core);
      img.data[i + 2] = Math.min(255, mix(210, 150, t) * gas + 90 * rim + 255 * core);
      img.data[i + 3] = 255 * Math.min(1, gas * 0.85 + rim * 0.5 * knots + core) * smooth(1, 0.9, rr);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const planetaryNebulae = new Map<number, HTMLCanvasElement>();

/** How far the pulsar's beams reach. */
export const PULSAR_BEAM = 200;

/**
 * The pulsar's beams, round the star at the origin of `ctx` and added up as light: two narrow cones, opposite each
 * other, sweeping round like a lighthouse's. Every look's remnant has them.
 */
export function drawPulsarBeams(ctx: CanvasRenderingContext2D, seed: number, time: number): void {
  const turn = time * 2.6 + slot(seed, 3) * Math.PI;
  for (const side of [0, Math.PI]) {
    ctx.save();
    ctx.rotate(turn + side);
    const cone = ctx.createLinearGradient(0, 0, PULSAR_BEAM, 0);
    cone.addColorStop(0, rgba('#e8f4ff', 0.55));
    cone.addColorStop(0.4, rgba('#8ec8ff', 0.18));
    cone.addColorStop(1, rgba('#62b6ff', 0));
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(PULSAR_BEAM, -PULSAR_BEAM * 0.07);
    ctx.lineTo(PULSAR_BEAM, PULSAR_BEAM * 0.07);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/**
 * What a supernova leaves: a neutron star in a planetary nebula. `age` is the seconds since it was left. The nebula
 * blows out fast from the blast and slows as it spreads, then drifts and breathes; the star is a tiny blue-white
 * point with a halo that throbs, and two pulsar beams sweep round it like a lighthouse's.
 */
export function drawNeutronStar(ctx: CanvasRenderingContext2D, star: Planet, time: number, age: number, alpha = 1): void {
  const seed = star.seed;
  let nebula = planetaryNebulae.get(seed);
  if (!nebula) {
    if (planetaryNebulae.size > 8) planetaryNebulae.clear();
    planetaryNebulae.set(seed, (nebula = makePlanetaryNebula(seed)));
  }
  ctx.save();
  ctx.translate(star.x, star.y);
  ctx.globalCompositeOperation = 'lighter';

  // The nebula: out from the blast, easing to a stop, then slowly turning and breathing.
  const grown = 1 - Math.pow(1 - Math.min(1, age / 3.5), 3);
  const reach = NEBULA_REACH * (0.15 + 0.85 * grown) * (1 + 0.025 * Math.sin(time * 0.6));
  ctx.save();
  ctx.rotate(slot(seed, 7) * Math.PI + time * 0.015);
  ctx.globalAlpha = alpha * Math.min(1, age / 0.8) * 0.9;
  ctx.drawImage(nebula, -reach, -reach, reach * 2, reach * 2);
  ctx.restore();

  ctx.globalAlpha = alpha * Math.min(1, age / 1.2);
  drawPulsarBeams(ctx, seed, time);

  // The star: a hard white point in a blue halo that throbs with every sweep.
  const R = star.radius;
  const throb = 0.75 + 0.25 * Math.sin(time * 5.2);
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 6);
  halo.addColorStop(0, rgba('#ffffff', 0.95));
  halo.addColorStop(0.18, rgba('#cfe6ff', 0.8 * throb));
  halo.addColorStop(0.5, rgba('#62b6ff', 0.25 * throb));
  halo.addColorStop(1, rgba('#3a6aff', 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, R * 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
