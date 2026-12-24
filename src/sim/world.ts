import { FIELD, fieldGrowth, HORIZON, SOLAR, type FieldSize } from './config';
import type { AnyPlanetStyle, BlackHole, Planet, PlanetStyle, Ship, World } from './physics';
import { extraStyleFor, placedDensity, shaped, sunSeedFor, tintsOf, type WorldStyles } from './planet-styles';
import { cloneObject, generateObjects, type ObjectGenerator, type WorldObject } from './objects';
import { createRng, hashSeed, intRange, pick, range, shuffle, type Rng } from './rng';

/** The colours a planet of each style may be tinted. */
export const PLANET_TINTS: Record<PlanetStyle, readonly string[]> = {
  rocky: ['#c9a77c', '#b8664a', '#a39a8a', '#c78f6d'],
  gas: ['#d8b98a', '#9c8bb5', '#c9a0a0', '#b7c28f'],
  ice: ['#9fc3d6', '#bcd3dc', '#8fb3b0'],
  lava: ['#d9572b', '#c4432c', '#e2763a'],
  ocean: ['#3f7fc0', '#2f6aa8', '#4a94b8'],
  desert: ['#d9a560', '#c98a4a', '#e0b878'],
  acid: ['#b8c23a', '#9fb03a', '#c8b040'],
  carbon: ['#4a4650', '#3c3a42', '#55505a'],
  crystal: ['#d4aaa6', '#a8b6cc', '#d8cfc2'],
  living: ['#5aa860', '#4a9a78', '#78b048'],
  machine: ['#8a929c', '#9a8a78', '#7a8a98'],
  iron: ['#9aa0a8', '#a8826a', '#8c9098'],
  eyeball: ['#3f7fc0', '#4a94b8', '#5a8cc8'],
  hycean: ['#5ab0b0', '#4a98b8', '#6ac0a8'],
  fungal: ['#a878b8', '#c8a060', '#9a7ac0'],
  volcanic: ['#e0c050', '#d8a840', '#e8d070'],
  star: ['#f2c46d'],
};

/** A planet's style by its size: the big ones are mostly gas giants, the small ones rock and ice. */
function styleFor(rng: Rng, radius: number, big: number): PlanetStyle {
  return radius > big ? pick(rng, ['gas', 'gas', 'rocky', 'ice']) : pick(rng, ['rocky', 'rocky', 'ice']);
}

/** What a rocky world may turn out to be instead, and the share of rocky worlds each takes: a small one, and a big one. */
const SMALL_ROCK: readonly [PlanetStyle, number][] = [
  ['lava', 0.2], ['ocean', 0.08], ['desert', 0.07], ['acid', 0.04], ['carbon', 0.04], ['crystal', 0.04], ['living', 0.04], ['machine', 0.04],
  ['iron', 0.04], ['eyeball', 0.04], ['fungal', 0.04], ['volcanic', 0.05],
];
const BIG_ROCK: readonly [PlanetStyle, number][] = [['ocean', 0.22], ['acid', 0.12], ['hycean', 0.18], ['eyeball', 0.06]];

/**
 * A lava or ice world turned for good with one face to its sun (tidally locked): melt, sea or bare rock on that face
 * (`lockFace`), ice on the one away from it in the dark, and it does not turn. One in four of them, by the seed, so every look and every screen agree;
 * and every eyeball world (an open sea under its sun, ice all round). Only a Solar System has a sun to be locked to, so
 * `dress` makes none of them anywhere else.
 */
export function isLocked(p: Pick<Planet, 'seed' | 'style'>): boolean {
  // An eyeball world always is: its open sea is the face to its sun.
  if (p.style === 'eyeball') return true;
  if (p.style !== 'lava' && p.style !== 'ice') return false;
  return ((Math.imul(p.seed ^ 0x27d4eb2f, 0x165667b1) >>> 8) & 255) < 64;
}

