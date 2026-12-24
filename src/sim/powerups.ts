import { AIM, NEBULA, PHYSICS } from './config';
import { registerMechanic, unregisterMechanic, type Mechanic } from './mechanics';
import type { Aim, CpuLevel } from './ai';
import { aimDirection, portalFits, Shot, type ShotOutcome, type ShotRules, type World } from './physics';
import type { Rng } from './rng';
import { freeOrbitLimit, orbitOf, orbitSector } from './world';

/**
 * Power-ups: pickups float on the field, a shot that flies past one
 * takes it, and a ship holds one at a time. Everything here is pure, so the match can call it from its
 * own rng and the tests can call it directly.
 */

export type PowerUpKind = 'preview' | 'teleport' | 'splitter' | 'antigravity' | 'shield' | 'blackhole' | 'planetkiller' | 'nebula' | 'piercing' | 'wormhole' | 'defense' | 'plasma';

/**
 * A power-up that does not come with the game but from an extension: the extension's id, a colon, its own name (`mine:ghost`).
 * Where the game's own kinds are a closed list, these are open: whatever has been registered (`registerPowerUp`) is a kind.
 */
export type ExtraPowerUp = `${string}:${string}`;

/** Any power-up a ship can hold: one of the game's or one registered from outside. */
export type AnyPowerUp = PowerUpKind | ExtraPowerUp;

export const POWER_UP_KINDS: readonly PowerUpKind[] = ['preview', 'teleport', 'splitter', 'antigravity', 'shield', 'blackhole', 'planetkiller', 'nebula', 'piercing', 'wormhole', 'defense', 'plasma'];

/**
 * How often each kind turns up, relative to the others, and the same in every mode: the stronger the kind,
 * the scarcer it is. So the preview is the rarest find, then the planet killer and the black hole, up to the
 * teleport and the shield, which are the commonest.
 */
export const POWER_UP_WEIGHTS: Readonly<Record<PowerUpKind, number>> = { preview: 0.2, planetkiller: 0.3, blackhole: 0.3, splitter: 0.5, piercing: 0.5, antigravity: 0.6, nebula: 0.8, teleport: 0.8, shield: 0.8, wormhole: 0.3, defense: 0.5, plasma: 0.5 };

/**
 * What an extension says about a power-up of its own. It is a *rider*: the key arms it, the next shot carries it, and it is used up
 * by that shot. What it does to the flight is a mechanic (`mechanic`, see [`mechanics.ts`](./mechanics.ts)) that acts in the shots that carry it.
 */
export interface PowerUpDefinition {
  /** `extension:name`, lower case, digits and hyphens on both sides of the colon. */
  id: ExtraPowerUp;
  /** How often it turns up, relative to the game's own (they run from 0.2 to 0.8). */
  weight: number;
  /** A CPU leaves it lying instead of taking it. */
  cpuIgnores?: boolean;
  /** How a CPU that holds it uses it. Without this a CPU arms it the moment it picks it up and spends it on its next shot, plan or no plan. */
  cpu?: PowerUpCpu;
  /** What it does to the shot that carries it: the stages of a mechanic, without a name (it is the power-up's) and without `applies` (it acts in the shots that carry it). */
  mechanic?: Omit<Mechanic, 'id' | 'applies' | 'source'>;
}

/**
 * What a CPU knows when it decides whether to arm a power-up of an extension. It is asked once the CPU has planned its shot
 * without it, so it holds the best plain shot found. Everything here is a plain value or a pure function of the world: no dice, no clock.
 */
export interface CpuPowerUpContext {
  world: World;
  /** The ship that holds the power-up. */
  shooter: number;
  /** How good this CPU is: a decision may be more careful for the better ones, so the levels still differ. */
  level: CpuLevel;
  /** The living ships this CPU is after (not itself, not a teammate) and its teammates, as seats. */
  enemies: readonly number[];
  friends: readonly number[];
  rules: ShotRules;
  /** Its best plain plan: the aim the search settled on, and whether no candidate it flew hit anybody (`blind`). */
  plain: { aim: Aim; blind: boolean };
  /** Flies one shot in the real physics, as the planner does: plain, or carrying this power-up as the rider. */
  fly(aim: Aim, withRider: boolean): ShotOutcome;
}

