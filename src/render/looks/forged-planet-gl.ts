import { LIGHT, smoothstep } from '../planet-common';
import { GLSL_HEAD, GLSL_NOISE_EXACT, prepareStageViewport, shade, spriteStageOf, type Shaded, type Stage, type Uniforms } from './forged-gl';

/** The most hits an unstable planet shows cracks for: the biggest planet breaks at its ninth. */
export const MAX_IMPACTS = 8;
/** A map shines by itself where its colour, weighed by the planet's key (red above blue for lava), stands this high (0 → 1): from the first, in full at the second. */
export const EMIT_FROM = 0.3;
export const EMIT_FULL = 0.75;
/** A map is water, and mirrors the sun, where its colour weighed by the wet key (blue above red for a sea) stands this high. */
export const WET_FROM = 0.08;
export const WET_FULL = 0.25;
/** How tight the sun's glint on water is. */
export const GLINT_POWER = 90;
/**
 * A thin film on a surface (a crystal world's), as oil on water: the light it mirrors comes back in the colours its thickness
 * and the angle favour. It lies in crystal plates, each a little wedged its own way, so its colours run in bands turned and
 * shifted from plate to plate, and it thickens and thins with the ground under it, so the bands swirl with it; it parts
 * along the plates' seams. Each plate also tilts a little its own way, so it catches the light brighter or darker than its
 * neighbours, and its seams are grooves.
 *
 * Its refractive index; its thickness (nm) at its thinnest, how much more the plates' bands and the ground add (a couple of
 * orders of colour: thicker films wash out to white); how many bands run across the planet's radius; how far a
 * plate's bands may be shifted against its neighbours' (in bands); how many plates across the planet's radius, and how far
 * the ground pushes them out of true (in plates); how far a plate tilts and how dark a seam's groove is; how much more vivid
 * than the plain interference it is shown; and how broad the sun's mirror it shows in is (space is black: a film shows only
 * where it mirrors the sun, as the sea does in a sunglint). How much of the ground's own light it takes there is `FILM_VEIL`.
 */
export const FILM_N = 1.45;
export const FILM_BASE = 200;
export const FILM_SPAN = 180;
export const FILM_SWIRL = 700;
export const FILM_BANDS = 3;
export const FILM_JUMP = 0.5;
export const FILM_CELLS = 3;
export const FILM_WARP = 1.2;
export const FILM_TILT = 0.22;
export const FILM_GROOVE = 0.2;
export const FILM_VIVID = 1.4;
export const FILM_POWER = 8;
export const FILM_VEIL = 0.3;

/** Red, green and blue light's wavelengths (nm). */
const FILM_WAVES = [650, 530, 450];

/**
 * The film at a point of the planet's sphere, in its own frame (turning with it), where the ground stands `height` (0 → 1,
 * the blurred map): its thickness (nm) in `out[0]`; in `out[1]` 1 on a plate, 0 on the seam between two; in `out[2]` how
 * much brighter (or darker, below 1) the plate's tilt and its seam make the ground. The plates are the cells round points
 * scattered through space, one to each cube of a grid, cut by the sphere (so they close up all round it, with no seam of
 * their own), pushed about by the ground; each plate's point, bands and tilt are hashed from its cube, in whole numbers so
 * the shader (`FILM_GLSL`) finds the same.
 */
export function filmAt(x: number, y: number, z: number, height: number, out: number[]): void {
  const warp = (height - 0.5) * FILM_WARP;
  const px = x * FILM_CELLS + warp;
  const py = y * FILM_CELLS - warp;
  const pz = z * FILM_CELLS + warp;
  const cx = Math.floor(px);
  const cy = Math.floor(py);
  const cz = Math.floor(pz);
  let near = 1e9;
  let next = 1e9;
  let id = 0;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      for (let k = -1; k <= 1; k++) {
        const h = cellHash(cx + i, cy + j, cz + k);
        const dx = cx + i + hashPart(h, 1) - px;
        const dy = cy + j + hashPart(h, 2) - py;
        const dz = cz + k + hashPart(h, 3) - pz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < near) [next, near, id] = [near, d, h];
        else if (d < next) next = d;
      }
    }
  }
  // Each plate's bands run along a direction of its own, shifted against its neighbours'; it leans to the light or from it.
  const ux = hashPart(id, 4) * 2 - 1;
  const uy = hashPart(id, 5) * 2 - 1;
  const uz = hashPart(id, 6) * 2 - 1;
  const t = ((x * ux + y * uy + z * uz) / (Math.hypot(ux, uy, uz) || 1)) * FILM_BANDS + hashPart(id, 7) * FILM_JUMP;
  out[0] = FILM_BASE + FILM_SPAN * Math.abs((t - Math.floor(t)) * 2 - 1) + FILM_SWIRL * height;
  out[1] = smoothstep(0, 0.05, (Math.sqrt(next) - Math.sqrt(near)) / 2);
  out[2] = (1 + FILM_TILT * (hashPart(id, 8) * 2 - 1)) * (1 - FILM_GROOVE * (1 - out[1]));
}