/** What a tidally locked world shows its sun, with ice on the face away from it: melt, an open sea, or bare rock. */
export type LockFace = 'molten' | 'sea' | 'rock';
const ICE_FACES: readonly LockFace[] = ['molten', 'sea', 'rock'];

/**
 * The face a tidally locked world turns to its sun (null if it is not locked): a lava world's is molten, an eyeball
 * world's its sea, and an ice world's any of the three, by the seed.
 */
export function lockFace(p: Pick<Planet, 'seed' | 'style'>): LockFace | null {
  if (!isLocked(p)) return null;
  if (p.style === 'eyeball') return 'sea';
  if (p.style === 'lava') return 'molten';
  return ICE_FACES[(Math.imul(p.seed ^ 0x51ed270b, 0x2545f491) >>> 8) % ICE_FACES.length];
}

/**
 * A planet's seed, style and tint, drawn after its mass. A rocky world may turn out molten (one small one in four), wet,
 * dry or stranger, decided from its own seed rather than the world's rng, so every planet a seed gave before keeps its place,
 * and every one that stays rock its look. Away from a sun (`solar` false) no world is tidally locked: an eyeball world stays
 * rock, and a lava or ice world whose seed would lock it takes the next seed that does not.
 */
function dress(rng: Rng, style: PlanetStyle, small: boolean, solar: boolean, extra?: { styles: WorldStyles | undefined; radius: number }): Pick<Planet, 'seed' | 'style' | 'tint'> {
  let seed = Math.floor(rng() * 2 ** 31);
  let look: PlanetStyle = style;
  if (style === 'rocky') {
    let roll = createRng(seed ^ 0x2c1b3c6d)();
    for (const [other, share] of small ? SMALL_ROCK : BIG_ROCK) {
      if (roll < share) {
        look = other;
        break;
      }
      roll -= share;
    }
    if (look === 'eyeball' && !solar) look = 'rocky';
  }
  // Drawn from the seed, not the world's rng, so the planets after this one are the same either way.
  while (!solar && isLocked({ seed, style: look })) seed = (Math.imul(seed, 0x2c1b3c6d) + 0x297a2d39) >>> 1;
  // A style an extension asked for takes the place of this one; the tint still takes one draw, so the stream after it is the same.
  const own = extra && extraStyleFor(extra.styles?.planets, seed, look, extra.radius, solar);
  if (own) return { seed, style: own.id, tint: pick(rng, own.tints) };
  return { seed, style: look, tint: pick(rng, PLANET_TINTS[look]) };
}

/** The looks of a planet of exactly this style, where `dress` may turn a rocky one into a variety of rock. */
function exactly(rng: Rng, style: AnyPlanetStyle): Pick<Planet, 'seed' | 'style' | 'tint'> {
  let seed = Math.floor(rng() * 2 ** 31);
  while (isLocked({ seed, style })) seed = (Math.imul(seed, 0x2c1b3c6d) + 0x297a2d39) >>> 1;
  return { seed, style, tint: pick(rng, tintsOf(style, PLANET_TINTS)) };
}

const SHIP_CLEARANCE = 110;
const PLANET_GAP = 24;
const HOLE_CLEARANCE = 90;

interface WorldOptions {
  /** Lower bound of the planet count (default 2); the count is drawn between this and `maxPlanets`. */
  minPlanets?: number;
  maxPlanets: number;
  players: number;
  /** Event Horizon: a black hole sits in the middle. */
  blackHole: boolean;
  /** Team per player (team mode), so teammates can start side by side. */
  teams?: readonly number[] | null;
  /** Solar System: a sun in the middle, planets and ships on orbits round it. */
  solar?: boolean;
  /** Solar System: `maxPlanets` is a ceiling, as on an open field, not the least the mode draws. */
  exactPlanets?: boolean;
  /** Kinds of world and sun that extensions added, which this match asks for: some planets and the sun may be of them. Left out, the world is the game's own and does not depend on any extension. */
  worldStyles?: WorldStyles;
  /** The size of the field (`FIELD` when left out): see `setFieldSize`. */
  field?: FieldSize;
  /** Objects of extensions to lay on the world once it is made (`objects.ts`). Each draws from a stream of its own, so the world is the same with or without them. */
  objects?: readonly ObjectGenerator[];
}