/** How a CPU uses a power-up of an extension. */
export interface PowerUpCpu {
  /**
   * Whether the CPU arms it for this shot. Asked once per plan, after the plain plan is made and only while the power-up is
   * held and not yet armed. True: the CPU arms it and plans again with the rider flown in every candidate, and keeps that plan only
   * if it does not turn out worse (a plan that finds no hit gives way to a plain one that does); the power-up is spent by that shot
   * either way. False: it keeps the power-up for a later shot. Without this the CPU arms it when its plain plan found no hitting shot.
   */
  wantsToArm?(context: CpuPowerUpContext): boolean;
}

const definitions = new Map<string, PowerUpDefinition>();

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Adds a power-up. False when the id is not well formed or taken, or the weight is not a positive number. Its mechanic is
 * registered with it and acts in every shot that carries it, in an online game as well: what may be in an online game is
 * decided by the relay's list of power-ups it knows, never here.
 */
export function registerPowerUp(definition: PowerUpDefinition): boolean {
  if (!WELL_FORMED.test(definition.id) || definitions.has(definition.id) || !(definition.weight > 0) || !Number.isFinite(definition.weight)) return false;
  if (definition.mechanic && !registerMechanic({ ...definition.mechanic, id: definition.id, applies: (shot) => shot.rider === definition.id }, 'powerup')) return false;
  definitions.set(definition.id, { ...definition });
  return true;
}

/** Takes a power-up away again (a test's, mostly). */
export function unregisterPowerUp(id: string): boolean {
  if (!definitions.delete(id)) return false;
  unregisterMechanic(id);
  return true;
}

/** The registered power-ups, in the order they were added. */
export const registeredPowerUps = (): ExtraPowerUp[] => [...definitions.keys()] as ExtraPowerUp[];

/** Whether the build knows this kind: one of the game's or a registered one. What an online message may name. */
export const isPowerUp = (kind: unknown): kind is AnyPowerUp =>
  typeof kind === 'string' && ((POWER_UP_KINDS as readonly string[]).includes(kind) || definitions.has(kind));

/** Whether this is a power-up of an extension (a rider: armed with the key, carried by the next shot). */
export const isExtraPowerUp = (kind: AnyPowerUp | null): kind is ExtraPowerUp => kind !== null && definitions.has(kind);

/** Every kind this build knows, the game's first. */
export const allPowerUps = (): AnyPowerUp[] => [...POWER_UP_KINDS, ...registeredPowerUps()];

/** The weight of a kind: the game's table, or what the extension gave. */
export const weightOf = (kind: AnyPowerUp): number => (kind in POWER_UP_WEIGHTS ? POWER_UP_WEIGHTS[kind as PowerUpKind] : definitions.get(kind)?.weight ?? 0);

/** The kind of a new pickup, drawn by weight from the kinds in play (the game's own when the list is empty). */
export function pickKind(rng: Rng, kinds: readonly AnyPowerUp[] = POWER_UP_KINDS): AnyPowerUp {
  const pool = kinds.length ? kinds : POWER_UP_KINDS;
  let roll = rng() * pool.reduce((sum, kind) => sum + weightOf(kind), 0);
  for (const kind of pool) {
    roll -= weightOf(kind);
    if (roll <= 0) return kind;
  }
  return pool[pool.length - 1];
}

/**
 * Kinds a CPU has no use for: it leaves them lying. Only the preview, which shows a shot's path and means
 * nothing to a planner that already knows it. A placement (black hole, planet killer, nebula, defense,
 * wormhole, antigravity) it does take, and lays it at a rough spot of its own.
 */
export const CPU_IGNORES: Readonly<Partial<Record<PowerUpKind, true>>> = { preview: true };