/** A cube of the plates' grid, hashed (32 bits). */
function cellHash(x: number, y: number, z: number): number {
  let h = (Math.imul(x + 1000, 73856093) ^ Math.imul(y + 1000, 19349663) ^ Math.imul(z + 1000, 83492791)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** The `k`th value (0 → 1) drawn from a hash. */
function hashPart(h: number, k: number): number {
  let v = (h ^ Math.imul(k, 668265263)) >>> 0;
  v = Math.imul(v ^ (v >>> 15), 2246822519) >>> 0;
  v = Math.imul(v ^ (v >>> 13), 3266489917) >>> 0;
  return ((v ^ (v >>> 16)) & 0xffff) / 65535;
}

/** `filmAt` in the shader. */
const FILM_GLSL = `
uint cellHash(ivec3 c) {
  uint h = (uint(c.x + 1000) * 73856093u) ^ (uint(c.y + 1000) * 19349663u) ^ (uint(c.z + 1000) * 83492791u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}

float hashPart(uint h, uint k) {
  uint v = h ^ (k * 668265263u);
  v = (v ^ (v >> 15u)) * 2246822519u;
  v = (v ^ (v >> 13u)) * 3266489917u;
  return float((v ^ (v >> 16u)) & 0xffffu) / 65535.0;
}

vec3 filmAt(vec3 q, float height) {
  float warp = (height - 0.5) * ${FILM_WARP};
  vec3 p = q * ${FILM_CELLS}.0 + vec3(warp, -warp, warp);
  ivec3 c = ivec3(floor(p));
  float near = 1e9;
  float next = 1e9;
  uint id = 0u;
  for (int i = -1; i <= 1; i++) {
    for (int j = -1; j <= 1; j++) {
      for (int k = -1; k <= 1; k++) {
        ivec3 at = c + ivec3(i, j, k);
        uint h = cellHash(at);
        vec3 d = vec3(at) + vec3(hashPart(h, 1u), hashPart(h, 2u), hashPart(h, 3u)) - p;
        float dd = dot(d, d);
        if (dd < near) { next = near; near = dd; id = h; }
        else if (dd < next) next = dd;
      }
    }
  }
  vec3 dir = vec3(hashPart(id, 4u), hashPart(id, 5u), hashPart(id, 6u)) * 2.0 - 1.0;
  float t = dot(q, dir) / max(length(dir), 1e-4) * ${FILM_BANDS}.0 + hashPart(id, 7u) * ${FILM_JUMP};
  float onPlate = smoothstep(0.0, 0.05, (sqrt(next) - sqrt(near)) * 0.5);
  return vec3(${FILM_BASE}.0 + ${FILM_SPAN}.0 * abs(fract(t) * 2.0 - 1.0) + ${FILM_SWIRL}.0 * height, onPlate,
    (1.0 + ${FILM_TILT} * (hashPart(id, 8u) * 2.0 - 1.0)) * (1.0 - ${FILM_GROOVE} * (1.0 - onPlate)));
}
`;

/** The film's colour (0 → 1 each) at a thickness (nm), seen at `cos` of the angle from straight down. Written into `out`. */
export function filmColour(thick: number, cos: number, out: number[]): void {
  const path = 2 * FILM_N * thick * Math.sqrt(1 - (1 - cos * cos) / (FILM_N * FILM_N));
  for (let c = 0; c < 3; c++) out[c] = 0.5 + 0.5 * Math.cos((Math.PI * 2 * path) / FILM_WAVES[c]);
  const grey = (out[0] + out[1] + out[2]) / 3;
  for (let c = 0; c < 3; c++) out[c] = Math.min(1, Math.max(0, grey + (out[c] - grey) * FILM_VIVID));
}

/**
 * The sphere and cloud of a forged planet as a shader, the same picture as `paintSurface` and `paintClouds` in
 * `forged-planet.ts`, with what those could not afford: the limb lit by the depth of air the
 * eye looks through (out past the disc too), and the map's own light and dark read as relief where the light comes low.
 * An unstable planet's crust breaks open round where it was hit, along the fissures of the Blender crack map, with magma glowing in them.
 */
const PLANET_SHADER = `${GLSL_HEAD}
uniform sampler2D uMap;
uniform sampler2D uCloud;
uniform sampler2D uCity;
uniform float uHalf;
uniform float uR;
uniform float uLod;
uniform vec2 uSpin;
uniform vec2 uTilt;
uniform vec3 uLight;
uniform vec3 uGain;
uniform vec3 uRim;
uniform vec3 uDusk;
uniform vec3 uNight;
uniform vec3 uCityLight;
uniform vec3 uCloudColour;
uniform float uSpecular;
uniform float uFilm;
uniform float uRelief;
uniform float uAir;
uniform float uHasCloud;
uniform float uHasCity;
uniform vec3 uEmitKey;
uniform float uEmit;
uniform float uEmitNight;
uniform vec3 uWetKey;
uniform float uWet;
uniform float uBand;
uniform float uSurfaceTurn;
uniform float uCloudTurn;
uniform float uPhase;
uniform float uShadow;
uniform float uShadowDepth;
uniform sampler2D uCracks;
uniform float uCrackLod;
uniform int uHits;
/** Each hit: where it struck, as a point on the disc (x, y), how far the surface had turned then (z) and how long ago it was (w, s). */
uniform vec4 uImpact[${MAX_IMPACTS}];
/** How near the planet is to breaking (0 → 1), and how bright its magma is now: the warning's pulse. */
uniform float uDanger;
uniform float uGlow;

/** How high the air reaches, in radii. */
const float SHELL = 0.1;

float luma(vec3 c) {
  return dot(c, vec3(0.3, 0.55, 0.15));
}
${FILM_GLSL}
/** A point of the disc (p, its depth nz) as longitude and latitude of the map, before the planet's turn. */
vec2 mapAt(vec2 p, float nz) {
  float ty = p.y * uTilt.x + nz * uTilt.y;
  float tz = -p.y * uTilt.y + nz * uTilt.x;
  float tx = p.x * uSpin.x + tz * uSpin.y;
  float tzz = -p.x * uSpin.y + tz * uSpin.x;
  return vec2(atan(tx, tzz) / 6.2831853 + 0.5, 0.5 + asin(clamp(ty, -1.0, 1.0)) / 3.1415927);
}

/** A place on the map as a point of the unit sphere. */
vec3 onSphere(float u, float v) {
  float lon = u * 6.2831853;
  float lat = (v - 0.5) * 3.1415927;
  return vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
}

/** A point of the disc on the turning surface's map. */
vec2 surfaceAt(vec2 p) {
  vec2 at = mapAt(p, sqrt(max(0.0, 1.0 - dot(p, p))));
  float wave = sin(at.y * 9.424778 + uPhase);
  return vec2(at.x + uSurfaceTurn * (1.0 + uBand * 0.5 * wave), at.y);
}

/** The map's brightness at a point of the disc, taken as height. Read from a blurred level of the map: its sharp coasts would speckle. */
float heightAt(vec2 p) {
  return luma(textureLod(uMap, surfaceAt(p), uLod + 2.0).rgb);
}

void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uHalf;
  float rr = dot(p, p);
  float dist = sqrt(rr);
  float top = (1.0 + SHELL) * (1.0 + SHELL);
  float deepest = sqrt(top - 1.0);
  vec2 side = p / max(dist, 1e-4);
  float sunward = dot(side, uLight.xy);
  // Past the disc: the air seen edge on, lit on the side the light is on.
  float beyond = dist >= 1.0 ? sqrt(max(0.0, top - rr)) / deepest : 0.0;
  float haze = beyond * beyond * beyond * smoothstep(-0.5, 0.7, sunward) * 0.2 * uAir;
  vec3 outer = uRim * haze;
  float outerA = haze;
  float cover = 1.0 - smoothstep(1.0 - 1.0 / uR, 1.0 + 1.0 / uR, dist);
  float nz = sqrt(max(0.0, 1.0 - rr));
  vec3 n = vec3(p, nz);
  // The point on the sphere, turned about the vertical by the seed and tipped by the tilt, as longitude and latitude.
  vec2 at = mapAt(p, nz);
  float u = at.x;
  float v = at.y;
  float wave = sin(v * 9.424778 + uPhase);
  float surfaceU = u + uSurfaceTurn * (1.0 + uBand * 0.5 * wave);
  float cloudU = u + uCloudTurn * (1.0 + uBand * 0.8 * wave);

  // The crack map turns with the surface. Its edges are kept a pixel wide, whatever the planet's size. The derivatives are taken before anything returns: they need every pixel of a quad to be here.
  vec3 crack = uHits > 0 ? textureLod(uCracks, vec2(surfaceU, v), uCrackLod).rgb : vec3(1.0);
  vec2 crackAa = max(fwidth(crack.rg), vec2(1e-3));
  if (cover <= 0.0) {
    outColor = vec4(outer, outerA);
    return;
  }
  vec3 albedo = min(vec3(1.0), textureLod(uMap, vec2(surfaceU, v), uLod).rgb * uGain);
  // Relief: the height's slope across the disc tilts the surface towards or from the light. It is measured a texel of the
  // blurred level apart, so it runs smoothly from texel to texel; the screen's derivatives held it flat over each texel and
  // each block of 2 × 2 pixels, which tiled a big planet in squares.
  vec2 slope = vec2(0.0);
  if (uRelief != 0.0) {
    float apart = 6.2831853 * exp2(uLod + 2.0) / float(textureSize(uMap, 0).x);
    vec2 dx = vec2(apart, 0.0);
    vec2 dy = vec2(0.0, apart);
    slope = vec2(heightAt(p + dx) - heightAt(p - dx), heightAt(p + dy) - heightAt(p - dy)) / (2.0 * apart) * 0.04;
  }
  vec3 bumped = normalize(n - vec3(slope, 0.0) * uRelief);
  float lam = dot(n, uLight);
  float lamBumped = dot(bumped, uLight);
  float lit = clamp(0.06 + 0.98 * pow(max(0.0, lamBumped), 0.85), 0.0, 1.0);

  float cloud = uHasCloud * texture(uCloud, vec2(cloudU, v)).r;
  float shadow = 1.0 - uHasCloud * uShadowDepth * texture(uCloud, vec2(cloudU - uShadow, v)).r * (0.4 + 0.6 * lit);
  vec3 ground = mix(uNight, albedo * shadow, lit);

  // Night: the lights of settlements, under the cloud.
  float night = (1.0 - smoothstep(-0.3, 0.05, lam)) * 0.95;
  ground += uCityLight * uHasCity * texture(uCity, vec2(surfaceU, v)).r * night;
  // What of the map shines by itself (lava's melt, by day and by night; a machine's lamps and a living world's veins, at night), under its smoke.
  float emit = uEmit * smoothstep(${EMIT_FROM.toFixed(2)}, ${EMIT_FULL.toFixed(2)}, dot(albedo, uEmitKey)) * mix(1.0, night / 0.95, uEmitNight);
  ground = max(ground, albedo * emit * 1.1);

  // The cloud, lit like the sphere under it.
  float shadeCloud = 0.12 + 0.88 * lit;
  float cloudA = cloud * (0.25 + 0.75 * lit);
  vec3 col = mix(ground, uCloudColour * shadeCloud, cloudA);

  // The depth of air along the eye's ray, deepest at the limb; going red towards dusk, as the light there has come through the most air itself.
  float depth = clamp((sqrt(top - rr) - nz) / deepest, 0.0, 1.0);
  float sunlit = smoothstep(-0.25, 0.6, lam);
  float dusk = smoothstep(-0.14, 0.0, lam) * (1.0 - smoothstep(0.0, 0.32, lam));
  // Some of it stays on the night side, so the dark limb still shows against the sky and the planet stays round.
  vec3 air = mix(uRim, uDusk, dusk * 0.7) * depth * depth * (0.3 + 0.7 * sunlit) * mix(0.32, 0.75, uAir);
  col += air;
  col += uDusk * dusk * 0.22;
  vec3 halfway = normalize(uLight + vec3(0.0, 0.0, 1.0));
  col += vec3(uSpecular * pow(max(0.0, dot(bumped, halfway)), 36.0));
  // Water mirrors the sun: a tight glint, on the flat sphere (a sea has no relief), under the cloud.
  float wet = uWet * smoothstep(${WET_FROM.toFixed(2)}, ${WET_FULL.toFixed(2)}, dot(albedo, uWetKey));
  col += vec3(1.0, 0.96, 0.88) * wet * pow(max(0.0, dot(n, halfway)), ${GLINT_POWER}.0) * (1.0 - cloudA);
  // A thin film (a crystal world's): the sun's broad mirror in it comes back in rainbow bands, as on oil over water, in
  // plates that turn with the ground, swirled by it; the colours shift with the angle.
  if (uFilm > 0.0) {
    vec3 plate = filmAt(onSphere(surfaceU, v), heightAt(p));
    float thick = plate.x;
    // The plates' relief: each tilted its own way to the light (on the lit side), its seams grooves.
    col *= mix(1.0, plate.z, smoothstep(-0.05, 0.3, lam));
    float cosT = sqrt(1.0 - (1.0 - nz * nz) / (${FILM_N} * ${FILM_N}));
    vec3 film = 0.5 + 0.5 * cos(6.2831853 * 2.0 * ${FILM_N} * thick * cosT / vec3(650.0, 530.0, 450.0));
    float grey = (film.r + film.g + film.b) / 3.0;
    film = clamp(vec3(grey) + (film - grey) * ${FILM_VIVID}, 0.0, 1.0);
    float sheen = uFilm * plate.y * pow(max(0.0, dot(n, halfway)), ${FILM_POWER}.0) * (1.0 - cloudA);
    col = col * (1.0 - ${FILM_VEIL} * sheen) + film * sheen;
  }

  if (uHits > 0) {
    // How far the crust has given way here: round each hit, out to a reach that grows as the planet nears breaking, with a
    // ragged front (the map's slow noise), and near the end all over.
    vec3 here = onSphere(surfaceU, v);
    float reach = 0.4 + 1.2 * uDanger;
    float open = smoothstep(0.55, 1.0, uDanger) * smoothstep(0.6, 0.4, crack.b);
    float flash = 0.0;
    for (int i = 0; i < ${MAX_IMPACTS}; i++) {
      if (i >= uHits) break;
      vec4 hit = uImpact[i];
      vec2 hitAt = mapAt(hit.xy, sqrt(max(0.0, 1.0 - dot(hit.xy, hit.xy))));
      float hitWave = sin(hitAt.y * 9.424778 + uPhase);
      vec3 struck = onSphere(hitAt.x + hit.z * (1.0 + uBand * 0.5 * hitWave), hitAt.y);
      float away = acos(clamp(dot(here, struck), -1.0, 1.0));
      open = max(open, 1.0 - smoothstep(reach * 0.3, reach, away + (crack.b - 0.5) * 0.8));
      // A fresh hit flares white where it struck, then settles.
      flash += exp(-hit.w * 2.2) * (1.0 - smoothstep(0.0, 0.32, away));
    }
    // Great fissures widen as the crust opens; the fine cracks branch off them only where it is well open.
    float width = mix(0.035, 0.11, open);
    float great = (1.0 - smoothstep(width - crackAa.x, width + crackAa.x, crack.r)) * smoothstep(0.03, 0.2, open);
    float fine = (1.0 - smoothstep(0.05 - crackAa.y, 0.05 + crackAa.y, crack.g)) * smoothstep(0.45, 0.95, open);
    float heat = (1.0 - smoothstep(0.0, 0.35, crack.r)) * smoothstep(0.03, 0.3, open);
    // The plates char along their broken edges; the magma lights them from beneath, whatever the sun does.
    col *= 1.0 - 0.5 * heat;
    float core = 1.0 - smoothstep(0.0, width * 0.6 + crackAa.x, crack.r);
    vec3 lava = mix(vec3(0.95, 0.16, 0.06), vec3(1.0, 0.82, 0.5), core * (0.35 + 0.65 * uGlow));
    col = mix(col, lava * (0.55 + 0.75 * uGlow), great);
    col += vec3(0.85, 0.2, 0.06) * fine * (0.3 + 0.5 * uGlow);
    col += vec3(0.75, 0.08, 0.06) * heat * heat * (0.25 + 0.6 * uGlow);
    col += vec3(1.0, 0.75, 0.45) * min(flash, 1.0) * 0.9;
  }

  float a = max(cover, outerA);
  outColor = vec4(col * cover + outer * (1.0 - cover), a);
}`;

/** What the shader needs to know of one planet. */
export interface PlanetShade {
  mapName: string;
  map: HTMLImageElement;
  cloudName: string;
  /** The cloud map's kind (`wisp`, `band`, `haze`) and optional hurricanes so WebGL2 can bake it directly on the GPU. */
  cloudKind: string;
  cloudStorms: readonly { u: number; v: number; size: number; turn: number }[] | null;
  cloudSeed: number;
  cloud: () => Uint8Array;
  /** The cloud map's size: the shared maps', or finer for one with hurricanes in it. */
  cloudSize: readonly [number, number];
  /** The lights of its night side, if it has any, and which map they are. */
  city: (() => Uint8Array) | null;
  cityName: string;
  mapSize: readonly [number, number];
  /** The planet's radius and the sprite's half width, in pixels. */
  radius: number;
  half: number;
  spin: number;
  tilt: number;
  gain: readonly number[];
  rim: readonly number[];
  dusk: readonly number[];
  night: readonly number[];
  cityLight: readonly number[];
  specular: number;
  /** How strongly a thin film over it shows the sun in rainbow colours (0 none). */
  film: number;
  /** What of the map glows by itself: its colour weighed by `emitKey` (lava: red above blue), how strongly (0 none), and whether only on the night side. */
  emitKey: readonly number[];
  emit: number;
  emitNight: boolean;
  /** How deeply the glow breathes (0 steady → 1 out at its lowest), a living world's slow pulse. */
  emitPulse: number;
  /** What of the map is water and mirrors the sun: its colour weighed by `wetKey`, and how brightly (0 none). */
  wetKey: readonly number[];
  wet: number;
  relief: number;
  air: boolean;
  cloudColour: readonly number[];
  band: boolean;
  surfaceRate: number;
  cloudRate: number;
  phase: number;
  shadow: number;
  shadowDepth: number;
}

/** An unstable planet's damage, as the shader shows it. */
export interface PlanetCracks {
  map: HTMLImageElement;
  /** Each hit: where it struck on the disc (x, y), how far the surface had turned then and how long ago it was (s). */
  impacts: Float32Array;
  hits: number;
  danger: number;
  glow: number;
}

/** How bright a breathing glow is at `time` (0 → 1): slow, and never quite in step from one planet to the next. */
export function emitBreath(pulse: number, time: number, phase: number): number {
  if (!pulse) return 1;
  const wave = 0.5 + 0.5 * Math.sin(time * 0.9 + phase) * Math.sin(time * 0.37 + phase * 2);
  return 1 - pulse * (1 - wave);
}

/** A planet's map: turning round means repeating sideways; mipmaps, read at the level the planet's size calls for. */
function mapTexture(stage: Stage, s: PlanetShade): WebGLTexture | null {
  return stage.texture(`map:${s.mapName}`, {
    upload(gl) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, s.map);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    },
  });
}