/**
 * Lay out a fresh battlefield: ships around the rim, planets in between. Two ships in a classic
 * match face off left vs right like the original; otherwise ships spread around an ellipse.
 * Same seed → same world.
 */
export function generateWorld(seed: number, opts: WorldOptions): World {
  const world = generateBase(seed, opts);
  if (opts.objects?.length) generateObjects(world, seed, opts.objects);
  return world;
}

function generateBase(seed: number, opts: WorldOptions): World {
  const rng = createRng(seed);
  if (opts.solar) return generateSolarWorld(rng, opts);
  const field = opts.field ?? FIELD;
  const { width, height } = field;
  const duel = opts.players === 2 && !opts.blackHole;
  const ships = duel ? duelShips(rng, field) : ringShips(rng, opts.players, opts.teams ?? null, field);

  const holes: BlackHole[] = opts.blackHole
    ? [{
        x: width / 2 + range(rng, -40, 40),
        y: height / 2 + range(rng, -30, 30),
        radius: HORIZON.START_RADIUS * fieldGrowth(field),
        mass: HORIZON.START_MASS,
      }]
    : [];

  const xMargin = duel ? 270 : 150;
  const count = intRange(rng, Math.min(opts.minPlanets ?? 2, opts.maxPlanets), opts.maxPlanets);
  const planets: Planet[] = [];
  for (let attempt = 0; planets.length < count && attempt < 800; attempt++) {
    // Skew towards smaller bodies so big ones stay special.
    const radius = 16 + 44 * Math.pow(rng(), 1.4);
    const x = range(rng, xMargin, width - xMargin);
    // Beyond the duel a scoreboard runs along the top — keep planets out from under it.
    const y = range(rng, radius + (duel ? 24 : 120), height - radius - 24);
    const clearOfShips = ships.every((s) => Math.hypot(s.x - x, s.y - y) > radius + SHIP_CLEARANCE);
    const clearOfPlanets = planets.every((p) => Math.hypot(p.x - x, p.y - y) > p.radius + radius + PLANET_GAP);
    const clearOfHoles = holes.every((h) => Math.hypot(h.x - x, h.y - y) > radius + h.radius + HOLE_CLEARANCE);
    if (!clearOfShips || !clearOfPlanets || !clearOfHoles) continue;

    const style = styleFor(rng, radius, 40);
    const density = range(rng, 0.75, 1.3);
    planets.push(shaped({
      x,
      y,
      radius,
      mass: density * radius ** 3,
      ...dress(rng, style, radius <= 40, false, opts.worldStyles && { styles: opts.worldStyles, radius }),
    }));
  }

  return { width, height, planets, ships, holes, nebulae: [], wormholes: [], defenses: [], version: 0 };
}

/** A planet somebody placed: where it is, how big, and optionally how dense it is and what kind of world. Its looks are drawn from `seed`. */
export interface PlacedPlanet {
  x: number;
  y: number;
  radius: number;
  /** Mass per radius cubed; 1 by default. */
  density?: number;
  /** The game's own style or one an extension added; one this build does not have is tinted and drawn as a plain world. */
  style?: AnyPlanetStyle;
  /** What the planet's looks are drawn from; the same seed is the same planet. By default drawn from the planet's place. */
  seed?: number;
}

