import { activeMechanics, type ActiveMechanics, type Contact } from './mechanics';
import './builtin-mechanics';
import { cloneObject, type WorldObject } from './objects';
import { ANOMALY, DEFENSE, LOOP_MARGIN, PLASMA, NEBULA, PHYSICS, SOLAR_STORM, WORMHOLE, type EdgeMode } from './config';

// Read once: Shot.step is the innermost loop of every CPU search and killcam, and an imported binding is slower to read than a local one.
const { DT, G, SHIP_RADIUS, OUT_MARGIN } = PHYSICS;

export type PlanetStyle = 'rocky' | 'gas' | 'ice' | 'lava' | 'ocean' | 'desert' | 'acid' | 'carbon' | 'crystal' | 'living' | 'machine' | 'iron' | 'eyeball' | 'hycean' | 'fungal' | 'volcanic' | 'star';

/** A kind of world an extension added, named `<extension id>:<name>` (`src/sim/planet-styles.ts`). In a world it is only a string. */
export type ExtraPlanetStyle = `${string}:${string}`;
/** Every style a planet may have: the game's own and those of extensions. */
export type AnyPlanetStyle = PlanetStyle | ExtraPlanetStyle;

export interface Planet {
  x: number;
  y: number;
  radius: number;
  mass: number;
  /** Purely visual — texture seed (also the planet's identity for render caches), look and tint. */
  seed: number;
  style: AnyPlanetStyle;
  tint: string;
  /** A style of an extension: how many times as many hits the planet takes under Unstable as its size alone gives (set when the world is made, never otherwise). */
  tough?: number;
  /** The antigravity power-up has turned this planet's gravity round: it pushes shots away instead of pulling them in. */
  reversed?: boolean;
  /** Unstable: impact angles retained as the round’s hit log; its length sets the damage. */
  fractures?: number[];
  /** The sun of the Solar System mode: the system turns around it, and no power-up can touch it. */
  sun?: boolean;
  /** Sudden death: how far the sun has turned into a red giant (0 → 1), for its look. */
  giant?: number;
  /** Sudden death: the sun went supernova, and what is left is a neutron star in a planetary nebula. */
  neutron?: boolean;
}

/** Unstable: small moons take two hits, larger worlds proportionally more. */
export const planetDurability = (planet: Pick<Planet, 'radius' | 'tough'>): number =>
  planet.tough === undefined ? Math.max(2, Math.ceil(planet.radius / 12)) : Math.max(2, Math.ceil((planet.radius / 12) * planet.tough));

/** Where a shot came back out of the white hole: on the edge, the way out of the field there, when, and which hole it fell into. */
export interface WhiteExit { x: number; y: number; out: number; at: number; hole: number }

export interface Ship {
  x: number;
  y: number;
  alive: boolean;
  /** Power-ups: a shield soaks up the next shot that would hit the ship (it is used up doing so). */
  shield?: boolean;
  /** Sudden death (Classic): how hard the ship pulls in its enemies' shots, as a mass. Its own side's shots don't feel it. */
  pull?: number;
  /** The ship's team while it pulls (null in a free for all), so its teammates' shots fly past unbent. */
  team?: number | null;
}

export interface BlackHole {
  x: number;
  y: number;
  /** Event horizon: whatever crosses it is gone. */
  radius: number;
  mass: number;
}

/** A cloud from a nebula power-up or solar storm. Only nebula clouds slow shots and deepen gravity. */
export interface Nebula {
  x: number;
  y: number;
  radius: number;
  /** Fixes the cloud's uneven outline, so it is drawn the same everywhere and never changes once laid. */
  seed: number;
  /** Thrown out by the sun's storm in a Solar System rather than placed: it gives entering shots an electric kick. */
  storm?: boolean;
  /** A storm cloud in its last turn of the system: it thins away and is gone when the turn ends. */
  fading?: boolean;
}

/** Per-shot contact state, kept in snapshots so a guest never repeats a storm kick on restore. */
export interface StormContactSnapshot {
  seed: number;
  inside: boolean;
  entries: number;
}

/** A pair of mouths the wormhole power-up has placed: a shot entering one leaves by the other. No gravity, no kill. */
export interface Wormhole {
  /** Which wormhole this is, for its colours and number: it keeps them when another is swallowed. */
  id: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  radius: number;
}

/** The id the next wormhole gets: one past the highest on the field, so a swallowed one never renumbers the rest. */
export function nextWormholeId(world: Pick<World, 'wormholes'>): number {
  return world.wormholes.reduce((next, w) => Math.max(next, w.id + 1), 0);
}

/**
 * Whether a portal can be set at this spot: clear of every portal on the field and of the `others` (the entry
 * of the pair being set), so that no two portals overlap, and far enough from every living ship but the
 * `owner`'s. Any distance is fine beyond that.
 */
export function portalFits(world: Pick<World, 'wormholes' | 'ships'>, spot: { x: number; y: number }, others: readonly { x: number; y: number }[] = [], owner = -1): boolean {
  const clear = (x: number, y: number): boolean => Math.hypot(spot.x - x, spot.y - y) >= WORMHOLE.GAP;
  return world.wormholes.every((w) => clear(w.ax, w.ay) && clear(w.bx, w.by)) && others.every((o) => clear(o.x, o.y))
    && world.ships.every((s, i) => i === owner || !s.alive || Math.hypot(spot.x - s.x, spot.y - s.y) >= WORMHOLE.PLAYER_GAP);
}

/** How far a trail point may sit from a mouth and still be that mouth: the wire rounds points to a tenth. */
const MOUTH_TOLERANCE = 0.06;

/**
 * Whether the trail segment ending at point `i` (an index into the flat x, y list) is a wormhole jump from one
 * mouth to the other rather than flight. Compared with a tolerance, because a guest's trail arrives rounded.
 */
export function isWormholeJump(points: readonly number[], i: number, wormholes: readonly Wormhole[]): boolean {
  const near = (x: number, y: number, mx: number, my: number): boolean => Math.abs(x - mx) <= MOUTH_TOLERANCE && Math.abs(y - my) <= MOUTH_TOLERANCE;
  const [x0, y0, x1, y1] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
  return wormholes.some((w) => (near(x0, y0, w.ax, w.ay) && near(x1, y1, w.bx, w.by)) || (near(x0, y0, w.bx, w.by) && near(x1, y1, w.ax, w.ay)));
}

/**
 * Whether the trail segment ending at point `i` is no flight and must not be drawn as a line: a jump between the two
 * mouths of a wormhole, or a jump across the field where a shot came out beyond the opposite edge of a loop. A shot never
 * flies more than a few pixels between two trail points, so more than 60 field units is a portal jump, including a White Hole return.
 */
export function isTrailBreak(points: readonly number[], i: number, wormholes: readonly Wormhole[]): boolean {
  if (Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]) > 60) return true;
  return wormholes.length > 0 && isWormholeJump(points, i, wormholes);
}

/** A planetary defense the power-up has set on a planet's surface: it tracks every shot that flies through its dome, bar its owner's side, and shoots it down. */
export interface Defense {
  /** Where it stands: on the planet's surface. */
  x: number;
  y: number;
  /** The dome it covers: 1.7 times the planet's radius round the turret. Only the part outside the rock counts. */
  radius: number;
  /** The seed of the planet it stands on: it goes where that planet goes, and is gone when the planet is. */
  planet: number;
  /** Who set it: its ring and turret are drawn in this player's colour. */
  owner: number;
  /** The players whose shots fly through unharmed: whoever set it, and their team. */
  protects: number[];
  /** Players whose ships its stray missiles fly through, though it fires at their shots (the daily challenge's pilot). */
  spares?: number[];
  /** An armor-piercing shot has knocked the cannon out: it neither fires nor shows any more, for the rest of the round. */
  wrecked?: boolean;
}