/** The crack map: data read as it is, mipmapped for small planets. */
function crackTexture(stage: Stage, map: HTMLImageElement): WebGLTexture | null {
  return stage.texture('cracks', {
    upload(gl) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, map);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    },
  });
}

/** One of the procedural maps, one channel. */
function greyTexture(stage: Stage, name: string, size: readonly [number, number], pixels: () => Uint8Array): WebGLTexture | null {
  return stage.texture(`grey:${name}`, {
    upload(gl) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size[0], size[1], 0, gl.RED, gl.UNSIGNED_BYTE, pixels());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    },
  });
}

/** The largest a planet is worked out at, in pixels: a map has only so much in it. */
const PLANET_LIMIT = 1536;

/** Paints the sphere and its cloud as they stand at `time`, a sprite as wide as `half * 2`, cracked open where `cracks` says; the caller keeps it between beats. Null without shaders. */
export function shadePlanet(s: PlanetShade, time: number, cracks: PlanetCracks | null = null): Shaded | null {
  const stage = spriteStageOf();
  if (!stage) return null;
  // Prepare all textures (including FBO-rendered procedural maps) BEFORE entering `shade()` so FBO viewport/program switches never clobber `PLANET_SHADER`.
  const map = mapTexture(stage, s);
  const cloud =
    proceduralTextureGpu(stage, `grey:${s.cloudName}`, s.cloudKind, s.cloudSize, s.cloudStorms, s.cloudSeed) ??
    greyTexture(stage, s.cloudName, s.cloudSize, s.cloud);
  const city = s.city
    ? (proceduralTextureGpu(stage, `grey:${s.cityName}`, s.cityName, s.mapSize) ?? greyTexture(stage, s.cityName, s.mapSize, s.city))
    : cloud;
  const crackMap = cracks ? crackTexture(stage, cracks.map) : null;
  if (!map || !cloud || !city) return null;
  const size = s.half * 2;
  return shade(PLANET_SHADER, size, size, PLANET_LIMIT, (u) => {
    u.tex('uMap', 0, map);
    u.tex('uCloud', 1, cloud);
    u.tex('uCity', 2, city);
    u.f('uHalf', s.half / s.radius);
    u.f('uR', s.radius);
    u.f('uLod', Math.max(0, Math.log2(s.map.naturalWidth / (Math.PI * 2 * s.radius))));
    u.v2('uSpin', Math.cos(s.spin), Math.sin(s.spin));
    u.v2('uTilt', Math.cos(s.tilt), Math.sin(s.tilt));
    u.v3('uLight', LIGHT);
    u.v3('uGain', s.gain);
    u.v3('uRim', s.rim);
    u.v3('uDusk', s.dusk);
    u.v3('uNight', s.night);
    u.v3('uCityLight', s.cityLight);
    u.v3('uCloudColour', s.cloudColour);
    u.f('uSpecular', s.specular);
    u.f('uFilm', s.film);
    u.v3('uEmitKey', s.emitKey);
    u.f('uEmit', s.emit * emitBreath(s.emitPulse, time, s.phase));
    u.f('uEmitNight', s.emitNight ? 1 : 0);
    u.v3('uWetKey', s.wetKey);
    u.f('uWet', s.wet);
    u.f('uRelief', s.relief);
    u.f('uAir', s.air ? 1 : 0);
    u.f('uHasCloud', s.air ? 1 : 0);
    u.f('uHasCity', s.city ? 1 : 0);
    u.f('uBand', s.band ? 1 : 0);
    u.f('uSurfaceTurn', time * s.surfaceRate);
    u.f('uCloudTurn', time * s.cloudRate);
    u.f('uPhase', s.phase);
    u.f('uShadow', s.shadow);
    u.f('uShadowDepth', s.shadowDepth);
    if (cracks && crackMap) {
      u.tex('uCracks', 3, crackMap);
      u.f('uCrackLod', Math.max(0, Math.log2(cracks.map.naturalWidth / (Math.PI * 2 * s.radius))));
      u.v4s('uImpact', cracks.impacts);
      u.f('uDanger', cracks.danger);
      u.f('uGlow', cracks.glow);
    }
    // The sampler is bound to the map without cracks, so it never reads a unit left over from another shader.
    else u.tex('uCracks', 3, map);
    u.i('uHits', cracks && crackMap ? Math.min(cracks.hits, MAX_IMPACTS) : 0);
  });
}