/** A world laid out by hand: no dice, the planets, holes and ships exactly where they were put. Ship 0 is the first player. */
export function layoutWorld(layout: { planets: readonly PlacedPlanet[]; ships: readonly { x: number; y: number }[]; holes?: readonly BlackHole[]; objects?: readonly WorldObject[]; field?: FieldSize }): World {
  const planets: Planet[] = layout.planets.map((placed, i) => {
    const rng = createRng(placed.seed ?? hashSeed('placed-planet', placed.x, placed.y, placed.radius, i));
    return shaped({
      x: placed.x,
      y: placed.y,
      radius: placed.radius,
      mass: (placed.density ?? placedDensity(placed.style)) * placed.radius ** 3,
      ...(placed.style ? exactly(rng, placed.style) : dress(rng, styleFor(rng, placed.radius, 40), placed.radius <= 40, false)),
    }, 1, false);
  });
  return {
    width: (layout.field ?? FIELD).width,
    height: (layout.field ?? FIELD).height,
    planets,
    ships: layout.ships.map(({ x, y }) => ({ x, y, alive: true })),
    holes: (layout.holes ?? []).map((hole) => ({ ...hole })),
    nebulae: [],
    wormholes: [],
    defenses: [],
    ...(layout.objects?.length ? { objects: layout.objects.map(cloneObject) } : {}),
    version: 0,
  };
}

function duelShips(rng: Rng, { width, height }: FieldSize): Ship[] {
  return [
    { x: range(rng, 70, 190), y: range(rng, 130, height - 130), alive: true },
    { x: range(rng, width - 190, width - 70), y: range(rng, 130, height - 130), alive: true },
  ];
}

/**
 * Ships evenly spread around an ellipse hugging the field edge, with a random twist and jitter.
 * The ellipse sits a little low so no ship hides under the scoreboard along the top.
 * With teams, teammates take neighbouring slots and the first team's arc faces left,
 * so two teams line up left vs right like the original duel.
 */
function ringShips(rng: Rng, n: number, teams: readonly number[] | null, { width, height }: FieldSize): Ship[] {
  const cy = height / 2 + 25;
  const rx = width / 2 - 95;
  const ry = height / 2 - 115;
  const slice = (Math.PI * 2) / n;
  // Slot order: players grouped by team (stable), or just in seat order.
  const order = Array.from({ length: n }, (_, i) => i);
  let offset = rng() * Math.PI * 2;
  if (teams) {
    order.sort((a, b) => teams[a] - teams[b] || a - b);
    const firstTeam = teams.filter((t) => t === teams[order[0]]).length;
    offset = Math.PI - ((firstTeam - 1) / 2) * slice + range(rng, -0.25, 0.25);
  }
  const ships: Ship[] = new Array(n);
  order.forEach((player, slot) => {
    const a = offset + slot * slice + range(rng, -0.12, 0.12) * slice;
    ships[player] = { x: width / 2 + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, alive: true };
  });
  return ships;
}

/** The sun's place, and the centre everything in a Solar System turns around. */
export const solarCenter = (field: FieldSize): { x: number; y: number } => ({ x: field.width / 2, y: field.height / 2 + SOLAR.CENTER_Y_SHIFT });

/** Where on its orbit a point is: its orbit's radius (half-height) and its angle round the sun. */
export function orbitOf(x: number, y: number, field: FieldSize): { r: number; a: number } {
  const c = solarCenter(field);
  const dx = (x - c.x) / SOLAR.STRETCH;
  const dy = y - c.y;
  return { r: Math.hypot(dx, dy), a: Math.atan2(dy, dx) };
}

/** The point at angle `a` on the orbit of radius `r`. */
export function onOrbit(r: number, a: number, field: FieldSize): { x: number; y: number } {
  const c = solarCenter(field);
  return { x: c.x + Math.cos(a) * r * SOLAR.STRETCH, y: c.y + Math.sin(a) * r };
}

/** The innermost and outermost orbit on this field. */
export const orbitLimits = (field: FieldSize): { inner: number; outer: number } => ({ inner: SOLAR.INNER_ORBIT * fieldGrowth(field), outer: SOLAR.OUTER_ORBIT * fieldGrowth(field) });