/** A missile a planetary defense has fired at a shot. It lives with the shot it chases (`Shot.missiles`). */
export interface Missile {
  /** The defense it came from, an index into `world.defenses`. */
  defense: number;
  x: number;
  y: number;
  heading: number;
  /** How fast it flies (px/s): a multiple of the speed of the shot it was fired at, when it was fired. */
  speed: number;
  /** Seconds in the air. */
  age: number;
  /** The throw of the dice for this missile, 0 to 1, made when it was fired: it hits if this is below the chance where it catches the shot. */
  roll: number;
  /** Still after its shot. A missile that has lost it is taken out of the list and flies on as a shot of its own (`Shot.strays`). */
  chasing: boolean;
  /** Where it has been, [x0, y0, x1, y1, …], newest last: its exhaust. */
  trail: number[];
}

/** How surely a missile of this defense hits a shot it catches at `distance` from the turret: 0 beyond the area. */
export function defenseChance(d: Pick<Defense, 'radius'>, distance: number): number {
  for (const zone of DEFENSE.ZONES) if (distance < d.radius * zone.reach) return zone.chance;
  return 0;
}

/** How far the point (px, py) is from the segment from (ax, ay) to (bx, by). */
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

/** Where a cannon's icon is centred: its turret head, out from the surface on the line from the planet's heart through the turret. */
export function cannonHead(world: Pick<World, 'planets'>, d: Pick<Defense, 'x' | 'y' | 'planet'>): { x: number; y: number } {
  const rock = world.planets.find((p) => p.seed === d.planet);
  const out = rock ? Math.atan2(d.y - rock.y, d.x - rock.x) : 0;
  return { x: d.x + Math.cos(out) * DEFENSE.CANNON_HEAD, y: d.y + Math.sin(out) * DEFENSE.CANNON_HEAD };
}