// ----------------------------------------------------------------- aurora GL ----

const AURORA_GL_STEPS = 128;

/**
 * Computes all 256 aurora curtain quads entirely in the vertex shader from a static buffer
 * (`aMeta = [k/N, side (0 or 1), isTop (0 or 1), sign (-1 or +1)]`), eliminating 5,000+ CPU
 * trig calls and dynamic `bufferSubData` uploads per planet update.
 */
const AURORA_VERT = `#version 300 es
in vec4 aMeta;
uniform float uReach;
uniform float uTime;
uniform float uPhase;
uniform float uLatitude;
uniform float uHeight;
uniform vec2 uTilt; // (cos(tilt), sin(tilt))
uniform vec3 uLight;
out float vV;
out float vAlpha;

vec3 ovalAt(float signP, float lon) {
  float lat = uLatitude + 0.04 * sin(lon * 3.0 + uPhase + uTime * 0.25) + 0.015 * sin(lon * 7.0 - uTime * 0.4);
  float ty = sin(lat) * signP;
  float cl = cos(lat);
  float tz = cos(lon) * cl;
  return vec3(sin(lon) * cl, ty * uTilt.x - tz * uTilt.y, ty * uTilt.y + tz * uTilt.x);
}

void samplePoint(float signP, float along, out vec3 pos, out float h, out float bright) {
  float lon = along + 0.07 * sin(along * 5.0 + uTime * 0.7 + uPhase) + 0.03 * sin(along * 11.0 - uTime * 1.3);
  pos = ovalAt(signP, lon);
  float wave = 0.5 + 0.5 * sin(uTime * 1.1 + lon * 4.0 + uPhase + sin(uTime * 0.6 + lon * 2.5) * 1.8);
  h = 1.0 + uHeight * (0.4 + 0.6 * wave);
  float swell = 0.5 + 0.5 * sin(lon * 3.0 - uTime * 0.9 + uPhase * 2.0);
  float streak = 0.85 + 0.15 * sin(lon * 23.0 + uTime * 0.5 + uPhase);
  float night = 0.3 + 0.7 * smoothstep(0.45, -0.05, dot(pos, uLight));
  vec3 nxt = ovalAt(signP, lon + 0.01) - pos;
  float broadside = length(nxt.xy) / max(length(nxt), 1e-5);
  float sway = 0.8 + 0.2 * sin(uTime * 0.9 + uPhase);
  bright = 0.8 * sway * night * (0.45 + 0.55 * swell) * streak * (0.25 + 0.75 * broadside);
}

void main() {
  float k = aMeta.x;
  float side = aMeta.y;
  float isTop = aMeta.z;
  float signP = aMeta.w;
  float stepA = 6.28318530718 / ${AURORA_GL_STEPS}.0;
  vec3 p0, p1;
  float h0, h1, b0, b1;
  samplePoint(signP, k * stepA, p0, h0, b0);
  samplePoint(signP, (k + 1.0) * stepA, p1, h1, b1);

  float alpha = (b0 + b1) * 0.5;
  bool far = (p0.z + p1.z) < 0.0;
  vec2 top0 = p0.xy * h0;
  vec2 top1 = p1.xy * h1;
  vec2 ux = p1.xy - p0.xy;
  vec2 vx = (top0 + top1 - p0.xy - p1.xy) * 0.5;
  bool culled = alpha < 0.004 || abs(ux.x * vx.y - ux.y * vx.x) < 1e-6
    || (far && dot(top0, top0) < 1.0 && dot(top1, top1) < 1.0);
  if (culled) {
    vV = 0.0;
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    return;
  }

  vec2 foot = side < 0.5 ? p0.xy : p1.xy;
  float h = side < 0.5 ? h0 : h1;
  vec2 top = foot * h;
  vec2 xy;
  float v;
  if (isTop > 0.5) {
    xy = top;
    v = 1.0;
  } else if (far) {
    float footLen = max(length(foot), 1e-5);
    float li = min(1.0, length(top)) / footLen;
    xy = foot * li;
    v = clamp((li - 1.0) / max(h - 1.0, 1e-5), 0.0, 1.0);
  } else {
    xy = foot;
    v = 0.0;
  }
  vV = v;
  vAlpha = alpha;
  gl_Position = vec4(xy.x / uReach, -xy.y / uReach, 0.0, 1.0);
}`;