/** Whether a CPU leaves this kind lying. */
export const cpuIgnores = (kind: AnyPowerUp): boolean => (kind in CPU_IGNORES ? true : definitions.get(kind)?.cpuIgnores === true);

/** How a CPU uses this power-up of an extension: its own rules, or null when it has none (it arms it at once). */
export const cpuPlanOf = (kind: AnyPowerUp | null): PowerUpCpu | null => (kind ? definitions.get(kind)?.cpu ?? null : null);

export const POWER_UP = {
  /**
   * The amount setting is how many pickups lie on the field, and never more: a round starts with that many, a
   * taken one is replaced at once, and a faded one only once it is gone.
   */
  DEFAULT_AMOUNT: 2,
  AMOUNTS: [1, 2, 3, 4] as readonly number[],
  /** A pickup fades once this many passes (every ship has shot once) have gone by. */
  LIFETIME_PASSES: 3,
  /** A shot that passes this close to a pickup takes it. */
  PICKUP_RADIUS: 16,
  /** Pickups keep this far from the edges, planets, ships and each other. */
  EDGE: 60,
  PLANET_GAP: 40,
  SHIP_GAP: 70,
  PICKUP_GAP: 160,
  /** Seconds of flight the preview draws: just the first stretch, so it hints at the shot without giving it away. */
  PREVIEW_SECONDS: 2,
  /**
   * Where along the preview the hint is spent. The path is drawn no further than this share of it and
   * fades out on the way, so an armed preview shows where the shot sets off rather than where it goes.
   */
  PREVIEW_FADE_AT: 0.6,
  /** Angle a split adds on either side of the shot, in degrees. */
  SPLIT_SPREAD: 5,
  /** A CPU splits its shot once it is this close to an enemy ship, and not before it has flown this long. */
  CPU_SPLIT_RANGE: 150,
  CPU_SPLIT_MIN_TIME: 0.3,
  /** How far a random teleport lands from planets, other ships and pickups. An aimed teleport keeps the planet gap and the aimed ship gap. */
  TELEPORT_PLANET_GAP: 50,
  TELEPORT_SHIP_GAP: 110,
  TELEPORT_PICKUP_GAP: 50,
  /** How far an aimed teleport lands from every other living ship, centre to centre: never inside one. */
  TELEPORT_AIMED_SHIP_GAP: 50,
  /** Spots keep this far from a black hole's edge (the Event Horizon one grows every volley): it would swallow them. */
  HOLE_GAP: 90,
  /** Random spots tried before giving up. */
  ATTEMPTS: 200,
  /** Lane placement: shots flown from a ship to find a spot on one of its paths, and how far along each. */
  LANE_SHOTS: 14,
  LANE_SECONDS: 6,
  /** A lane spot is at least this far from the ship whose path it is on, so it is never a free pickup. */
  LANE_MIN_RANGE: 160,
  /** Spots this far above a planet's surface (a swing-by lane) are preferred over open space. */
  LANE_BAND_FROM: 45,
  LANE_BAND_TO: 150,
  /** Chance that a new pickup is laid on the path of the ship that is behind. */
  CATCH_UP_CHANCE: 0.6,
  /** The reach of an aimed teleport at full aim power, how finely the ray is stepped back off an obstacle, and the most power it may use. */
  TELEPORT_RANGE: 1200,
  TELEPORT_AIM_STEP: 4,
  TELEPORT_MAX_POWER: 50,
  /** A black hole the power-up plants: a modest, fixed horizon. It lasts the round and never grows. */
  BLACKHOLE_RADIUS: 18,
  BLACKHOLE_MASS: 260_000,
  /** A black hole is never planted closer than this to another player's ship. */
  BLACKHOLE_PLAYER_GAP: 150,
  /**
   * The reach of an aimed nebula: like the teleport aim, the angle and power put one cloud down. A cloud
   * keeps this far from the field edge, so its aim spot is drawn whole.
   */
  NEBULA_EDGE_GAP: NEBULA.RADIUS,
  /** A planetary defense covers an area of this many times its planet's radius round the turret, in three zones. */
  DEFENSE_RADIUS_SHARE: 4,
} as const;

