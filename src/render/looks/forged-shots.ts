import { COLORS } from '../../sim/config';
import { isTrailBreak, type Planet, type Wormhole } from '../../sim/physics';
import { hexToRgb, rgba } from '../color';
import { strokePolyline } from '../polyline';
import { drawSun, type GlowRing, type SunStyle } from '../sun';
import { RAMP_STEPS, sunBeat, sunKind, towardsGiant, type SunKind } from '../sun-kinds';
import { GLSL_HEAD, onScreen, pixelsOf, place, seedOffset, shadeKept, unit, type Uniforms } from './forged-gl';
import { lightParts } from './forged-parts';
import { drawForgedProminences, drawForgedProminencesFront } from './forged-sun';

/**
 * What flies in the forged look, and the sun it flies past. A shot is a white-hot core in a halo, with a glint across it
 * and a tapering tail of heat that sheds embers; its track cools towards where it began and is run along by pulses of
 * light; a plasma shot has wisps of charge orbiting it. The sun's surface and corona are shaders, at the size they are drawn and moving every frame;
 * without shaders it has its sprites and rays of light over them.
 */

/** A seeded [0, 1) for one slot, the same every frame. */
const slot = (n: number): number => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

/** The tail is this many points long at most. */
const TAIL = 26;
/** Smooth polyline chunks for shot tails and live trails: visually indistinguishable from per-segment strokes at >10× fewer stroke calls. */
const SHOT_BANDS = 4;
const TRAIL_BANDS = 5;

const shotHalos = new Map<string, HTMLCanvasElement>();
function shotHaloSprite(color: string): HTMLCanvasElement {
  let c = shotHalos.get(color);
  if (!c) {
    if (shotHalos.size > 32) shotHalos.clear();
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    grad.addColorStop(0, rgba(COLORS.bone, 0.95));
    grad.addColorStop(0.2, rgba(color, 0.7));
    grad.addColorStop(1, rgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    shotHalos.set(color, c);
  }
  return c;
}

const shotDots = new Map<string, HTMLCanvasElement>();
function shotDotSprite(color: string): HTMLCanvasElement {
  let c = shotDots.get(color);
  if (!c) {
    if (shotDots.size > 32) shotDots.clear();
    c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d')!;
    g.fillStyle = color;
    g.beginPath();
    g.arc(8, 8, 7, 0, Math.PI * 2);
    g.fill();
    shotDots.set(color, c);
  }
  return c;
}

const pulseBeads = new Map<string, HTMLCanvasElement>();
function pulseBeadSprite(color: string): HTMLCanvasElement {
  let c = pulseBeads.get(color);
  if (!c) {
    if (pulseBeads.size > 32) pulseBeads.clear();
    c = document.createElement('canvas');
    c.width = c.height = 24;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(12, 12, 0, 12, 12, 12);
    grad.addColorStop(0, rgba(COLORS.bone, 0.75));
    grad.addColorStop(1, rgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 24, 24);
    pulseBeads.set(color, c);
  }
  return c;
}

/** Precomputed stroke styles for a player's shot tail and live trail (zero per-frame `rgba()` string allocations). */
interface TrailPalette {
  oldGlow: string;
  oldLine: string;
  shotBand: string[][]; // [pass 0..2][band 0..SHOT_BANDS-1]
  trailOuter: string[]; // [band 0..TRAIL_BANDS-1]
  trailInner: string[]; // [band 0..TRAIL_BANDS-1]
}
const trailPalettes = new Map<string, TrailPalette>();
const SHOT_PASSES = [[4.6, 0.08, 0, 1], [2.2, 0.3, 0, 0.85], [0.9, 0.65, 1, 0.6]] as const;

function paletteOf(color: string): TrailPalette {
  let p = trailPalettes.get(color);
  if (!p) {
    if (trailPalettes.size > 32) trailPalettes.clear();
    const shotBand = SHOT_PASSES.map(([, alpha, white]) =>
      Array.from({ length: SHOT_BANDS }, (_, b) => {
        const f = 1 - (b + 0.5) / SHOT_BANDS;
        return white ? rgba(COLORS.bone, alpha * f * f * f) : rgba(color, alpha * f * f);
      }),
    );
    const trailOuter = Array.from({ length: TRAIL_BANDS }, (_, b) => {
      const f = (b + 0.5) / TRAIL_BANDS;
      return rgba(color, 0.08 + 0.2 * f);
    });
    const trailInner = Array.from({ length: TRAIL_BANDS }, (_, b) => {
      const f = (b + 0.5) / TRAIL_BANDS;
      return rgba(f > 0.6 ? COLORS.bone : color, 0.3 + 0.6 * f);
    });
    p = {
      oldGlow: rgba(color, 0.05),
      oldLine: rgba(color, 0.4),
      shotBand,
      trailOuter,
      trailInner,
    };
    trailPalettes.set(color, p);
  }
  return p;
}

/** Incremental Path2D cache for the settled "old" portion of a live trail (only appends newly settled points each frame). */
const oldTrailPaths = new WeakMap<number[], { path: Path2D; end: number; wormholes: number }>();

let glintBar: HTMLCanvasElement | null = null;
function glintBarSprite(): HTMLCanvasElement {
  if (!glintBar) {
    glintBar = document.createElement('canvas');
    glintBar.width = 64;
    glintBar.height = 8;
    const g = glintBar.getContext('2d')!;
    const grad = g.createLinearGradient(0, 4, 64, 4);
    grad.addColorStop(0, rgba(COLORS.bone, 0));
    grad.addColorStop(0.5, rgba(COLORS.bone, 0.5));
    grad.addColorStop(1, rgba(COLORS.bone, 0));
    g.strokeStyle = grad;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, 4);
    g.lineTo(64, 4);
    g.stroke();
  }
  return glintBar;
}