const AURORA_FRAG = `#version 300 es
precision mediump float;
in float vV;
in float vAlpha;
uniform vec3 uColour;
uniform vec3 uMid;
uniform vec3 uCrown;
out vec4 outColor;
void main() {
  float v = clamp(vV, 0.0, 1.0);
  vec3 col;
  float a;
  if (v < 0.08) {
    col = uColour;
    a = v / 0.08;
  } else if (v < 0.30) {
    col = uColour;
    a = mix(1.0, 0.70, (v - 0.08) / 0.22);
  } else if (v < 0.60) {
    float t = (v - 0.30) / 0.30;
    col = mix(uColour, uMid, t);
    a = mix(0.70, 0.35, t);
  } else {
    float t = (v - 0.60) / 0.40;
    col = mix(uMid, uCrown, t);
    a = mix(0.35, 0.0, t);
  }
  float alpha = a * vAlpha;
  outColor = vec4(col * alpha, alpha);
}`;

const AURORA_QUAD_COUNT = AURORA_GL_STEPS * 2;

interface AuroraGlState {
  generation: number;
  program: WebGLProgram;
  uniforms: Uniforms;
  vao: WebGLVertexArrayObject;
}
let auroraGl: AuroraGlState | null = null;

function auroraState(stage: Stage): AuroraGlState | null {
  if (auroraGl && auroraGl.generation === stage.generation) return auroraGl;
  const gl = stage.context();
  if (!gl) return null;
  const compiled = stage.compileProgram(AURORA_VERT, AURORA_FRAG, ['aMeta']);
  if (!compiled) return null;
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  if (!vao || !vbo || !ibo) return null;
  // Static geometry: 2 poles × 128 quads × 4 vertices, uploaded once.
  const verts = new Float32Array(AURORA_QUAD_COUNT * 4 * 4);
  const indices = new Uint16Array(AURORA_QUAD_COUNT * 6);
  let vo = 0;
  let q = 0;
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const sign = sIdx === 0 ? -1 : 1;
    for (let k = 0; k < AURORA_GL_STEPS; k++) {
      // 4 corners: (side=0, top=0), (side=1, top=0), (side=1, top=1), (side=0, top=1)
      verts[vo++] = k; verts[vo++] = 0; verts[vo++] = 0; verts[vo++] = sign;
      verts[vo++] = k; verts[vo++] = 1; verts[vo++] = 0; verts[vo++] = sign;
      verts[vo++] = k; verts[vo++] = 1; verts[vo++] = 1; verts[vo++] = sign;
      verts[vo++] = k; verts[vo++] = 0; verts[vo++] = 1; verts[vo++] = sign;
      const base = q * 4;
      const o = q * 6;
      indices[o] = base;
      indices[o + 1] = base + 1;
      indices[o + 2] = base + 2;
      indices[o + 3] = base;
      indices[o + 4] = base + 2;
      indices[o + 5] = base + 3;
      q++;
    }
  }
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  auroraGl = { generation: stage.generation, program: compiled.program, uniforms: compiled.uniforms, vao };
  return auroraGl;
}