export interface Pickup {
  id: number;
  kind: AnyPowerUp;
  x: number;
  y: number;
  /** The pass the pickup appeared in. */
  born: number;
}

const distance = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, ay - by);

/** Whether a point is clear of planets, ships, other pickups and the edges of the field. */
function isClear(world: World, x: number, y: number, planetGap: number, shipGap: number, pickups: readonly Pickup[], pickupGap: number, edge: number): boolean {
  if (x < edge || x > world.width - edge || y < edge || y > world.height - edge) return false;
  if (world.planets.some((p) => distance(x, y, p.x, p.y) < p.radius + planetGap)) return false;
  if (world.ships.some((s) => distance(x, y, s.x, s.y) < shipGap)) return false;
  if (world.holes.some((h) => distance(x, y, h.x, h.y) < h.radius + POWER_UP.HOLE_GAP)) return false;
  return !pickups.some((q) => distance(x, y, q.x, q.y) < pickupGap);
}

/** A random spot on the field that is clear of planets, ships and the other pickups, and that `fits` when given. */
function clearSpot(world: World, rng: Rng, planetGap: number, shipGap: number, pickups: readonly Pickup[], pickupGap: number, edge: number, fits?: (spot: { x: number; y: number }) => boolean): { x: number; y: number } | null {
  for (let attempt = 0; attempt < POWER_UP.ATTEMPTS; attempt++) {
    const x = edge + rng() * (world.width - 2 * edge);
    const y = edge + rng() * (world.height - 2 * edge);
    if (isClear(world, x, y, planetGap, shipGap, pickups, pickupGap, edge) && (!fits || fits({ x, y }))) return { x, y };
  }
  return null;
}

/**
 * A spot on the path of a shot some ship could fire, far enough from that ship that taking it costs a real shot,
 * and so a pickup that can be reached by construction. Spots in a swing-by lane (close above a planet) count triple.
 * Null when no sampled path offers a clear spot.
 */
export function laneSpot(world: World, rng: Rng, rules: ShotRules, sources: readonly number[], pickups: readonly Pickup[]): { x: number; y: number } | null {
  const spots: { x: number; y: number; weight: number }[] = [];
  for (let attempt = 0; attempt < POWER_UP.LANE_SHOTS && sources.length; attempt++) {
    const source = sources[Math.floor(rng() * sources.length)];
    const from = world.ships[source];
    const shot = new Shot(world, source, rng() * 360, 25 + rng() * 75, rules);
    let steps = 0;
    while (!shot.end && shot.time < POWER_UP.LANE_SECONDS) {
      shot.step();
      if (++steps % 12 !== 0 || distance(shot.x, shot.y, from.x, from.y) < POWER_UP.LANE_MIN_RANGE) continue;
      if (!isClear(world, shot.x, shot.y, POWER_UP.PLANET_GAP, POWER_UP.SHIP_GAP, pickups, POWER_UP.PICKUP_GAP, POWER_UP.EDGE)) continue;
      const lane = world.planets.some((p) => {
        const gap = distance(shot.x, shot.y, p.x, p.y) - p.radius;
        return gap >= POWER_UP.LANE_BAND_FROM && gap <= POWER_UP.LANE_BAND_TO;
      });
      spots.push({ x: shot.x, y: shot.y, weight: lane ? 3 : 1 });
    }
  }
  if (!spots.length) return null;
  let roll = rng() * spots.reduce((sum, spot) => sum + spot.weight, 0);
  for (const spot of spots) {
    roll -= spot.weight;
    if (roll <= 0) return { x: spot.x, y: spot.y };
  }
  return spots[spots.length - 1];
}

/**
 * A new pickup of `kind`. With `sources` (the ships whose paths it may lie on) it goes on one of those paths;
 * without, or when that finds nothing, anywhere clear. Null when the field has no room left for one.
 */