/** A shot in flight: a hot core, a glint, and a tail that tapers, cools towards its end and sheds embers. */
export function drawForgedShot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, trail: readonly number[], time: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const pal = paletteOf(color);
  const tail = Math.min(TAIL, trail.length / 2 - 1);
  // Three passes over the tail, wide and faint to thin and white-hot, each a little shorter than the one under it.
  if (tail > 0) {
    for (let pass = 0; pass < SHOT_PASSES.length; pass++) {
      const [width, , , reach] = SHOT_PASSES[pass];
      const from = Math.floor(tail * reach);
      if (from <= 0) continue;
      const bands = Math.min(SHOT_BANDS, from);
      const styles = pal.shotBand[pass];
      for (let b = 0; b < bands; b++) {
        const k0 = Math.floor((b * from) / bands);
        const k1 = Math.floor(((b + 1) * from) / bands);
        if (k1 <= k0) continue;
        const f = 1 - ((k0 + k1 - 1) * 0.5) / from;
        ctx.strokeStyle = styles[Math.min(SHOT_BANDS - 1, Math.floor((1 - f) * SHOT_BANDS))];
        ctx.lineWidth = width * f;
        ctx.beginPath();
        let started = false;
        for (let k = k0; k < k1; k++) {
          const i = trail.length - 2 - k * 2;
          if (i < 2 || isTrailBreak(trail, i, [])) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(trail[i], trail[i + 1]);
            started = true;
          }
          ctx.lineTo(trail[i - 2], trail[i - 1]);
        }
        if (started) ctx.stroke();
      }
    }
  }
  // Embers: specks that come off the tail, drift away from the line as they age and go out.
  const baseAlpha = ctx.globalAlpha;
  const boneDot = shotDotSprite(COLORS.bone);
  const colDot = shotDotSprite(color);
  for (let j = 0; j < 7; j++) {
    const age = (time * 1.3 + j / 7) % 1;
    const k = Math.min(tail - 1, Math.floor(age * tail));
    const i = trail.length - 2 - k * 2;
    if (i < 2) continue;
    const side = (slot(j + 1) - 0.5) * 2;
    const r = 0.9 * (1 - age * 0.6) * (8 / 7);
    ctx.globalAlpha = baseAlpha * 0.8 * (1 - age);
    ctx.drawImage(j % 3 === 0 ? boneDot : colDot, trail[i] + side * age * 6 - r, trail[i + 1] + (slot(j + 9) - 0.5) * age * 8 - r, r * 2, r * 2);
  }
  ctx.globalAlpha = baseAlpha;
  // The head: a halo that breathes, a core, and a glint of light across it.
  const pulse = 0.9 + 0.1 * Math.sin(time * 18 + x * 0.1);
  const haloR = (12 * pulse * 32) / 30;
  ctx.drawImage(shotHaloSprite(color), x - haloR, y - haloR, haloR * 2, haloR * 2);
  const bar = glintBarSprite();
  const len = 10 * pulse;
  const turn = time * 0.7;
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.drawImage(bar, -len, -1.35, len * 2, 2.7);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(bar, -len, -1.35, len * 2, 2.7);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(0, 0, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The recent stretch of a track is drawn in smooth bands so it brightens towards the shot. */
const RECENT = 70;

/**
 * The track of a shot in flight: the old part a single faint line, the last stretch brightening towards the shot and
 * thickening, and pulses of light running along it towards the shot. A plasma shot keeps the ribbon it already has.
 * Once the shot has ended, all of the track is the faint old part.
 */
export function drawForgedLiveTrail(ctx: CanvasRenderingContext2D, pts: number[], wormholes: readonly Wormhole[], color: string, plasma: boolean, time: number, ended: boolean): void {
  if (plasma) {
    lightParts.liveTrail!(ctx, pts, wormholes, color, plasma, time, ended);
    return;
  }
  const n = pts.length / 2;
  if (n < 2) return;
  const split = ended ? n - 1 : Math.max(1, n - RECENT);
  const pal = paletteOf(color);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // The old track: incrementally maintained Path2D so settled segments are never re-walked.
  const oldEnd = Math.min(pts.length, split * 2 + 2);
  if (oldEnd >= 4) {
    if (typeof Path2D === 'undefined') {
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = pal.oldGlow;
      ctx.lineWidth = 3.5;
      strokePolyline(ctx, pts, wormholes, oldEnd);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = pal.oldLine;
      ctx.lineWidth = 1;
      strokePolyline(ctx, pts, wormholes, oldEnd);
    } else {
      let cached = oldTrailPaths.get(pts);
      if (!cached || cached.end > oldEnd || cached.wormholes !== wormholes.length) {
        cached = { path: new Path2D(), end: 0, wormholes: wormholes.length };
        oldTrailPaths.set(pts, cached);
      }
      if (cached.end < oldEnd) {
        const p = cached.path;
        let i = cached.end;
        if (i === 0) {
          p.moveTo(pts[0], pts[1]);
          i = 2;
        }
        for (; i < oldEnd; i += 2) {
          if (isTrailBreak(pts, i, wormholes)) p.moveTo(pts[i], pts[i + 1]);
          else p.lineTo(pts[i], pts[i + 1]);
        }
        cached.end = oldEnd;
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = pal.oldGlow;
      ctx.lineWidth = 3.5;
      ctx.stroke(cached.path);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = pal.oldLine;
      ctx.lineWidth = 1;
      ctx.stroke(cached.path);
    }
  }
  if (ended) {
    ctx.restore();
    return;
  }
  // The recent track: hotter and thicker the nearer the shot, batched into smooth multi-segment polylines.
  ctx.globalCompositeOperation = 'lighter';
  const count = n - split;
  const bands = Math.min(TRAIL_BANDS, count);
  for (let b = 0; b < bands; b++) {
    const k0 = split + Math.floor((b * count) / bands);
    const k1 = split + Math.floor(((b + 1) * count) / bands);
    if (k1 <= k0) continue;
    const f = ((k0 + k1 - 1) * 0.5 - split + 1) / count;
    const si = Math.min(TRAIL_BANDS - 1, Math.floor(f * TRAIL_BANDS));
    ctx.beginPath();
    let started = false;
    for (let k = k0; k < k1; k++) {
      const idx = k * 2;
      if (isTrailBreak(pts, idx, wormholes)) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(pts[idx - 2], pts[idx - 1]);
        started = true;
      }
      ctx.lineTo(pts[idx], pts[idx + 1]);
    }
    if (!started) continue;
    ctx.strokeStyle = pal.trailOuter[si];
    ctx.lineWidth = 2 + 2.2 * f;
    ctx.stroke();
    ctx.strokeStyle = pal.trailInner[si];
    ctx.lineWidth = 0.9 + 0.7 * f;
    ctx.stroke();
  }
  // Pulses: three bright beads that run from the muzzle's end of the glowing stretch to the shot, and start again.
  const span = Math.min(n - 1, RECENT * 2);
  const bead = pulseBeadSprite(color);
  const prevAlpha = ctx.globalAlpha;
  for (let p = 0; p < 3; p++) {
    const at = n - 1 - span + ((time * 38 + (p * span) / 3) % span);
    const k = Math.min(n - 1, Math.max(1, Math.floor(at)));
    if (isTrailBreak(pts, k * 2, wormholes)) continue;
    const f = (k - (n - 1 - span)) / span;
    ctx.globalAlpha = prevAlpha * f;
    ctx.drawImage(bead, pts[k * 2] - 3, pts[k * 2 + 1] - 3, 6, 6);
  }
  ctx.globalAlpha = prevAlpha;
  ctx.restore();
}

/** A plasma shot: a halo, a lumpy body that wobbles, a white core and wisps of charge that orbit it. */
export function drawForgedPlasmaShot(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
  lightParts.plasmaShot!(ctx, x, y, time);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const heat = ctx.createRadialGradient(x, y, 4, x, y, 26);
  heat.addColorStop(0, 'rgba(34,228,255,0.3)');
  heat.addColorStop(1, 'rgba(34,228,255,0)');
  ctx.fillStyle = heat;
  ctx.fillRect(x - 26, y - 26, 52, 52);
  // Wisps of charge orbit the core: each a curved tail that thins and fades behind a bright head, on its own slowly breathing orbit.
  ctx.lineCap = 'round';
  const WISPS = 3;
  const STEPS = 9;
  for (let w = 0; w < WISPS; w++) {
    const dir = w % 2 ? -1 : 1;
    const head = time * (3.2 + w * 0.7) * dir + (w / WISPS) * Math.PI * 2;
    const orbit = 9 + w * 2.2 + Math.sin(time * 2.3 + w * 2.1) * 1.6;
    for (let k = 0; k < STEPS; k++) {
      const f = 1 - k / STEPS;
      const a0 = head - dir * k * 0.17;
      const a1 = head - dir * (k + 1) * 0.17;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a0) * orbit, y + Math.sin(a0) * orbit * 0.85);
      ctx.lineTo(x + Math.cos(a1) * orbit, y + Math.sin(a1) * orbit * 0.85);
      ctx.strokeStyle = `rgba(34,228,255,${0.4 * f * f})`;
      ctx.lineWidth = 2.6 * f;
      ctx.stroke();
      ctx.strokeStyle = `rgba(224,255,255,${0.85 * f * f})`;
      ctx.lineWidth = 0.9 * f;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** The ball: the same folding gas as the sprite in `sun.ts`, with fine cells of rising gas and slow dark spots on it, read on a sphere and dimmed to the edge, in the colours of the sun's kind. */
const SURFACE_SHADER = `${GLSL_HEAD}
uniform float uTime;
uniform float uSeed;
uniform float uGiant;
uniform vec3 uRamp[5];
uniform float uSpots;
uniform float uGrain;
uniform float uChurn;
vec3 ramp(float h) {
  vec3 c = mix(uRamp[0], uRamp[1], smoothstep(${RAMP_STEPS[0].toFixed(2)}, ${RAMP_STEPS[1].toFixed(2)}, h));
  c = mix(c, uRamp[2], smoothstep(${RAMP_STEPS[1].toFixed(2)}, ${RAMP_STEPS[2].toFixed(2)}, h));
  c = mix(c, uRamp[3], smoothstep(${RAMP_STEPS[2].toFixed(2)}, ${RAMP_STEPS[3].toFixed(2)}, h));
  return mix(c, uRamp[4], smoothstep(${RAMP_STEPS[3].toFixed(2)}, ${RAMP_STEPS[4].toFixed(2)}, h));
}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float rr = dot(p, p);
  float r = sqrt(rr);
  if (r >= 1.0) {
    outColor = vec4(0.0);
    return;
  }
  float z = sqrt(1.0 - rr);
  vec3 n = vec3(p, z);
  vec3 ng = n * uGrain;
  float t = uTime * 0.16 * uChurn;
  vec3 o = vec3(uSeed);
  vec2 q = vec2(fbm(ng * 1.9 + o + vec3(t, 0.0, 0.0), 4), fbm(ng * 1.9 - o + vec3(0.0, t * 0.8, 4.0), 4));
  float f = fbm(ng * 2.8 + vec3(q * 2.6, t * 0.6) + o, 5);
  // The cells are ridges of a fine noise, carried along by the same flow.
  float cells = 1.0 - abs(2.0 * fbm(ng * 16.0 + vec3(q * 5.0, t * 3.0) + o, 3) - 1.0);
  // Spots: a few small ones on any star, wide dark freckles on a spotted one, each with a lighter rim round its dark middle.
  float field = fbm(n * 3.4 + vec3(-t * 0.25, 0.0, 7.0) + o, 3);
  float from = mix(0.66, 0.58, uSpots);
  float umbra = smoothstep(from + 0.04, from + 0.1, field);
  float penumbra = smoothstep(from, from + 0.04, field);
  float spots = penumbra * 0.45 + umbra * 0.55;
  float temp = (0.12 + 1.05 * pow(f, 1.4) + 0.16 * (cells - 0.7)) * (0.5 + 0.5 * sqrt(z)) * (1.0 - 0.62 * uGiant) * (1.0 - mix(0.45, 0.65, uSpots) * spots);
  float a = 1.0 - smoothstep(0.97, 1.0, r);
  outColor = vec4(ramp(temp) * a, a);
}`;

/** How bright the turning light is over the streamers. */
const TURNING = 0.6;

/** The corona: streamers that bend with the distance and run outwards, over a glow that thins out, from the kind's colour at the surface to its colour far out (a yellow sun's white-gold, orange, then deep red). */
const CORONA_SHADER = `${GLSL_HEAD}
uniform float uTime;
uniform float uSeed;
uniform float uReach;
uniform float uFlare;
uniform float uGiant;
uniform vec3 uNear;
uniform vec3 uFar;
uniform float uChurn;
float turn(float a, float rho) {
  float th = a + rho * 0.22;
  float broad = fbm(vec3(cos(th) * 1.7 + 4.0 + uSeed, sin(th) * 1.7, rho * 0.18), 3);
  float fine = fbm(vec3(cos(th) * 4.6, sin(th) * 4.6 + 9.0, rho * 0.35 + uSeed), 3);
  return pow(smoothstep(0.3, 0.78, broad * 0.65 + fine * 0.35), 1.5);
}
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uReach;
  float rho = length(p);
  float outward = rho - uTime * 0.09 * uChurn;
  float a0 = atan(p.y, p.x);
  float a1 = a0 + rho * 0.22 + uTime * 0.02;
  float a2 = a0 - rho * 0.16 - uTime * 0.034;
  // On a circle, so the angle has no seam.
  float broad = fbm(vec3(cos(a1) * 1.7 + uSeed, sin(a1) * 1.7, outward * 0.22), 4);
  float fine = fbm(vec3(cos(a2) * 5.2, sin(a2) * 5.2 + uSeed, outward * 0.5), 4);
  float ray = pow(smoothstep(0.3, 0.76, broad * 0.62 + fine * 0.38), 1.5);
  float falloff = exp(-(rho - 1.0) * 1.1);
  float glow = 0.12 * exp(-(rho - 1.0) * 1.9);
  float fade = (1.0 - smoothstep(uReach * 0.7, uReach, rho)) * smoothstep(0.85, 1.05, rho);
  // The turning light (as Einfach draws it): two layers of bent rays that keep their shape and turn slowly against each
  // other, each swelling and ebbing on its own beat.
  float turning = (turn(a0 - uTime * 0.02 * uChurn, rho) * 0.9 * (0.82 + 0.18 * sin(uTime * 0.5))
    + turn(a0 + uTime * 0.034 * uChurn - 2.1, rho) * 0.55 * (0.82 + 0.18 * sin(uTime * 0.5 + 6.3))) * falloff * ${TURNING.toFixed(2)};
  float k = min(1.0, ((ray * falloff * 0.8 + glow) * (1.0 + uFlare * 0.7) + turning) * fade);
  float h = min(1.0, (rho - 1.0) / 1.9);
  vec3 near = mix(uNear, vec3(255, 150, 110) / 255.0, uGiant);
  vec3 far = mix(uFar, vec3(170, 30, 16) / 255.0, uGiant);
  vec3 c = mix(near, far, h);
  outColor = vec4(c * k, k);
}`;

/** The largest the ball and the corona are worked out at, in pixels. */
const SURFACE_LIMIT = 512;
const CORONA_LIMIT = 400;
/** How often they are worked out again: both churn slowly, and what is between is the picture kept. */
const SUN_HZ = 20;
/** The corona's reach in radii when calm, as in `sun.ts`: the shader's own coordinates. */
const CORONA_REACH = 3.6;

/** Whether the corona just drawn is the shader's: that one has streamers and turning light of its own, so no rays go over it. */
let streamers = false;

/** A kind's colours and pace, set for both shaders. */
function setKind(u: Uniforms, kind: SunKind): void {
  kind.ramp.forEach((c, i) => u.v3(`uRamp[${i}]`, unit(c)));
  u.v3('uNear', unit(kind.corona[0]));
  u.v3('uFar', unit(kind.corona[1]));
  u.f('uSpots', kind.spots);
  u.f('uGrain', kind.grain);
  u.f('uChurn', kind.churn);
}

/** How far the wash of light round a sun reaches (radii), and how many stops the one gradient of all its glow has. */
const WASH_REACH = 15;
const GLOW_STOPS = 26;
/** The most pixels across the glow's picture is painted at. */
const GLOW_LIMIT = 512;

/** A ring's light at `r`, premultiplied, added to `sum`. */
function addRing(sum: number[], ring: GlowRing, r: number): void {
  if (r >= ring.outer) return;
  const t = Math.max(0, (r - ring.inner) / (ring.outer - ring.inner));
  const stops = ring.stops;
  let i = 1;
  while (i < stops.length - 1 && stops[i][0] < t) i++;
  const [t0, c0, a0] = stops[i - 1];
  const [t1, c1, a1] = stops[i];
  const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
  const p = hexToRgb(c0), q = hexToRgb(c1);
  const pa = a0 * (1 - f), qa = a1 * f;
  for (let c = 0; c < 3; c++) sum[c] += p[c] * pa + q[c] * qa;
}

/** The glow's pictures, by their stops: a pulsing or flaring sun paints a new one as it changes, a steady one keeps its own. */
const glowPictures = new Map<string, HTMLCanvasElement>();

/**
 * The glow round the sun and the wash of light it throws over the field, as one picture: the rings are all round the
 * same middle, so their sum is one gradient of many stops. Such a gradient is dear per pixel and these cover most of the
 * screen, so it is painted small and drawn up to size, where each pixel costs one look into the picture; one by one,
 * the rings would each be laid over most of the screen.
 */
function drawGlow(ctx: CanvasRenderingContext2D, rings: readonly GlowRing[], { R, giant, kind, flare, beat }: { R: number; giant: number; kind: SunKind; flare: number; beat: number }): boolean {
  const outer = Math.max(R * WASH_REACH, ...rings.map((ring) => ring.outer));
  if (!onScreen(ctx, 0, 0, outer)) return true;
  // A quarter of the pixels it covers, at most: it is all soft light.
  const size = Math.max(128, Math.min(GLOW_LIMIT, Math.ceil(pixelsOf(ctx, outer * 2) / 4 / 64) * 64));
  // Cheap quantized lookup key avoids 135 hexToRgb parses + 27 string allocations on steady frames.
  const fastKey = `${size}|${R.toFixed(1)}|${Math.round(giant * 40)}|${kind.wash}|${Math.round(flare * 40)}|${Math.round(beat * 40)}|${rings.length}`;
  let picture = glowPictures.get(fastKey);
  if (!picture) {
    const wash = giant > 0.3 ? '#ff5a3c' : `#${kind.wash.split(',').map((c) => Number(c).toString(16).padStart(2, '0')).join('')}`;
    const all: GlowRing[] = [...rings, { inner: R, outer: R * WASH_REACH, stops: [[0, wash, 0.045 * (1 + flare * 0.9) * beat], [1, wash, 0]] }];
    const stops: string[] = [];
    const sum = [0, 0, 0];
    for (let k = 0; k <= GLOW_STOPS; k++) {
      // Close together near the ball, where the glow changes fast.
      const at = (k / GLOW_STOPS) ** 2;
      sum[0] = sum[1] = sum[2] = 0;
      for (const ring of all) addRing(sum, ring, at * outer);
      const a = Math.min(1, Math.max(sum[0], sum[1], sum[2]) / 255);
      const scale = a > 0 ? 1 / a : 0;
      stops.push(`rgba(${Math.round(sum[0] * scale)},${Math.round(sum[1] * scale)},${Math.round(sum[2] * scale)},${a.toFixed(3)})`);
    }
    // The oldest picture's canvas is painted over, so a sun that changes every frame makes no new ones.
    const oldest = glowPictures.size >= 6 ? glowPictures.keys().next().value! : null;
    picture = (oldest && glowPictures.get(oldest)) || document.createElement('canvas');
    if (oldest) glowPictures.delete(oldest);
    picture.width = picture.height = size;
    const g = picture.getContext('2d')!;
    const half = size / 2;
    const gradient = g.createRadialGradient(half, half, 0, half, half, half);
    stops.forEach((color, k) => gradient.addColorStop((k / GLOW_STOPS) ** 2, color));
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
    glowPictures.set(fastKey, picture);
  }
  ctx.drawImage(picture, -outer, -outer, outer * 2, outer * 2);
  return true;
}

const sunStyle: SunStyle = {
  glow: drawGlow,
  prominences: drawForgedProminences,
  prominencesFront: drawForgedProminencesFront,
  corona(ctx, seed, reach, time, flare, giant) {
    streamers = true;
    if (!onScreen(ctx, 0, 0, reach)) return true;
    const pixels = pixelsOf(ctx, reach * 2);
    const shaded = shadeKept(`corona:${seed}`, time, SUN_HZ, CORONA_SHADER, pixels, pixels, CORONA_LIMIT, (u) => {
      setKind(u, towardsGiant(sunKind({ seed }), giant));
      u.f('uTime', time);
      u.f('uSeed', seedOffset(seed));
      u.f('uReach', CORONA_REACH);
      u.f('uFlare', flare);
      u.f('uGiant', giant);
    });
    if (!shaded) return (streamers = false);
    place(ctx, shaded, -reach, -reach, reach * 2, reach * 2);
    return true;
  },
  surface(ctx, seed, R, time, giant) {
    if (!onScreen(ctx, 0, 0, R)) return true;
    const pixels = pixelsOf(ctx, R * 2);
    const shaded = shadeKept(`surface:${seed}`, time, SUN_HZ, SURFACE_SHADER, pixels, pixels, SURFACE_LIMIT, (u) => {
      setKind(u, towardsGiant(sunKind({ seed }), giant));
      u.f('uTime', time);
      u.f('uSeed', seedOffset(seed));
      u.f('uGiant', giant);
    });
    if (!shaded) return false;
    place(ctx, shaded, -R, -R, R * 2, R * 2);
    return true;
  },
};

/**
 * The sun with light thrown off it, in its kind's colour: a wide wash over the field round it (in its glow) and, without
 * shaders, rays that turn slowly against each other (the shaded corona turns its own). `flare` (the storm) makes it all stronger.
 */
export function drawForgedSun(ctx: CanvasRenderingContext2D, sun: Planet, time: number, alpha: number, stormFlare: number): void {
  drawSun(ctx, sun, time, alpha, stormFlare, sunStyle);
  if (streamers) return;
  const R = sun.radius;
  const giant = sun.giant ?? 0;
  const kind = sunKind(sun);
  const beat = sunBeat(kind, sun.seed, time);
  const flare = Math.max(stormFlare, beat.flare);
  const warm = giant > 0.3 ? '255,90,60' : kind.wash;
  ctx.save();
  ctx.translate(sun.x, sun.y);
  ctx.globalCompositeOperation = 'lighter';
  const strength = alpha * (1 + flare * 0.9) * beat.glow;
  // The rays: tapering wedges of light out of the middle, in two layers that turn against each other.
  for (const [count, spin, reach, base] of [[11, 0.018, 9, 0.028], [7, -0.027, 6.5, 0.02]] as const) {
    ctx.save();
    ctx.rotate(time * spin + count);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + (slot(k + count) - 0.5) * 0.35;
      const width = 0.05 + slot(k * 3 + count) * 0.07;
      const length = R * reach * (0.65 + 0.35 * slot(k * 5 + count + 3)) * (1 + flare * 0.5);
      const breathe = 0.7 + 0.3 * Math.sin(time * (0.6 + slot(k + 20)) + k);
      const ray = ctx.createRadialGradient(0, 0, R * 0.9, 0, 0, length);
      ray.addColorStop(0, `rgba(${warm},${base * breathe * strength})`);
      ray.addColorStop(1, `rgba(${warm},0)`);
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, length, a - width, a + width);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
}