const AURORA_LIMIT = 512;

/**
 * Renders all 256 aurora curtain quads entirely on the GPU in a single static WebGL2 draw call
 * (zero CPU vertex trig loops, zero per-frame buffer uploads).
 */
export function shadeAurora(
  reach: number,
  pixels: number,
  time: number,
  phase: number,
  latitude: number,
  height: number,
  tilt: number,
  colour: readonly [number, number, number],
  crown: readonly [number, number, number],
): Shaded | null {
  const stage = spriteStageOf();
  if (!stage) return null;
  const state = auroraState(stage);
  if (!state) return null;
  const gl = stage.context()!;
  const { w, h } = prepareStageViewport(stage, pixels, pixels, AURORA_LIMIT);
  const y0 = stage.canvas.height - h;
  stage.beginCustom();
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, y0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.useProgram(state.program);
  state.uniforms.f('uReach', reach);
  state.uniforms.f('uTime', time);
  state.uniforms.f('uPhase', phase);
  state.uniforms.f('uLatitude', latitude);
  state.uniforms.f('uHeight', height);
  state.uniforms.v2('uTilt', Math.cos(tilt), Math.sin(tilt));
  state.uniforms.v3('uLight', LIGHT);
  state.uniforms.v3('uColour', [colour[0] / 255, colour[1] / 255, colour[2] / 255]);
  state.uniforms.v3('uMid', [((colour[0] + crown[0]) >> 1) / 255, ((colour[1] + crown[1]) >> 1) / 255, ((colour[2] + crown[2]) >> 1) / 255]);
  state.uniforms.v3('uCrown', [crown[0] / 255, crown[1] / 255, crown[2] / 255]);
  gl.bindVertexArray(state.vao);
  gl.drawElements(gl.TRIANGLES, AURORA_QUAD_COUNT * 6, gl.UNSIGNED_SHORT, 0);
  gl.bindVertexArray(null);
  gl.disable(gl.BLEND);
  gl.disable(gl.SCISSOR_TEST);
  return { canvas: stage.canvas, w, h };
}