/** The widest orbit that stays `SOLAR.FREE_EDGE` inside the field all the way round: on one wider, a body dropped off its orbit is pushed along the edge and leaves it. */
export function freeOrbitLimit(field: FieldSize): number {
  const c = solarCenter(field);
  const edge = SOLAR.FREE_EDGE;
  return Math.min((c.x - edge) / SOLAR.STRETCH, (field.width - edge - c.x) / SOLAR.STRETCH, c.y - edge, field.height - edge - c.y);
}

/** Which of the three sectors an orbit of radius `r` lies in: 0 near the sun, 2 far out. */
export function orbitSector(r: number, field: FieldSize): number {
  const { inner, outer } = orbitLimits(field);
  return Math.min(SOLAR.SECTOR_STEPS.length - 1, Math.max(0, Math.floor(((r - inner) / (outer - inner)) * SOLAR.SECTOR_STEPS.length)));
}

/** How far a body on an orbit of radius `r` turns in one step: it moves slowly near the sun and faster farther out. */
export const orbitTurn = (r: number, field: FieldSize): number => (Math.PI * 2) / SOLAR.SECTOR_STEPS[orbitSector(r, field)];

/** One orbit: shared by up to three planets (spread evenly round it, same speed), or by some of the ships, who may have a planet along (its radius is in `guests`). */
type Body = { kind: 'planets'; radii: number[] } | { kind: 'ships'; guests: number[] };

/**
 * A sun in the middle, the planets on orbits round it — up to three to an orbit. The ships ride the three outermost orbits — so that after every step the whole system turns and the gravity field with it. The orbits are spaced so
 * that no two bodies ever come near, however far each has turned.
 */