/** A number from 0 to 1 that is the same for the same seed and salt, and unlike for another: the dice of a replay. */
function dice(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface World {
  width: number;
  height: number;
  planets: Planet[];
  /** One ship per player, indexed like the players. */
  ships: Ship[];
  /** Every black hole on the field: the Event Horizon one (if any) first, then any the black-hole power-up has spawned. */
  holes: BlackHole[];
  /** Every nebula cloud the nebula power-up has placed. */
  nebulae: Nebula[];
  /** Every wormhole the wormhole power-up has placed. */
  wormholes: Wormhole[];
  /** Every planetary defense the defense power-up has set. */
  defenses: Defense[];
  /**
   * What an extension put on the field (`objects.ts`): a mirror, a wall, a bumper. Plain data: absent in nearly every world, and then
   * nothing here costs anything.
   */
  objects?: WorldObject[];
  /** Bumped whenever planets, the holes, the nebulae, the wormholes or the defenses change, so cached render layers know to rebuild. */
  version: number;
}

export interface ShotRules {
  /** What the edge of the field does to a shot: it flies out and is lost, bounces back, or comes out on the opposite side. */
  edges: EdgeMode;
  /** Seconds of flight before a shot fizzles out. */
  timeLimit: number;
  /** Anomaly Trick Shots Only: a shot flies through ships harmlessly until a bounce, a wormhole, a loop's edge or a swing-by arms it. */
  trickShots?: boolean;
  /** Anomaly Pinball: a planet throws a shot back off its surface instead of stopping it. */
  pinball?: boolean;
  /** Anomaly Zeitzünder: seconds after which a shot goes off where it is (0 or none: it never does). */
  fuse?: number;
  /** Anomaly Fusion: two shots that meet melt into one instead of cancelling each other out (the volley does it). */
  fusion?: boolean;
  whiteHole?: boolean;
  unstable?: boolean;
  /**
   * Mechanics added from outside the game (`registerForce`) act in this flight. Only a match that stays on this device
   * sets it: a flight that guests, a replay or the daily challenge fly alike must never feel what only one of them has.
   */
  extra?: boolean;
  /** The anomalies of extensions this flight plays by (`mine:wind`): their mechanics act in it. */
  extraAnomalies?: readonly string[];
  /** The values of the rules of extensions that differ from their default (`mine:wind` → 'strong'): the mechanics of those rules read them. */
  extraRules?: Readonly<Record<string, ExtraRuleValue>>;
  /** Dark Matter: the field is dark to each player but where their own shots flew. Only a picture: the flight never reads it. */
  darkMatter?: boolean;
}

/** The value of a rule an extension added to the rules of a game: a switch, one of a few words or numbers, or several words. */
export type ExtraRuleValue = boolean | number | string | readonly string[];

/** What a mechanic told the display about a flight (`Shot.note`): where and when (shot time) it happened. */
export interface ShotNote {
  kind: string;
  value: number;
  x: number;
  y: number;
  time: number;
}

export type ShotEnd =
  | { kind: 'ship'; ship: number }
  | { kind: 'planet'; planet: number; surface?: { x: number; y: number; radius: number } }
  /** Which black hole swallowed it, as an index into `world.holes`. */
  | { kind: 'hole'; hole: number }
  /** Which defense shot it down, as an index into `world.defenses`, and the odds its missile had where it caught the shot. */
  | { kind: 'shotdown'; defense: number; chance: number }
  | { kind: 'clash'; other: number }
  | { kind: 'lost' }
  | { kind: 'timeout' }
  /** Zeitzünder: the fuse burnt down and the shot went off where it was. */
  | { kind: 'blast' }
  /** Fusion: the shot met another and melted into a new one, `into` (an index into the volley's shots). */
  | { kind: 'fused'; into: number };

/** Trick-shot moments a projectile can rack up on its way. */
export type StyleKind = 'swingby' | 'bank' | 'graze' | 'photon' | 'airtime';

export interface StyleEvent {
  kind: StyleKind;
  x: number;
  y: number;
}

/** A pass counts as a swing-by once gravity has turned the shot by this much. */
const SWING_TURN = (40 * Math.PI) / 180;
/** Closer than this to a planet's surface (without touching) is a graze. */
const GRAZE_GAP = 5;
/** Flight time in seconds that earns the airtime bonus on a hit. */
const AIRTIME = 6;

/**
 * Whether the world and rules still offer any way to arm a trick shot:
 * reflecting or looping edges, a planet (for swing-bys or pinball), a black hole (swing-bys, photon rings),
 * or a wormhole. When none exist, Trick Shots Only cannot be satisfied.
 */
export function hasTrickShotSources(world: World, rules: ShotRules): boolean {
  if (rules.edges === 'wall' || rules.edges === 'loop') return true;
  if (world.planets.length > 0 || world.holes.length > 0) return true;
  if (world.wormholes.length > 0) return true;
  return false;
}

interface Encounter {
  inside: boolean;
  /** Accumulated signed turn of the velocity while inside, radians. */
  turn: number;
  minGap: number;
  photons: number;
}

/** Unit vector of an aim angle. 0° points right, angles grow counter-clockwise (screen y points down). */
export function aimDirection(angleDeg: number): { x: number; y: number } {
  const a = (angleDeg * Math.PI) / 180;
  return { x: Math.cos(a), y: -Math.sin(a) };
}

const contains = (n: Nebula, x: number, y: number): boolean => {
    const dx = n.x - x;
    const dy = n.y - y;
    return dx * dx + dy * dy < n.radius * n.radius;
};

/** Whether a point is inside any nebula or solar-storm cloud. */
export function inNebula(nebulae: readonly Nebula[], x: number, y: number): boolean {
  return nebulae.some((n) => contains(n, x, y));
}

/** Whether a point is inside a nebula power-up cloud, excluding solar-storm clouds. */
export function inPowerUpNebula(nebulae: readonly Nebula[], x: number, y: number): boolean {
  // A plain loop: it runs in the hottest part of the step, and a callback made for every call is garbage.
  for (let i = 0; i < nebulae.length; i++) {
    const n = nebulae[i];
    if (!n.storm && contains(n, x, y)) return true;
  }
  return false;
}

/** The solar-storm patch around a point, if there is one. */
export function stormCloudAt(nebulae: readonly Nebula[], x: number, y: number): Nebula | undefined {
  return nebulae.find((n) => n.storm && contains(n, x, y));
}

export function normalizeAngle(deg: number): number {
  const a = deg % 360;
  return a < 0 ? a + 360 : a;
}

export function cloneWorld(w: World): World {
  return {
    ...w,
    planets: w.planets.map((p) => ({ ...p, ...(p.fractures ? { fractures: [...p.fractures] } : {}) })),
    ships: w.ships.map((s) => ({ ...s })),
    holes: w.holes.map((h) => ({ ...h })),
    nebulae: w.nebulae.map((n) => ({ ...n })),
    wormholes: w.wormholes.map((o) => ({ ...o })),
    defenses: w.defenses.map((d) => ({ ...d, protects: [...d.protects] })),
    ...(w.objects ? { objects: w.objects.map(cloneObject) } : {}),
  };
}

/** Where a broken planet is kept in a shot's view: so far off that its (no) pull cannot divide by a distance of nothing. */
const GONE = 1e9;

/**
 * One projectile, advanced in fixed steps with semi-implicit Euler (stable for orbits).
 * The live game, the CPU planner and the killcam all drive this class, so a replay is exact.
 */
export class Shot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  time = 0;
  end: ShotEnd | null = null;
  /** Trick-shot log; null when not recorded (CPU planning skips event storage). */
  readonly style: StyleEvent[] | null;
  /** Production swing-by events, including repeated passes of the same body. */
  swingbys = 0;
  /**
   * The shields this shot has bounced off, in order: the volley consumes each shield and turns these
   * into events. Cleared by the caller, never by the shot, so a live volley and a replay see the same.
   */
  readonly reflects: { ship: number; x: number; y: number }[] = [];
  /**
   * The ships this shot has passed through (armor piercing), each once, in order. The volley kills them;
   * the shot itself only records them, so a planner's sample never mutates the world.
   */
  readonly hits: { ship: number; x: number; y: number }[] = [];
  /** One per planet, then one per black hole. */
  private readonly encounters: Encounter[] | null;
  /** The mechanics that act in this shot, found once when it was made; null when none does. */
  private readonly mechanics: ActiveMechanics | null;
  private readonly pull = { ax: 0, ay: 0 };
  /** What the mechanics that act in this shot keep in it: plain data by the mechanic's name, copied when the shot is forked. */
  private readonly kept = new Map<string, unknown>();
  /** The wormhole jumps this shot has made since the caller last cleared them: the volley puts both mouths in the trail, so a drawn trail can break between them. */
  readonly warps: { fromX: number; fromY: number; toX: number; toY: number }[] = [];
  /** Which defenses have fired at this shot already (an index into `world.defenses`): each fires once. */
  readonly fired: boolean[] = [];
  /** The missiles chasing this shot, and those that lost it and are still flying out. */
  readonly missiles: Missile[] = [];
  /** The dice of this shot, the same on every replay: it is made from the aim, so identical shots meet identical luck. */
  seed: number;
  /** Whether the shot can kill. Always, unless Trick Shots Only is on: then only once something has armed it. */
  armed: boolean;
  /** Fusion: this shot is two melted into one. It is wider for the ships it meets, and never melts again. */
  fused = false;
  /** Where the shot was armed since the caller last cleared this (Trick Shots Only): the volley turns it into an event. */
  readonly arms: { x: number; y: number }[] = [];
  /** Ships an unarmed shot flew through since the caller last cleared this (Trick Shots Only): a warning, no kill. */
  readonly warnings: { ship: number; x: number; y: number }[] = [];
  /** Where the shot came off a planet since the caller last cleared this (Pinball). */
  readonly bumps: { planet: number; x: number; y: number }[] = [];
  /** Loop edge: how often the shot was carried across the field since the caller last cleared this. */
  wraps = 0;
  /** White Hole: how often a black hole sent the shot back since the caller last cleared this. */
  returns = 0;
  /** When (shot time) this shot last came off each planet, by planet index, within ANOMALY.BUMP_WINDOW: a shot that rattles on one planet goes off. */
  private readonly bumpTimes = new Map<number, number[]>();
  /** Ships an unarmed shot has flown through already, so each is warned once. */
  private readonly warned = new Set<number>();
  /** How many times this shot has entered each storm cloud, and whether it is there now. */
  private readonly stormContacts = new Map<number, { inside: boolean; entries: number }>();
  /** The defenses that fired at this shot since the caller last cleared this. */
  readonly launches: { defense: number }[] = [];
  /** The missiles that lost the shot since the caller last cleared this. */
  readonly misses: { defense: number; x: number; y: number }[] = [];
  /**
   * The missiles that lost this shot since the caller last cleared this, each with the way it was flying: the
   * volley sends every one on as a shot of its own, which gravity bends and which hits what it meets.
   */
  readonly strays: { defense: number; x: number; y: number; vx: number; vy: number; trail: number[] }[] = [];
  /** The mouth (wormhole index * 2 + end) this shot last left by: it is ignored until the shot is clear of it, so it is not carried back at once. */
  private portal = -1;
  /** Presentation state follows shot time, so replay and restored guests agree. */
  stormUntil = 0;
  whiteExit?: WhiteExit;
  readonly planetHits: { seed: number; angle: number }[] = [];
  private readonly damage = new Map<number, number>();
  /**
   * Unstable: this shot's own view of the planets once it has broken one open, with the broken planet left in place
   * as a body without radius or mass, far off the field (so the indices stay put, and the hot loops need no check of their own). Null
   * until then: the shot reads the world's planets.
   */
  private broken: Planet[] | null = null;

  /**
   * Whether the display wants to hear what mechanics note (`note`). Off by default and in every flight the CPU plans, so a mechanic
   * that notes costs nothing there; the display switches it on for the shots it has an effect handler for. Never read by the simulation.
   */
  noting = false;
  private notes: ShotNote[] | null = null;

  /**
   * A mechanic tells the display something happened (a ghost went through a planet, a gust pushed): a plain record at the shot's place
   * and time, left here and never read by the simulation, so the flight is the same with or without anyone listening. Ignored unless
   * the display has switched `noting` on; at most 16 wait to be taken. `kind` is the mechanic's own word for it, `value` a number it
   * may add (a strength, a count).
   */
  note(kind: string, value = 0): void {
    if (!this.noting) return;
    const notes = (this.notes ??= []);
    if (notes.length < 16) notes.push({ kind, value, x: this.x, y: this.y, time: this.time });
  }

  /** The notes since the last call, oldest first; null when there are none. */
  takeNotes(): ShotNote[] | null {
    const notes = this.notes;
    this.notes = null;
    return notes;
  }

  /** The ids of the mechanics acting in this shot, in the order they act. */
  get mechanicIds(): readonly string[] {
    return this.mechanics?.ids ?? [];
  }

  /**
   * What a mechanic keeps in this shot between steps, made by `create` the first time. It must be plain data (it is copied
   * with `structuredClone` when the shot is forked) and may depend on nothing but the shot itself.
   */
  memory<T>(id: string, create: () => T): T {
    if (!this.kept.has(id)) this.kept.set(id, create());
    return this.kept.get(id) as T;
  }

  /** A live volley has taken a planet out of the world: the shot reads the world again, and its encounter indices follow. */
  forgetPlanet(index: number): void {
    this.broken = null;
    this.encounters?.splice(index, 1);
  }

  /** Ships already passed through, so one hull is only ever reported once. */
  private readonly pierced = new Set<number>();
  /** The cannons this armor-piercing shot has knocked out by striking their planet (an index into `world.defenses`); the volley marks them wrecked and clears this. */
  readonly wrecks: { defense: number; x: number; y: number }[] = [];
  /** The cannons whose icon this shot has touched already, so each is reported once. */
  private readonly struck = new Set<number>();
  /** Where this shot was when the cannons were last checked: the start of the stretch to check now. */
  private strikeX: number | null = null;
  private strikeY: number | null = null;

  constructor(
    readonly world: World,
    readonly shooter: number,
    readonly angle: number,
    readonly power: number,
    readonly rules: ShotRules,
    trackStyle: boolean | 'metrics' = false,
    /** Ships this shot flies straight through (the neighbour grace period). */
    readonly spare: readonly number[] = [],
    /** Armor piercing: the shot goes through ships — shields and all — instead of stopping on them. */
    private readonly pierce = false,
    /** Plasma: the shot is hard to bend, and the clouds leave it alone. */
    readonly plasma = false,
    /** The extension power-up this shot carries (`mine:ghost`), if any: the mechanics of that power-up act in it. */
    readonly rider: string | null = null,
  ) {
    const ship = world.ships[shooter];
    const dir = aimDirection(angle);
    const speed = power * PHYSICS.SPEED_PER_POWER;
    this.x = ship.x + dir.x * PHYSICS.MUZZLE;
    this.y = ship.y + dir.y * PHYSICS.MUZZLE;
    this.vx = dir.x * speed;
    this.vy = dir.y * speed;
    let seed = 0x811c9dc5;
    for (const n of [shooter, Math.round(angle * 1000), Math.round(power * 1000)]) seed = Math.imul(seed ^ (n | 0), 16777619);
    this.seed = seed >>> 0;
    this.armed = !rules.trickShots;
    this.mechanics = activeMechanics(this);
    this.style = trackStyle === true ? [] : null;
    // Trick Shots Only needs the swing-bys of every flight, a CPU's samples included: one arms the shot.
    this.encounters = trackStyle || rules.trickShots
      ? Array.from({ length: world.planets.length + world.holes.length }, () => ({ inside: false, turn: 0, minGap: Infinity, photons: 0 }))
      : null;
  }

  /** End the shot from outside (e.g. two projectiles colliding). */
  terminate(end: ShotEnd): void {
    if (!this.end) this.end = end;
  }

  snapshotStormContacts(): StormContactSnapshot[] {
    return [...this.stormContacts].map(([seed, contact]) => ({ seed, ...contact }));
  }

  /** What the mechanics keep in this shot (`memory`), copied for a volley's snapshot; nothing for a shot none of them keeps anything in, which is every shot of the game's own. */
  snapshotMemory(): Record<string, unknown> | undefined {
    return this.kept.size ? Object.fromEntries([...this.kept].map(([id, value]) => [id, structuredClone(value)])) : undefined;
  }

  /** Puts back what `snapshotMemory` took: a guest that restores the host's volley goes on from the same memory. */
  restoreMemory(memory: Readonly<Record<string, unknown>> | undefined): void {
    this.kept.clear();
    for (const [id, value] of Object.entries(memory ?? {})) this.kept.set(id, structuredClone(value));
  }

  restoreStormContacts(contacts: readonly StormContactSnapshot[] = []): void {
    this.stormContacts.clear();
    for (const contact of contacts) this.stormContacts.set(contact.seed, { inside: contact.inside, entries: contact.entries });
  }

  private updateStormContacts(): void {
    if (this.plasma) return;
    const clouds = this.world.nebulae;
    // The hottest loop of all: skip the map's iterator when no storm has been met (always, outside Solar).
    if (this.stormContacts.size) for (const [seed] of this.stormContacts) {
      if (!clouds.some((cloud) => cloud.storm && cloud.seed === seed)) this.stormContacts.delete(seed);
    }
    for (const cloud of clouds) {
      if (!cloud.storm) continue;
      const dx = cloud.x - this.x;
      const dy = cloud.y - this.y;
      const inside = dx * dx + dy * dy < cloud.radius * cloud.radius;
      const contact = this.stormContacts.get(cloud.seed) ?? { inside: false, entries: 0 };
      if (inside && !contact.inside) {
        this.kickFromStorm(cloud, contact.entries);
        contact.entries++;
      }
      contact.inside = inside;
      this.stormContacts.set(cloud.seed, contact);
    }
  }

  private kickFromStorm(cloud: Nebula, entry: number): void {
    const cloudSeed = Math.floor(cloud.seed * 0x1_0000_0000) >>> 0;
    const salt = Math.imul(cloudSeed ^ (entry + 1), 0x9e3779b1);
    const turn = (dice(this.seed, salt) * 2 - 1) * SOLAR_STORM.KICK_TURN_DEGREES * Math.PI / 180;
    const speed = SOLAR_STORM.KICK_MIN_SPEED + dice(this.seed, salt + 1) * (SOLAR_STORM.KICK_MAX_SPEED - SOLAR_STORM.KICK_MIN_SPEED);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const vx = this.vx;
    const vy = this.vy;
    this.vx = (vx * c - vy * s) * speed;
    this.vy = (vx * s + vy * c) * speed;
  }

  /**
   * A copy of this shot that flies on from the same point, its velocity turned by `turn` radians:
   * how a splitter forks a shot in mid-flight. The original keeps flying as it was.
   */
  fork(turn: number): Shot {
    const copy = new Shot(this.world, this.shooter, this.angle, this.power, this.rules, this.style !== null, this.spare, this.pierce, this.plasma, this.rider);
    copy.x = this.x;
    copy.y = this.y;
    copy.time = this.time;
    copy.swingbys = this.swingbys;
    copy.portal = this.portal;
    copy.armed = this.armed;
    copy.fused = this.fused;
    copy.stormUntil = this.stormUntil;
    copy.whiteExit = this.whiteExit ? { ...this.whiteExit } : undefined;
    for (const [seed, damage] of this.damage) copy.damage.set(seed, damage);
    for (const [planet, times] of this.bumpTimes) copy.bumpTimes.set(planet, [...times]);
    copy.broken = this.broken;
    copy.fired.push(...this.fired);
    copy.missiles.push(...this.missiles.map((m) => ({ ...m, trail: [...m.trail] })));
    copy.seed = Math.imul(this.seed ^ Math.round(turn * 1e6), 16777619) >>> 0;
    copy.restoreStormContacts(this.snapshotStormContacts());
    for (const [id, value] of this.kept) copy.kept.set(id, structuredClone(value));
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    copy.vx = this.vx * c - this.vy * s;
    copy.vy = this.vx * s + this.vy * c;
    if (this.style && copy.style) copy.style.push(...this.style);
    return copy;
  }

  /** Advance one physics step. Returns the end state once the shot is over. */
  step(): ShotEnd | null {
    if (this.end) return this.end;
    const dt = DT;
    const { ships, holes, nebulae, defenses, width, height } = this.world;
    const planets = this.broken ?? this.world.planets;
    const hx = this.vx;
    const hy = this.vy;
    // Where the step starts: a shot that falls into a white hole is reckoned from here, before the last steep kick of the well.
    const fromX = this.x;
    const fromY = this.y;
    this.updateStormContacts();

    let ax = 0;
    let ay = 0;
    for (const p of planets) {
      const dx = p.x - this.x;
      const dy = p.y - this.y;
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      const a = ((p.reversed ? -G : G) * p.mass) / d2;
      ax += (a * dx) / d;
      ay += (a * dy) / d;
    }
    for (const hole of holes) {
      const dx = hole.x - this.x;
      const dy = hole.y - this.y;
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      const a = (G * hole.mass) / d2;
      ax += (a * dx) / d;
      ay += (a * dy) / d;
    }
    // Mechanics that pull on the shot (sudden death's ships among them): none acts in most flights.
    const mechanics = this.mechanics;
    if (mechanics?.forces) {
      const pull = this.pull;
      pull.ax = ax;
      pull.ay = ay;
      for (let i = 0; i < mechanics.forces.length; i++) mechanics.forces[i].force(this, pull);
      ax = pull.ax;
      ay = pull.ay;
    }
    // A plasma shot feels only a share of every pull, and a cloud neither deepens it nor drags on it.
    if (this.plasma) {
      ax *= PLASMA.GRAVITY;
      ay *= PLASMA.GRAVITY;
    }
    // A cloud deepens the gravity and drags on the shot, so it both bends into the cloud and slows inside it.
    const clouded = !this.plasma && inPowerUpNebula(nebulae, this.x, this.y);
    if (clouded) {
      ax *= NEBULA.GRAVITY;
      ay *= NEBULA.GRAVITY;
    }
    this.vx += ax * dt;
    this.vy += ay * dt;
    if (clouded) {
      this.vx *= NEBULA.DRAG;
      this.vy *= NEBULA.DRAG;
      // The cloud may slow a shot, never stop it: below the floor the drag lets go entirely, so the shot
      // always crawls out of the cloud rather than hanging in it until the clock runs out.
      const speed2 = this.vx * this.vx + this.vy * this.vy;
      const floor = NEBULA.MIN_SPEED;
      if (speed2 > 0 && speed2 < floor * floor) {
        const k = floor / Math.sqrt(speed2);
        this.vx *= k;
        this.vy *= k;
      }
    }
    if (mechanics?.drags) for (let i = 0; i < mechanics.drags.length; i++) mechanics.drags[i].drag(this);
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.time += dt;

    let bounced = false;
    let wrapped = false;
    if (this.rules.edges === 'wall') {
      if (this.x < 0) { this.x = -this.x; this.vx = -this.vx; bounced = true; }
      else if (this.x > width) { this.x = 2 * width - this.x; this.vx = -this.vx; bounced = true; }
      if (this.y < 0) { this.y = -this.y; this.vy = -this.vy; bounced = true; }
      else if (this.y > height) { this.y = 2 * height - this.y; this.vy = -this.vy; bounced = true; }
    } else if (this.rules.edges === 'loop') {
      // The field closes on itself: a shot flies out beyond the edge to where it is carried across, and from beyond the opposite edge it comes back in, with its velocity unchanged.
      const m = LOOP_MARGIN;
      if (this.x < -m) { this.x += width + 2 * m; wrapped = true; }
      else if (this.x > width + m) { this.x -= width + 2 * m; wrapped = true; }
      if (this.y < -m) { this.y += height + 2 * m; wrapped = true; }
      else if (this.y > height + m) { this.y -= height + 2 * m; wrapped = true; }
    }
    if (wrapped) this.wraps++;
    if (bounced || wrapped) this.arm();
    if (this.encounters) this.trackStyle(hx, hy, bounced);
    if (this.world.wormholes.length) this.warp();
    if (mechanics?.touches) {
      for (let i = 0; i < mechanics.touches.length; i++) if (mechanics.touches[i].touch(this, fromX, fromY)) return this.finish({ kind: 'lost' });
    }

    if (this.pierce) this.strikeCannons();
    const reach = this.fused ? SHIP_RADIUS + ANOMALY.FUSED_REACH : SHIP_RADIUS;
    const r2 = reach * reach;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.alive || this.spare.includes(i)) continue;
      const dx = s.x - this.x;
      const dy = s.y - this.y;
      if (dx * dx + dy * dy >= r2) continue;
      // Trick Shots Only: an unarmed shot is only a warning. It flies on through the hull, shield and all.
      if (!this.armed) {
        if (!this.warned.has(i)) {
          this.warned.add(i);
          this.warnings.push({ ship: i, x: this.x, y: this.y });
        }
        continue;
      }
      // Armor piercing runs through a ship, shield or not: the hull is reported and the shot flies on. A
      // planet or a black hole still stops it, they are not hulls.
      if (this.pierce) {
        if (!this.pierced.has(i)) {
          this.pierced.add(i);
          this.hits.push({ ship: i, x: this.x, y: this.y });
        }
        continue;
      }
      // A shield bounces the shot off instead of letting it through: the shot flies on, and the shield is spent.
      if (s.shield) this.reflect(i, s.x, s.y);
      else return this.finish({ kind: 'ship', ship: i });
    }
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      const dx = p.x - this.x;
      const dy = p.y - this.y;
      if (dx * dx + dy * dy >= p.radius * p.radius) continue;
      if (this.rules.unstable && !p.sun) {
        const damage = Math.max(this.damage.get(p.seed) ?? 0, p.fractures?.length ?? 0) + 1;
        this.damage.set(p.seed, damage);
        this.planetHits.push({ seed: p.seed, angle: Math.atan2(this.y - p.y, this.x - p.x) });
        if (damage >= planetDurability(p)) this.break(p);
      }
      if (!this.rules.pinball) return this.finish({ kind: 'planet', planet: i, ...(this.rules.unstable ? { surface: { x: p.x, y: p.y, radius: p.radius } } : {}) });
      if (this.bounceOff(i, p)) return this.detonate();
    }
    for (let i = 0; i < holes.length; i++) {
      const hole = holes[i];
      const dx = hole.x - this.x;
      const dy = hole.y - this.y;
      if (dx * dx + dy * dy < hole.radius * hole.radius) {
        if (this.rules.whiteHole) this.escapeHole(i, fromX, fromY, hx, hy);
        else return this.finish({ kind: 'hole', hole: i });
      }
    }
    // Planetary defenses: a shot that flies into a defense's area (bar its own side's, and an armor-piercing shot, which the cannon cannot lock onto) gets a missile after it,
    // once per defense. The defense foresees the shot's path and holds its fire until a missile launched now
    // would just catch the shot where the odds are best; the missile homes in, and where it catches the shot decides whether it hits.
    for (let i = 0; i < defenses.length && !this.pierce; i++) {
      const d = defenses[i];
      if (this.fired[i] || d.wrecked || d.protects.includes(this.shooter)) continue;
      if ((d.x - this.x) ** 2 + (d.y - this.y) ** 2 >= d.radius * d.radius) continue;
      const aim = this.foresee(d);
      if (!aim.launch) continue;
      this.fired[i] = true;
      this.missiles.push({ defense: i, x: d.x, y: d.y, heading: Math.atan2(aim.y - d.y, aim.x - d.x), speed: this.missileSpeed(), age: 0, roll: dice(this.seed, i), chasing: true, trail: [d.x, d.y] });
      this.launches.push({ defense: i });
    }
    for (let k = this.missiles.length - 1; k >= 0; k--) {
      const missile = this.missiles[k];
      const d = defenses[missile.defense];
      missile.age += dt;
      if (missile.chasing) {
        // Pure pursuit with a limited turn: it follows a shot that bends, and loses one that cuts across too fast.
        let turn = Math.atan2(this.y - missile.y, this.x - missile.x) - missile.heading;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        const most = DEFENSE.MISSILE_TURN * (missile.speed / DEFENSE.MISSILE_SPEED) * dt;
        missile.heading += Math.max(-most, Math.min(most, turn));
      }
      missile.x += Math.cos(missile.heading) * missile.speed * dt;
      missile.y += Math.sin(missile.heading) * missile.speed * dt;
      const last = missile.trail.length;
      if (Math.hypot(missile.x - missile.trail[last - 2], missile.y - missile.trail[last - 1]) >= 6) {
        missile.trail.push(missile.x, missile.y);
        if (missile.trail.length > 36) missile.trail.splice(0, 2);
      }
      if (missile.chasing) {
        // Wide enough for the two to close in by one step's travel, or a fast pair could jump clean over each other.
        if (Math.hypot(this.x - missile.x, this.y - missile.y) < Math.max(DEFENSE.HIT_RADIUS, (missile.speed + Math.hypot(this.vx, this.vy)) * dt)) {
          const chance = defenseChance(d, Math.hypot(missile.x - d.x, missile.y - d.y));
          if (missile.roll < chance) {
            this.missiles.splice(k, 1);
            return this.finish({ kind: 'shotdown', defense: missile.defense, chance });
          }
          this.lose(missile, k);
        } else if (missile.age > DEFENSE.MISSILE_LIFE || Math.hypot(missile.x - d.x, missile.y - d.y) > d.radius * 1.5) {
          this.lose(missile, k);
        }
      }
    }
    const m = OUT_MARGIN;
    if (this.x < -m || this.x > width + m || this.y < -m || this.y > height + m) return this.finish({ kind: 'lost' });
    if (this.rules.fuse && this.time >= this.rules.fuse) return this.detonate();
    if (this.time >= this.rules.timeLimit) return this.finish({ kind: 'timeout' });
    return null;
  }

  /** Unstable: the shot has broken `planet` open for good. For this shot it is gone from here on. */
  private break(planet: Planet): void {
    this.broken = (this.broken ?? this.world.planets).map((p) => (p.seed === planet.seed ? { ...p, x: -GONE, y: -GONE, radius: 0, mass: 0 } : p));
  }

  /** Trick Shots Only: the shot can kill from now on. Noted once, where it happened, for the flash. */
  private arm(): void {
    if (this.armed) return;
    this.armed = true;
    this.arms.push({ x: this.x, y: this.y });
  }

  /** Gravitational potential per unit mass at (x, y) from what pulls (or, reversed, pushes) this shot: planets and black holes. */
  private potential(x: number, y: number): number {
    let phi = 0;
    for (const p of this.broken ?? this.world.planets) phi -= ((p.reversed ? -G : G) * p.mass) / Math.max(Math.hypot(p.x - x, p.y - y), p.radius);
    for (const h of this.world.holes) phi -= (G * h.mass) / Math.max(Math.hypot(h.x - x, h.y - y), h.radius);
    return this.plasma ? phi * PLASMA.GRAVITY : phi;
  }

  /**
   * White Hole: the shot comes back out at a seeded side and position of the edge (no shared RNG is consumed by planning, guests or replay), and is armed by the jump.
   * Its energy goes through the jump unchanged: what it gained falling into the hole it pays back climbing out to the edge,
   * so it does not come out at the hole's rim speed, too fast for any planet (pulling or reversed) to bend.
   */
  private escapeHole(index: number, fromX: number, fromY: number, fromVx: number, fromVy: number): void {
    const { width, height } = this.world;
    const salt = Math.round(this.time / DT) * 17 + index;
    let side = Math.floor(dice(this.seed, salt) * 4);
    const along = .08 + dice(this.seed, salt + 1) * .84;
    let x = side === 0 ? .5 : side === 1 ? width - .5 : along * width;
    let y = side === 2 ? .5 : side === 3 ? height - .5 : along * height;
    if (Math.hypot(x - this.x, y - this.y) < 64) {
      side ^= 1;
      x = side === 0 ? .5 : side === 1 ? width - .5 : along * width;
      y = side === 2 ? .5 : side === 3 ? height - .5 : along * height;
    }
    this.warps.push({ fromX: this.x, fromY: this.y, toX: x, toY: y });
    const inward = [0, Math.PI, Math.PI / 2, -Math.PI / 2][side];
    const angle = inward + (dice(this.seed, salt + 2) - .5) * Math.PI * .65;
    const speed2 = fromVx * fromVx + fromVy * fromVy + 2 * (this.potential(fromX, fromY) - this.potential(x, y));
    const speed = Math.max(ANOMALY.WHITE_EXIT_MIN_SPEED, Math.sqrt(Math.max(0, speed2)));
    this.x = x; this.y = y;
    this.vx = Math.cos(angle) * speed; this.vy = Math.sin(angle) * speed;
    this.whiteExit = { x, y, out: inward + Math.PI, at: this.time, hole: index };
    this.returns++;
    this.arm();
  }

  /**
   * Pinball: the shot comes off the planet's surface like a ball off a bumper. The velocity is mirrored about the
   * surface normal (only when it is heading in, so a shot never sticks), and the shot set just outside the rock.
   * Returns whether the shot has rattled on this planet too often in a short time and must go off.
   */
  private bounceOff(index: number, p: Planet): boolean {
    const dx = this.x - p.x;
    const dy = this.y - p.y;
    const d = Math.hypot(dx, dy);
    const nx = d > 0 ? dx / d : 1;
    const ny = d > 0 ? dy / d : 0;
    const dot = this.vx * nx + this.vy * ny;
    if (dot < 0) {
      this.vx -= 2 * dot * nx;
      this.vy -= 2 * dot * ny;
    }
    this.x = p.x + nx * (p.radius + 0.5);
    this.y = p.y + ny * (p.radius + 0.5);
    if (p.sun && !this.plasma) {
      this.kickFromStorm({ ...p, seed: p.seed / 0x1_0000_0000 }, Math.round(this.time / DT));
      const inward = this.vx * nx + this.vy * ny;
      if (inward < 0) { this.vx -= 2 * inward * nx; this.vy -= 2 * inward * ny; }
      this.stormUntil = this.time + .7;
    }
    this.bumps.push({ planet: index, x: this.x, y: this.y });
    this.arm();
    const recent = (this.bumpTimes.get(index) ?? []).filter((at) => this.time - at <= ANOMALY.BUMP_WINDOW);
    recent.push(this.time);
    this.bumpTimes.set(index, recent);
    return recent.length > ANOMALY.BUMP_LIMIT;
  }

  /**
   * Zeitzünder: the fuse has burnt down and the shot goes off where it is. Every ship in reach is out (the volley
   * kills them, as it does for an armor-piercing shot, so a planner's sample never touches the world); a shield
   * soaks the blast up instead and is spent. Timing the blast is itself a trick shot, which arms the shot.
   */
  private detonate(): ShotEnd {
    this.arm();
    const reach2 = ANOMALY.BLAST_RADIUS * ANOMALY.BLAST_RADIUS;
    const { ships } = this.world;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s.alive || this.spare.includes(i) || this.pierced.has(i)) continue;
      if ((s.x - this.x) ** 2 + (s.y - this.y) ** 2 >= reach2) continue;
      if (s.shield) this.reflects.push({ ship: i, x: s.x, y: s.y });
      else {
        this.pierced.add(i);
        this.hits.push({ ship: i, x: s.x, y: s.y });
      }
    }
    return this.close({ kind: 'blast' });
  }

  /**
   * Where a missile from `d` should catch this shot, from a look ahead along the shot's path (no defense
   * interferes in it): the earliest point the missile can still reach in time where the odds are best, and
   * whether it has to leave now to be there. A shot that cannot be caught anywhere is fired at at once.
   * The same state always gives the same answer, so a replay or a restored snapshot launches on the same step.
   */
  private foresee(d: Defense): { launch: boolean; x: number; y: number } {
    const probe = this.fork(0);
    probe.fired.length = 0;
    probe.fired.push(...this.world.defenses.map(() => true));
    probe.missiles.length = 0;
    const speed = this.missileSpeed();
    let best = { chance: 0, x: this.x, y: this.y, slack: 0 };
    for (let k = 1; k * DT <= DEFENSE.MISSILE_LIFE; k++) {
      const over = probe.step();
      const dist = Math.hypot(probe.x - d.x, probe.y - d.y);
      if (dist > d.radius * 1.5) break;
      // The missile has caught the shot once it is within HIT_RADIUS, a little short of the shot's own spot.
      const slack = k * DT - Math.max(0, dist - DEFENSE.HIT_RADIUS) / speed;
      // Planned with a margin, so the aim is well inside a zone; a point only the true odds favour still counts when nothing better is in reach.
      const meet = Math.max(0, dist - DEFENSE.HIT_RADIUS);
      const chance = defenseChance(d, meet * DEFENSE.PLAN_MARGIN) || defenseChance(d, meet) * 0.5;
      if (slack >= 0 && chance > best.chance) {
        best = { chance, x: probe.x, y: probe.y, slack };
        if (chance >= 1) break;
      }
      if (over) break;
    }
    return { launch: best.chance === 0 || best.slack < DT, x: best.x, y: best.y };
  }

  /**
   * An armor-piercing shot that touches a cannon's icon (a circle round its turret head) wrecks it. Its own side's
   * cannon is no exception: the owner can take its cannon down.
   */
  private strikeCannons(): void {
    const { defenses } = this.world;
    // The whole stretch flown this step counts, so a fast shot cannot skip over the icon between two steps (a jump through a wormhole or a teleport is no stretch).
    const jumped = this.strikeX === null || Math.hypot(this.x - this.strikeX, this.y - this.strikeY!) > 60;
    const fromX = jumped ? this.x : this.strikeX!;
    const fromY = jumped ? this.y : this.strikeY!;
    for (let i = 0; i < defenses.length; i++) {
      const d = defenses[i];
      if (d.wrecked || this.struck.has(i)) continue;
      const head = cannonHead(this.world, d);
      if (segmentDistance(head.x, head.y, fromX, fromY, this.x, this.y) >= DEFENSE.CANNON_REACH) continue;
      this.struck.add(i);
      this.wrecks.push({ defense: i, x: d.x, y: d.y });
    }
    this.strikeX = this.x;
    this.strikeY = this.y;
  }

  /** How fast a missile fired at this shot now would fly: a multiple of the shot's own speed. */
  private missileSpeed(): number {
    return Math.max(DEFENSE.MISSILE_MIN_SPEED, Math.hypot(this.vx, this.vy) * DEFENSE.MISSILE_SPEED_RATIO);
  }

  /** A missile has lost this shot: it is reported, and sent on as a shot of its own along the way it was flying. */
  private lose(missile: Missile, index: number): void {
    this.misses.push({ defense: missile.defense, x: missile.x, y: missile.y });
    this.strays.push({
      defense: missile.defense,
      x: missile.x,
      y: missile.y,
      vx: Math.cos(missile.heading) * missile.speed,
      vy: Math.sin(missile.heading) * missile.speed,
      trail: missile.trail,
    });
    this.missiles.splice(index, 1);
  }

  /** Wormholes: a shot that reaches a mouth comes out of the other one with its velocity unchanged. Gravity never touches it. */
  private warp(): void {
    const { wormholes } = this.world;
    if (this.portal >= 0) {
      const w = wormholes[this.portal >> 1];
      if (!w) this.portal = -1;
      else {
        const [mx, my] = this.portal & 1 ? [w.bx, w.by] : [w.ax, w.ay];
        if (Math.hypot(this.x - mx, this.y - my) > w.radius) this.portal = -1;
      }
    }
    for (let i = 0; i < wormholes.length; i++) {
      const w = wormholes[i];
      for (let end = 0; end < 2; end++) {
        const id = i * 2 + end;
        if (id === this.portal) continue;
        const [mx, my] = end ? [w.bx, w.by] : [w.ax, w.ay];
        if (Math.hypot(this.x - mx, this.y - my) >= w.radius) continue;
        const [tx, ty] = end ? [w.ax, w.ay] : [w.bx, w.by];
        this.warps.push({ fromX: mx, fromY: my, toX: tx, toY: ty });
        this.x = tx;
        this.y = ty;
        this.portal = id ^ 1;
        this.arm();
        return;
      }
    }
  }

  get inField(): boolean {
    return this.x >= 0 && this.x <= this.world.width && this.y >= 0 && this.y <= this.world.height;
  }

  /**
   * Bounce the shot off a shielded ship: mirror the velocity about the hull's normal and set the shot just
   * outside the hull, so it leaves along the reflection instead of hitting the same shield again next step.
   * The ship is not touched here — the volley reads `reflects` and spends the shield, so a CPU search that
   * only samples the world does not consume anything.
   */
  private reflect(ship: number, cx: number, cy: number): void {
    const dx = this.x - cx;
    const dy = this.y - cy;
    const d = Math.hypot(dx, dy);
    const nx = d > 0 ? dx / d : 1;
    const ny = d > 0 ? dy / d : 0;
    const dot = this.vx * nx + this.vy * ny;
    this.vx -= 2 * dot * nx;
    this.vy -= 2 * dot * ny;
    const out = SHIP_RADIUS + 0.5;
    this.x = cx + nx * out;
    this.y = cy + ny * out;
    this.reflects.push({ ship, x: this.x, y: this.y });
    this.arm();
  }

  /**
   * Whether a mechanic lets the shot through the ship, planet or black hole it has come into. It is asked where the flight would
   * end, so the loops of the step stay as they were: a shot let through flies on, and the step goes on next time round. A bounce
   * (a shield, pinball, a white hole) is not an end and is not asked.
   */
  private passes(end: ShotEnd): boolean {
    const hits = this.mechanics!.hits!;
    const contact = end.kind === 'ship' ? { kind: 'ship', index: end.ship } : end.kind === 'planet' ? { kind: 'planet', index: end.planet } : end.kind === 'hole' ? { kind: 'hole', index: end.hole } : null;
    if (contact === null) return false;
    for (let i = 0; i < hits.length; i++) if (hits[i].hit(this, contact as Contact)) return true;
    return false;
  }

  /** Whether a mechanic lets the shot through a thing that stopped it (an object's `touch` asks). False when none acts at that stage. */
  letsThrough(contact: Contact): boolean {
    const hits = this.mechanics?.hits;
    if (!hits) return false;
    for (let i = 0; i < hits.length; i++) if (hits[i].hit(this, contact)) return true;
    return false;
  }

  private finish(end: ShotEnd): ShotEnd | null {
    return this.mechanics?.hits && this.passes(end) ? null : this.close(end);
  }

  private close(end: ShotEnd): ShotEnd {
    this.end = end;
    const ends = this.mechanics?.ends;
    if (ends) for (let i = 0; i < ends.length; i++) ends[i].end(this, end);
    if (this.encounters && end.kind === 'ship') {
      // Encounters still open at impact count too — e.g. a target parked right next to a planet.
      this.encounters!.forEach((e, i) => e.inside && this.closeEncounter(i));
      if (this.time >= AIRTIME) this.recordStyle('airtime');
    }
    return end;
  }

  private trackStyle(hx: number, hy: number, bounced: boolean): void {
    const encs = this.encounters!;
    if (bounced) this.recordStyle('bank');
    // How far gravity turned the velocity this step (a bounce is not a turn).
    const turn = bounced ? 0 : Math.atan2(hx * this.vy - hy * this.vx, hx * this.vx + hy * this.vy);
    const { holes } = this.world;
    const planets = this.broken ?? this.world.planets;

    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      if (p.radius <= 0) continue;
      const d = Math.hypot(p.x - this.x, p.y - this.y);
      const e = encs[i];
      if (d < p.radius * 2.5 + 25) {
        if (!e.inside) Object.assign(e, { inside: true, turn: 0, minGap: Infinity, photons: 0 });
        e.turn += turn;
        e.minGap = Math.min(e.minGap, d - p.radius);
      } else if (e.inside) {
        this.closeEncounter(i);
      }
    }

    for (let i = 0; i < holes.length; i++) {
      const hole = holes[i];
      const e = encs[planets.length + i];
      const d = Math.hypot(hole.x - this.x, hole.y - this.y);
      if (d < hole.radius * 6 + 40) {
        if (!e.inside) Object.assign(e, { inside: true, turn: 0, minGap: Infinity, photons: 0 });
        e.turn += turn;
        // Every full loop around the hole is a photon ring.
        if (Math.abs(e.turn) >= 2 * Math.PI * (e.photons + 1)) {
          e.photons++;
          this.recordStyle('photon');
        }
      } else if (e.inside) {
        this.closeEncounter(planets.length + i);
      }
    }
  }

  private closeEncounter(i: number): void {
    const e = this.encounters![i];
    e.inside = false;
    const isHole = i >= this.world.planets.length;
    if (Math.abs(e.turn) >= SWING_TURN && e.photons === 0) this.recordStyle('swingby');
    if (!isHole && e.minGap < GRAZE_GAP) this.recordStyle('graze');
  }

  private recordStyle(kind: StyleKind): void {
    if (kind === 'swingby') this.swingbys++;
    if (kind === 'swingby' || kind === 'photon') this.arm();
    this.style?.push({ kind, x: this.x, y: this.y });
  }
}