export function spawnPickup(
  world: World,
  rng: Rng,
  pickups: readonly Pickup[],
  kind: AnyPowerUp,
  id: number,
  pass: number,
  lane?: { rules: ShotRules; sources: readonly number[] },
): Pickup | null {
  const spot = (lane && laneSpot(world, rng, lane.rules, lane.sources, pickups)) || clearSpot(world, rng, POWER_UP.PLANET_GAP, POWER_UP.SHIP_GAP, pickups, POWER_UP.PICKUP_GAP, POWER_UP.EDGE);
  return spot ? { id, kind, x: spot.x, y: spot.y, born: pass } : null;
}

/** A random place for ship `owner` to land: well clear of planets, the other ships (on their orbits too, see `teleportLanding`) and the pickups. */
export function teleportSpot(world: World, rng: Rng, pickups: readonly Pickup[] = [], owner = -1): { x: number; y: number } | null {
  return clearSpot(world, rng, POWER_UP.TELEPORT_PLANET_GAP, POWER_UP.TELEPORT_SHIP_GAP, pickups, POWER_UP.TELEPORT_PICKUP_GAP, POWER_UP.EDGE, teleportLanding(world, owner));
}

/**
 * Whether a spot is somewhere a ship may come to rest — and so somewhere an aimed black hole may be planted:
 * inside the field, clear of every planet and of every hole already there.
 */
function isLanded(world: World, x: number, y: number): boolean {
  if (x < POWER_UP.EDGE || x > world.width - POWER_UP.EDGE || y < POWER_UP.EDGE || y > world.height - POWER_UP.EDGE) return false;
  if (world.planets.some((p) => distance(x, y, p.x, p.y) < p.radius + POWER_UP.TELEPORT_PLANET_GAP)) return false;
  return !world.holes.some((h) => distance(x, y, h.x, h.y) < h.radius + POWER_UP.HOLE_GAP);
}

/**
 * Where ship `owner` may land, as a test made once and asked of many spots: somewhere a ship may rest (see
 * `isLanded`), and far enough from every other living ship. In a Solar System everything turns on with its
 * orbit, the ship too, so the spot has to stay clear of it all every turn after: a ship or planet that turns
 * at the ship's own speed keeps its distance on the orbits for good, and on the field comes as close as that
 * (where the two lie one above the other: the orbits are wider than tall); one that turns at another speed
 * laps the ship and passes it at the gap between their orbits. And the ship's orbit has to stay inside the
 * field, or it is pushed along the edge and off its orbit, into whatever rides there.
 */
export function teleportLanding(world: World, owner: number): (spot: { x: number; y: number }) => boolean {
  const gap = POWER_UP.TELEPORT_AIMED_SHIP_GAP;
  const ships = world.ships.filter((s, i) => i !== owner && s.alive);
  if (!world.planets.some((p) => p.sun)) {
    return (spot) => isLanded(world, spot.x, spot.y) && ships.every((s) => distance(s.x, s.y, spot.x, spot.y) >= gap);
  }
  // Each as a point on the orbits (where turning keeps distances), with how close it may stay and how close it may pass. A planet only must not run into the ship.
  const onOrbits = (x: number, y: number) => {
    const { r, a } = orbitOf(x, y, world);
    return { r, sector: orbitSector(r, world), u: Math.cos(a) * r, v: Math.sin(a) * r };
  };
  const bodies = [
    ...ships.map((s) => ({ ...onOrbits(s.x, s.y), stay: gap, pass: gap })),
    ...world.planets.filter((p) => !p.sun).map((p) => ({ ...onOrbits(p.x, p.y), stay: p.radius + POWER_UP.TELEPORT_PLANET_GAP, pass: p.radius + PHYSICS.SHIP_RADIUS })),
  ];
  const widest = freeOrbitLimit(world);
  return (spot) => {
    if (!isLanded(world, spot.x, spot.y)) return false;
    const o = onOrbits(spot.x, spot.y);
    if (o.r > widest) return false;
    return bodies.every((b) => (b.sector === o.sector ? Math.hypot(b.u - o.u, b.v - o.v) >= b.stay : Math.abs(b.r - o.r) >= b.pass));
  };
}