// -------------------------------------------------- GPU procedural planet maps ----

const PROC_MAP_FRAG = `${GLSL_NOISE_EXACT}
uniform int uKind;
uniform int uStormCount;
uniform int uSeed;
uniform vec4 uStormC[4];
uniform vec4 uStormEast[4];
uniform vec4 uStormUp[4];
float mapVal(int kind, vec3 p) {
  if (kind == 0) return smoothstep(0.5, 0.72, fbmExact(vec3(p.x * 2.6 + 3.0, p.y * 3.6 + 7.0, p.z * 2.6 + 1.0), 5, 4)) * 0.9;
  if (kind == 1) return smoothstep(0.44, 0.68, fbmExact(vec3(p.x * 1.2 + 4.0, p.y * 10.0, p.z * 1.2), 17, 4)) * 0.6;
  if (kind == 2) return smoothstep(0.5, 0.78, fbmExact(vec3(p.x * 1.8, p.y * 2.2, p.z * 1.8), 29, 3)) * 0.5;
  if (kind == 3) return min(1.0, smoothstep(0.4, 0.56, fbmExact(p * 3.0, 51, 3)) * (0.3 + 0.7 * smoothstep(0.48, 0.66, fbmExact(p * 40.0, 53, 2))) * 1.5);
  return min(1.0, smoothstep(0.6, 0.78, fbmExact(vec3(p.x * 4.5 + 2.0, p.y * 4.5, p.z * 4.5), 41, 4)) * smoothstep(0.55, 0.75, fbmExact(p * 26.0, 43, 2)) * 2.2);
}
void main() {
  // In an FBO, gl_FragCoord/vUv.y is flipped relative to texImage2D row 0: use 1.0 - vUv.y so row 0 is lat = -pi/2.
  float lon = vUv.x * 6.2831853;
  float lat = ((1.0 - vUv.y) - 0.5) * 3.1415927;
  float cl = cos(lat);
  vec3 p = vec3(cl * cos(lon), sin(lat), cl * sin(lon));
  float v = mapVal(uKind, p);
  for (int i = 0; i < 4; i++) {
    if (i >= uStormCount) break;
    vec3 c = uStormC[i].xyz;
    float span = uStormC[i].w;
    float r = acos(clamp(dot(p, c), -1.0, 1.0)) / span;
    if (r > 1.5) continue;
    vec3 east = uStormEast[i].xyz;
    float turn = uStormEast[i].w;
    vec3 up = uStormUp[i].xyz;
    float theta = atan(dot(p, up), dot(p, east));
    float rag = fbmExact(p * 9.0, uSeed + 61, 3);
    float spiral = 0.5 + 0.5 * cos(3.0 * (theta - turn * 2.4 * log(max(r, 0.02))) + 3.0 * (rag - 0.5));
    float bands = spiral * spiral * smoothstep(1.1, 0.3, r) * (0.8 + 0.6 * (rag - 0.5));
    float overcast = smoothstep(0.6, 0.15, r) * (0.85 + 0.3 * (rag - 0.5));
    float wall = 0.25 * smoothstep(0.06, 0.0, abs(r - 0.1));
    float storm = min(1.0, max(overcast, bands) + wall) * smoothstep(0.03, 0.065, r);
    v = max(v * (1.0 - 0.8 * smoothstep(1.45, 0.95, r)), storm);
  }
  outColor = vec4(clamp(v, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

const KIND_ID: Record<string, number> = { wisp: 0, band: 1, haze: 2, works: 3, city: 4 };

/** Renders a procedural cloud/city/hurricane map directly into an R8 WebGLTexture on the GPU (avoiding ~300ms CPU noise loops on first frame). */
export function proceduralTextureGpu(
  stage: Stage,
  key: string,
  kind: string,
  size: readonly [number, number],
  storms?: readonly { u: number; v: number; size: number; turn: number }[] | null,
  seed = 0,
): WebGLTexture | null {
  const kindId = KIND_ID[kind];
  if (kindId === undefined) return null;
  const count = storms ? Math.min(4, storms.length) : 0;
  const cArr = new Float32Array(16);
  const eArr = new Float32Array(16);
  const uArr = new Float32Array(16);
  for (let i = 0; i < count; i++) {
    const st = storms![i];
    const lon = st.u * Math.PI * 2;
    const lat = (st.v - 0.5) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat), co = Math.cos(lon), so = Math.sin(lon);
    cArr.set([cl * co, sl, cl * so, st.size * 3.4], i * 4);
    eArr.set([-so, 0, co, st.turn], i * 4);
    uArr.set([-sl * co, cl, -sl * so, 0], i * 4);
  }
  return stage.renderTextureR8(key, size[0], size[1], PROC_MAP_FRAG, (u) => {
    u.i('uKind', kindId);
    u.i('uStormCount', count);
    u.i('uSeed', seed | 0);
    u.v4s('uStormC', cArr);
    u.v4s('uStormEast', eArr);
    u.v4s('uStormUp', uArr);
  });
}