/** A circular point of interest a shot can pass through — the planner uses it to value power-up pickups. */
export interface ShotGate {
  x: number;
  y: number;
  r: number;
}

export interface ShotOutcome {
  end: ShotEnd;
  /** Closest approach to any living enemy ship's centre. */
  closest: number;
  /** Closest the shot came to its own ship (once it had left the muzzle) or to a teammate. */
  selfClosest: number;
  /** Indices of the `gates` circles this shot passed through, in the order it met them. */
  gates: number[];
  /** Ships an armor-piercing shot went through (they would be killed), in the order it met them. */
  pierced: number[];
  /** The cannons (indices into `world.defenses`) an armor-piercing shot would knock out. */
  wrecked: number[];
  /** How close an armor-piercing shot came to the icon of a standing enemy cannon (Infinity for any other shot, or when none stands): the planner's way to home in on one. */
  cannonClosest: number;
}

/**
 * Fly a shot to completion without rendering (used by the CPU and tests).
 * `friends` are teammates: not targets, and passing close to them counts as risky.
 * `gates` are circles of interest (power-up pickups): the outcome lists the ones the shot passed through.
 */
export function simulateShot(
  world: World,
  shooter: number,
  angle: number,
  power: number,
  rules: ShotRules,
  friends: readonly number[] = [],
  gates: readonly ShotGate[] = [],
  pierce = false,
  plasma = false,
  rider: string | null = null,
): ShotOutcome {
  const shot = new Shot(world, shooter, angle, power, rules, false, [], pierce, plasma, rider);
  const targets = world.ships.filter((s, i) => i !== shooter && s.alive && !friends.includes(i));
  const own = world.ships[shooter];
  const mates = friends.map((i) => world.ships[i]).filter((s) => s.alive);
  let closest2 = Infinity;
  let self2 = Infinity;
  let end: ShotEnd | null = null;
  const passed: number[] = [];
  const taken = new Set<number>();
  const cannons = pierce ? world.defenses.filter((d) => !d.wrecked && !d.protects.includes(shooter)).map((d) => cannonHead(world, d)) : [];
  let cannon2 = Infinity;
  // Trick Shots Only: an unarmed pass is no near miss. It only counts as a long way off, so the search looks for the shots that get armed.
  let unarmed2 = Infinity;
  while (!end) {
    end = shot.step();
    for (const c of cannons) cannon2 = Math.min(cannon2, (c.x - shot.x) ** 2 + (c.y - shot.y) ** 2);
    for (const t of targets) {
      const dx = t.x - shot.x;
      const dy = t.y - shot.y;
      const d2 = dx * dx + dy * dy;
      if (!shot.armed) unarmed2 = Math.min(unarmed2, d2);
      else if (d2 < closest2) closest2 = d2;
    }
    for (const m of shot.time > 0.25 ? [own, ...mates] : mates) {
      const dx = m.x - shot.x;
      const dy = m.y - shot.y;
      self2 = Math.min(self2, dx * dx + dy * dy);
    }
    gates.forEach((gate, i) => {
      if (taken.has(i)) return;
      const dx = gate.x - shot.x;
      const dy = gate.y - shot.y;
      if (dx * dx + dy * dy < gate.r * gate.r) {
        taken.add(i);
        passed.push(i);
      }
    });
  }
  const closest = Math.min(Math.sqrt(closest2), Math.sqrt(unarmed2) + UNARMED_MISS);
  return { end, closest, selfClosest: Math.sqrt(self2), gates: passed, pierced: shot.hits.map((hit) => hit.ship), wrecked: shot.wrecks.map((w) => w.defense), cannonClosest: Math.sqrt(cannon2) };
}