/**
 * The point `power` puts along `angle` from the ship, walked back along the ray until it is somewhere
 * a ship may rest and a black hole may be planted. So it never lands inside a planet or an existing hole,
 * or off the field. Null when the ray offers no such spot. Used by both the teleport and the black hole;
 * a teleport names its ship (`ship`), and the spot is walked back past the other ships too.
 */
export function aimedSpot(world: World, from: { x: number; y: number }, angle: number, power: number, ship?: number): { x: number; y: number } | null {
  const dir = aimDirection(angle);
  // A power from 0 to TELEPORT_MAX_POWER reaches nothing to half the field across; more power changes nothing.
  const lands = ship === undefined ? (spot: { x: number; y: number }) => isLanded(world, spot.x, spot.y) : teleportLanding(world, ship);
  const full = (Math.min(POWER_UP.TELEPORT_MAX_POWER, Math.max(0, power)) / AIM.MAX_POWER) * POWER_UP.TELEPORT_RANGE;
  for (let reach = full; reach > 0; reach -= POWER_UP.TELEPORT_AIM_STEP) {
    const x = from.x + dir.x * reach;
    const y = from.y + dir.y * reach;
    if (lands({ x, y })) return { x, y };
  }
  return null;
}

/** Whether a black hole may be planted at `spot` by ship `owner`: far enough from every other living ship. */
export function blackHoleFits(world: World, spot: { x: number; y: number }, owner: number): boolean {
  return world.ships.every((s, i) => i === owner || !s.alive || distance(s.x, s.y, spot.x, spot.y) >= POWER_UP.BLACKHOLE_PLAYER_GAP);
}

/**
 * Where a CPU sets the two portals of a wormhole: one a little way out from its own ship, towards the enemy,
 * and one close to the enemy, so a shot that goes in at the first comes out near its target. Each is walked
 * back along that line until it is clear of planets and holes and of the other portal. Null when the line
 * offers no such pair.
 */
export function cpuWormholeSpots(world: World, from: { x: number; y: number }, to: { x: number; y: number }, owner = -1): [{ x: number; y: number }, { x: number; y: number }] | null {
  const d = distance(from.x, from.y, to.x, to.y);
  if (!d) return null;
  const [ux, uy] = [(to.x - from.x) / d, (to.y - from.y) / d];
  const pick = (reach: number, others: { x: number; y: number }[]): { x: number; y: number } | null => {
    for (let r = reach; r > 0; r -= POWER_UP.TELEPORT_AIM_STEP) {
      const spot = { x: from.x + ux * r, y: from.y + uy * r };
      if (isLanded(world, spot.x, spot.y) && portalFits(world, spot, others, owner)) return spot;
    }
    return null;
  };
  const first = pick(0.3 * d, []);
  const second = first && pick(0.75 * d, [first]);
  return first && second ? [first, second] : null;
}

/**
 * Where an aimed nebula lands: the point `power` puts along `angle`, walked back only until the whole cloud
 * fits inside the field. A cloud may cover a planet or a hole, so nothing else blocks it. Null at no reach.
 */
export function nebulaSpot(world: World, from: { x: number; y: number }, angle: number, power: number): { x: number; y: number } | null {
  const dir = aimDirection(angle);
  const full = (Math.min(POWER_UP.TELEPORT_MAX_POWER, Math.max(0, power)) / AIM.MAX_POWER) * POWER_UP.TELEPORT_RANGE;
  const gap = POWER_UP.NEBULA_EDGE_GAP;
  for (let reach = full; reach > 0; reach -= POWER_UP.TELEPORT_AIM_STEP) {
    const x = from.x + dir.x * reach;
    const y = from.y + dir.y * reach;
    if (x >= gap && x <= world.width - gap && y >= gap && y <= world.height - gap) return { x, y };
  }
  return null;
}