function generateSolarWorld(rng: Rng, opts: WorldOptions): World {
  const field = opts.field ?? FIELD;
  const { width, height } = field;
  const centre = solarCenter(field);
  const bands = Math.min(3, opts.players);

  const bodies: Body[] = [];
  // The mode's own planets are small, so more of them fit than on an open field: the setting is the least it draws,
  // unless a round caps it (a Mayhem twist that names the count).
  const wanted = opts.maxPlanets === 0
    ? 0
    : opts.exactPlanets
      ? intRange(rng, Math.min(2, opts.maxPlanets), opts.maxPlanets)
      : intRange(rng, Math.max(opts.maxPlanets, 2), Math.max(opts.maxPlanets, 2) + 3);
  const radii = Array.from({ length: wanted }, () => SOLAR.MIN_PLANET + (SOLAR.MAX_PLANET - SOLAR.MIN_PLANET) * Math.pow(rng(), 1.8));
  // A ship's orbit may carry a planet too: same speed, so it keeps its distance from the ships for good.
  const lanes: Body[] = Array.from({ length: bands }, () => ({ kind: 'ships', guests: radii.length > 2 && rng() < 0.7 ? [radii.pop()!] : [] }));
  for (let i = 0; i < radii.length; i += 3) bodies.push({ kind: 'planets', radii: radii.slice(i, i + 3) });
  const half = (b: Body): number => (b.kind === 'planets' ? Math.max(...b.radii) : Math.max(SOLAR.SHIP_BAND, ...b.guests));
  const span = (list: readonly Body[]): number => list.reduce((sum, b) => sum + 2 * half(b) + SOLAR.ORBIT_GAP, -SOLAR.ORBIT_GAP);
  const { inner, outer } = orbitLimits(field);
  const room = outer - inner;
  bodies.push(...lanes);
  // Too many for the room: the planets give way, the ships' orbits stay.
  while (span(bodies) > room) {
    const last = bodies.map((b) => b.kind).lastIndexOf('planets');
    if (last >= 0) {
      bodies.splice(last, 1);
      continue;
    }
    // Still too much: a guest planet that widens a ship's orbit goes too.
    const wide = lanes.find((l) => l.kind === 'ships' && l.guests.length);
    if (!wide || wide.kind !== 'ships') break;
    wide.guests = [];
  }
  // The planets take the inner orbits, in random order; the ships ride the three outermost.
  const order = [...shuffle(rng, bodies.filter((b) => b.kind === 'planets')), ...bodies.filter((b) => b.kind === 'ships')];
  // What is left over is shared out between the orbits.
  const slack = Math.max(0, room - span(order)) / (order.length + 1);

  const planets: Planet[] = [{
    x: centre.x,
    y: centre.y,
    radius: SOLAR.SUN_RADIUS,
    mass: SOLAR.SUN_MASS,
    seed: sunSeedFor(opts.worldStyles?.suns, Math.floor(rng() * 2 ** 31)),
    style: 'star',
    tint: '#f2c46d',
    sun: true,
  }];
  const bandRadii: number[] = [];
  const bandGuests: number[][] = [];
  let cursor = inner + slack * rng();
  for (const body of order) {
    const r = cursor + half(body);
    cursor += 2 * half(body) + SOLAR.ORBIT_GAP + slack;
    if (body.kind === 'ships') {
      bandRadii.push(r);
      bandGuests.push(body.guests);
      continue;
    }
    const turn = rng() * Math.PI * 2;
    body.radii.forEach((radius, k) => {
      const a = turn + (k * Math.PI * 2) / body.radii.length;
      const style = styleFor(rng, radius, 24);
      planets.push(shaped({
        ...onOrbit(r, a, field),
        radius,
        mass: range(rng, 0.75, 1.3) * radius ** 3 * SOLAR.PLANET_HEAVY,
        ...dress(rng, style, radius <= 24, true, opts.worldStyles && { styles: opts.worldStyles, radius }),
      }, SOLAR.PLANET_HEAVY));
    });
  }

  // Ships take their places one after another round the sun, the bands in turn; teammates sit next to each other.
  const n = opts.players;
  const seats = Array.from({ length: n }, (_, i) => i);
  if (opts.teams) seats.sort((a, b) => opts.teams![a] - opts.teams![b] || a - b);
  const offset = rng() * Math.PI * 2;
  const ships: Ship[] = new Array(n);
  const angles: number[][] = bandRadii.map(() => []);
  seats.forEach((player, slot) => {
    const a = offset + (slot * Math.PI * 2) / n;
    const lane = slot % bandRadii.length;
    angles[lane].push(a);
    ships[player] = { ...onOrbit(bandRadii[lane], a, field), alive: true };
  });
  // The guest planet takes the middle of the widest gap between the ships of its orbit, if it clears them all.
  bandGuests.forEach((guests, lane) => {
    for (const radius of guests) {
      const taken = [...angles[lane]].sort((x, y) => x - y);
      let at = taken[0] + Math.PI;
      let widest = taken.length ? 0 : Math.PI * 2;
      taken.forEach((a, i) => {
        const gap = (i + 1 < taken.length ? taken[i + 1] : taken[0] + Math.PI * 2) - a;
        if (gap > widest) {
          widest = gap;
          at = a + gap / 2;
        }
      });
      const spot = onOrbit(bandRadii[lane], at, field);
      if (ships.some((sh) => Math.hypot(sh.x - spot.x, sh.y - spot.y) < radius + SOLAR.SHIP_CLEARANCE)) continue;
      const style = styleFor(rng, radius, 24);
      planets.push(shaped({ ...spot, radius, mass: range(rng, 0.75, 1.3) * radius ** 3 * SOLAR.PLANET_HEAVY, ...dress(rng, style, radius <= 24, true, opts.worldStyles && { styles: opts.worldStyles, radius }) }, SOLAR.PLANET_HEAVY));
      angles[lane].push(at);
    }
  });

  return { width, height, planets, ships, holes: [], nebulae: [], wormholes: [], defenses: [], version: 0 };
}