/** Trick Shots Only: how much further off than it is an unarmed shot's closest pass counts for a planner. */
const UNARMED_MISS = 150;

export interface StyledShotOutcome extends ShotOutcome {
  swingbys: number;
  flightTime: number;
  pathLength: number;
}

/** Full production flight/style evaluation, sliced so long orbits do not block a frame. */
export function* simulateStyledShot(
  world: World,
  shooter: number,
  angle: number,
  power: number,
  rules: ShotRules,
  friends: readonly number[] = [],
  pierce = false,
  plasma = false,
  rider: string | null = null,
): Generator<void, StyledShotOutcome> {
  const shot = new Shot(world, shooter, angle, power, rules, 'metrics', [], pierce, plasma, rider);
  const targets = world.ships.filter((s, i) => i !== shooter && s.alive && !friends.includes(i));
  const own = world.ships[shooter];
  const mates = friends.map((i) => world.ships[i]).filter((s) => s.alive);
  let closest2 = Infinity;
  let self2 = Infinity;
  let pathLength = 0;
  let steps = 0;
  let end: ShotEnd | null = null;
  while (!end) {
    const x = shot.x;
    const y = shot.y;
    end = shot.step();
    pathLength += Math.hypot(shot.x - x, shot.y - y);
    for (const t of targets) {
      const dx = t.x - shot.x;
      const dy = t.y - shot.y;
      closest2 = Math.min(closest2, dx * dx + dy * dy);
    }
    // Identical muzzle grace and teammate proximity rules to simulateShot.
    if (shot.time > 0.25) {
      const dx = own.x - shot.x;
      const dy = own.y - shot.y;
      self2 = Math.min(self2, dx * dx + dy * dy);
    }
    for (const mate of mates) {
      const dx = mate.x - shot.x;
      const dy = mate.y - shot.y;
      self2 = Math.min(self2, dx * dx + dy * dy);
    }
    if (!end && ++steps % 240 === 0) yield;
  }
  return {
    end, closest: Math.sqrt(closest2), selfClosest: Math.sqrt(self2), gates: [], pierced: shot.hits.map((hit) => hit.ship), wrecked: shot.wrecks.map((w) => w.defense), cannonClosest: Infinity,
    swingbys: shot.swingbys, flightTime: shot.time, pathLength,
  };
}