/**
 * The planet an aimed planet killer would remove: the first one the aim ray enters, however far off. Only the
 * angle aims it: the power plays no part, so no planet is ever out of reach. Null when the ray meets no
 * planet, so a miss spends nothing.
 */
export function aimedPlanet(world: World, from: { x: number; y: number }, angle: number): { index: number; x: number; y: number } | null {
  const dir = aimDirection(angle);
  const full = Math.hypot(world.width, world.height);
  for (let reach = POWER_UP.TELEPORT_AIM_STEP; reach <= full; reach += POWER_UP.TELEPORT_AIM_STEP) {
    const x = from.x + dir.x * reach;
    const y = from.y + dir.y * reach;
    for (let i = 0; i < world.planets.length; i++) {
      const p = world.planets[i];
      if (!p.sun && distance(x, y, p.x, p.y) < p.radius) return { index: i, x: p.x, y: p.y };
    }
  }
  return null;
}

/**
 * Where an aimed planetary defense would stand: the surface point of the first planet the aim ray enters,
 * however far off. Like the planet killer only the angle aims it. Null when the ray meets no planet.
 */
export function aimedSurface(world: World, from: { x: number; y: number }, angle: number): { x: number; y: number; planet: number; radius: number } | null {
  const hit = aimedPlanet(world, from, angle);
  if (!hit) return null;
  const planet = world.planets[hit.index];
  const dx = from.x - planet.x;
  const dy = from.y - planet.y;
  // The ray enters the planet from the ship's side: walk back along it to the rim.
  const dir = aimDirection(angle);
  const b = dx * dir.x + dy * dir.y;
  const t = -b - Math.sqrt(Math.max(0, b * b - (dx * dx + dy * dy - planet.radius * planet.radius)));
  return { x: from.x + dir.x * t, y: from.y + dir.y * t, planet: hit.index, radius: planet.radius * POWER_UP.DEFENSE_RADIUS_SHARE };
}

/**
 * Every fourth physics step is sampled into the preview polyline, plus the muzzle and the last one.
 */
const PREVIEW_STRIDE = 4;

/**
 * How many point pairs a full preview window yields. The renderer fades a path against this, and not
 * against the path it was handed, so a shot that ends early — it hit something — cannot be told from
 * a shot that flies on by where or how its preview fades.
 */
export const PREVIEW_POINTS = 2 + Math.floor(Math.round(POWER_UP.PREVIEW_SECONDS / PHYSICS.DT) / PREVIEW_STRIDE);

/**
 * The first seconds of the flight a shot would make from the current aim, as a flat [x0, y0, x1, y1, …]
 * polyline. Stops early when the shot ends (it hits something) or leaves the field, so a short path is a
 * prefix of a full one: sample `i` is the same moment either way, which is what lets a fade be measured
 * in the window rather than along the path.
 */
export function previewPath(world: World, shooter: number, angle: number, power: number, rules: ShotRules): number[] {
  const shot = new Shot(world, shooter, angle, power, rules);
  const points = [shot.x, shot.y];
  const steps = Math.round(POWER_UP.PREVIEW_SECONDS / PHYSICS.DT);
  for (let i = 0; i < steps; i++) {
    if (shot.step()) break;
    if (i % PREVIEW_STRIDE === PREVIEW_STRIDE - 1) points.push(shot.x, shot.y);
  }
  points.push(shot.x, shot.y);
  return points;
}

/** The turns (radians) a split adds to a shot: one copy either side of it. */
export const SPLIT_TURNS: readonly number[] = [(-POWER_UP.SPLIT_SPREAD * Math.PI) / 180, (POWER_UP.SPLIT_SPREAD * Math.PI) / 180];

/** The pickups a shot passes close enough to take, as indices into `pickups`. */
export function touchedPickups(pickups: readonly Pickup[], x: number, y: number): number[] {
  const hits: number[] = [];
  pickups.forEach((p, i) => {
    if (distance(x, y, p.x, p.y) < POWER_UP.PICKUP_RADIUS) hits.push(i);
  });
  return hits;
}
