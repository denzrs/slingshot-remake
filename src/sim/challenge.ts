import { AIM, CHALLENGE, FIELD, NEBULA, SCORING, type Anomaly } from './config';
import { Shot, type Planet, type Ship, type ShotEnd, type ShotRules, type World } from './physics';
import { anomalyRules } from './anomalies';
import { POWER_UP } from './powerups';
import { createRng, hashSeed, pick, range, shuffle, type Rng } from './rng';
import { generateWorld, layoutWorld, type PlacedPlanet } from './world';
import { generateObjects, objectAt, objectLabel, objectProblems, type ObjectGenerator, type WorldObject } from './objects';

/**
 * The daily challenge: five sectors, each a fresh battlefield with stationary targets, the same for
 * everyone on a given calendar day. Everything here is a pure function of the date, so two players
 * on two continents fly exactly the same run — which is what makes comparing scores meaningful.
 *
 * Targets are placed by flying a random probe shot from the player's ship and parking the target on
 * its path. Every target therefore has at least one known solution, however nasty the layout.
 */

// ————————————————————————————— Calendar —————————————————————————————

/** Local calendar day as YYYY-MM-DD. The challenge follows the player's own midnight, like Wordle. */
export function dateKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function isDateKey(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** The day `days` after (or before) `key`. */
export function shiftDate(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

function dayIndex(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function challengeNumber(key: string): number {
  return dayIndex(key) - dayIndex(CHALLENGE.EPOCH) + 1;
}

/** 0 = Monday … 6 = Sunday. */
export function weekday(key: string): number {
  return (((dayIndex(key) + 3) % 7) + 7) % 7;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

// ————————————————————————————— Themes —————————————————————————————

export type ThemeId = 'classic' | 'billiard' | 'blind' | 'singularity' | 'heavy' | 'precision' | 'sniper' | 'bastion' | 'nebula' | 'hammerhead'
  | 'nebulaBilliard' | 'flakRain' | 'blackBilliards' | 'plasmaStorm' | 'gravityLadder' | 'shortFuse' | 'noReserve'
  | 'loopRoad' | 'loopHole' | 'loopFlak' | 'loopLap'
  | 'pinballRun' | 'whiteHoleRun' | 'unstableRun';

/** The seven themes of the first weeks: days before `VARIANTS_FROM` keep their old rotation, so no past or running day changes. */
const CLASSIC_THEMES: readonly ThemeId[] = ['classic', 'billiard', 'blind', 'singularity', 'heavy', 'precision', 'sniper'];

const VARIANT_THEMES: readonly ThemeId[] = [...CLASSIC_THEMES, 'bastion', 'nebula', 'hammerhead'];

/** The seventeen themes of the rotation from #24 to the day before `LOOP_THEMES_FROM`. */
export const THEMES: readonly ThemeId[] = [...VARIANT_THEMES, 'nebulaBilliard', 'flakRain', 'blackBilliards', 'plasmaStorm', 'gravityLadder', 'shortFuse', 'noReserve'];

/** The themes that play on a loop (the field's edges carry a shot to the opposite side). */
export const LOOP_THEMES: readonly ThemeId[] = ['loopRoad', 'loopHole', 'loopFlak', 'loopLap'];

/** Anomaly themes get their own weekend rotation. */
export const ANOMALY_THEMES: readonly ThemeId[] = ['pinballRun', 'whiteHoleRun', 'unstableRun'];
/** Challenge #38 (2026-11-08): leave every already-published day through November 7 unchanged. */
export const ANOMALY_THEMES_FROM = 38;
/** Regular themes fill the weekdays once the loop themes join. */
export const REGULAR_THEMES: readonly ThemeId[] = [...THEMES, ...LOOP_THEMES];
/** All themes, across the independent weekday and weekend rotations. */
export const ALL_THEMES: readonly ThemeId[] = [...REGULAR_THEMES, ...ANOMALY_THEMES];

/** Challenge #41 (2026-11-11), the first day with the loop themes: the days before keep their rotation, so no past or running day changes. */
export const LOOP_THEMES_FROM = 41;

/** Challenge #21 (2026-10-22), the first day with the flak, nebula and ammo variations. */
const VARIANTS_FROM = 21;
/** Keep already-published challenges on their original rotation; the expanded pool starts with #24. */
const EXPANDED_THEMES_FROM = 24;

/** What the pilot's shots are made of in a sector: plasma (hard to bend, ignores clouds). */
export type Ammo = 'plasma';

/** Per-sector rule twists a theme can switch on. `from` = first sector index (0-based) it may appear in. */
interface Rate {
  from: number;
  p: number;
}

interface ThemeRule {
  bounce?: Rate;
  invisible?: Rate;
  fixedPower?: Rate;
  hole?: Rate;
  heavy?: Rate;
  /** A flak cannon (a planetary defense on the targets' side) guards a planet. */
  flak?: Rate;
  /** A nebula cloud lies over the field. */
  nebula?: Rate;
  /** Every shot of the pilot is of this kind. */
  ammo?: { kind: Ammo; from: number };
  /** One more target than usual from sector 2 on, with one spare shot less (but always at least one). */
  sniper?: boolean;
  /** Add a cloud to a guaranteed edge-bounce challenge. */
  noReserve?: boolean;
  gravityLadder?: boolean;
  flightTime?: number;
  /** The field's edges close into a loop: a shot that leaves on one side comes out on the other. */
  loop?: Rate;
  anomalies?: { from: number; active: readonly Anomaly[] };
}

const THEME_RULES: Record<ThemeId, ThemeRule> = {
  classic: { bounce: { from: 2, p: 0.25 }, fixedPower: { from: 1, p: 0.2 }, heavy: { from: 2, p: 0.25 }, hole: { from: 3, p: 0.2 } },
  billiard: { bounce: { from: 1, p: 1 } },
  blind: { invisible: { from: 2, p: 1 } },
  singularity: { hole: { from: 2, p: 1 } },
  heavy: { heavy: { from: 1, p: 1 } },
  precision: { fixedPower: { from: 1, p: 1 } },
  sniper: { sniper: true, bounce: { from: 3, p: 0.3 } },
  bastion: { flak: { from: 1, p: 1 } },
  nebula: { nebula: { from: 1, p: 1 } },
  hammerhead: { ammo: { kind: 'plasma', from: 1 } },
  nebulaBilliard: { bounce: { from: 0, p: 1 }, nebula: { from: 1, p: 1 } },
  flakRain: { flak: { from: 1, p: 1 }, nebula: { from: 3, p: 0.5 } },
  blackBilliards: { bounce: { from: 1, p: 1 }, hole: { from: 1, p: 1 } },
  plasmaStorm: { ammo: { kind: 'plasma', from: 1 }, flak: { from: 1, p: 1 }, nebula: { from: 1, p: 1 } },
  gravityLadder: { gravityLadder: true },
  shortFuse: { flightTime: 9 },
  noReserve: { noReserve: true },
  loopRoad: { loop: { from: 0, p: 1 } },
  loopHole: { loop: { from: 0, p: 1 }, hole: { from: 1, p: 1 } },
  loopFlak: { loop: { from: 0, p: 1 }, flak: { from: 1, p: 1 } },
  loopLap: { loop: { from: 0, p: 1 }, fixedPower: { from: 1, p: 1 } },
  pinballRun: { anomalies: { from: 1, active: ['pinball'] }, bounce: { from: 2, p: 1 } },
  whiteHoleRun: { anomalies: { from: 1, active: ['whiteHole'] }, hole: { from: 1, p: 1 } },
  unstableRun: { anomalies: { from: 0, active: ['unstable'] }, bounce: { from: 1, p: 1 } },
};

/** Classic dailies from the variations on may spice a sector with a flak cannon or a cloud, never with fixed ammo. */
const CLASSIC_VARIANTS: Pick<ThemeRule, 'flak' | 'nebula'> = { nebula: { from: 1, p: 0.2 }, flak: { from: 3, p: 0.25 } };

/**
 * One theme per day, balanced cycles within each rotation — an even
 * spread instead of the clumps pure randomness gives — and never the same theme twice in a row.
 */
export function themeFor(number: number): ThemeId {
  // The epoch is a Friday. Anomalies belong only to Saturday and Sunday, starting November 8.
  const day = ((number + 3) % 7 + 7) % 7;
  if (number >= ANOMALY_THEMES_FROM && day >= 5) {
    const elapsed = number - ANOMALY_THEMES_FROM; // The first eligible day is a Sunday.
    const weekend = Math.floor(elapsed / 7) * 2 + +(elapsed % 7 === 6);
    return ANOMALY_THEMES[weekend % ANOMALY_THEMES.length];
  }
  if (number >= LOOP_THEMES_FROM) return loopEraTheme(number - LOOP_THEMES_FROM);
  // The days up to the variations keep the old seven-day cycles, so nobody's past (or today's) challenge changes.
  if (number < VARIANTS_FROM) return cycleTheme(number - 1, CLASSIC_THEMES, 'slingshot-themes');
  if (number < EXPANDED_THEMES_FROM) return cycleTheme(number - VARIANTS_FROM, VARIANT_THEMES, 'slingshot-themes-v2');
  const idx = number - EXPANDED_THEMES_FROM;
  if (idx < THEMES.length) {
    const firstOrder = cycleOrder(0, THEMES, 'slingshot-themes-v3');
    if (firstOrder[0] === themeFor(EXPANDED_THEMES_FROM - 1)) [firstOrder[0], firstOrder[1]] = [firstOrder[1], firstOrder[0]];
    return firstOrder[idx];
  }
  return cycleTheme(idx, THEMES, 'slingshot-themes-v3');
}

/** Weekday rotation: every regular theme once per cycle, with weekends reserved for anomalies. */
function loopEraTheme(idx: number): ThemeId {
  // The first day of this era is a Wednesday: skip the Saturday/Sunday slots when counting weekdays.
  idx = Math.floor(idx / 7) * 5 + Math.min(idx % 7, 3) + Math.max(0, idx % 7 - 5);
  const n = REGULAR_THEMES.length;
  const cycle = Math.floor(idx / n);
  const order = cycleOrder(cycle, REGULAR_THEMES, 'slingshot-themes-v4');
  // Don't open a cycle with the theme that closed the last one, or the first with the one of the day before.
  const before = cycle === 0 ? themeFor(LOOP_THEMES_FROM - 1) : cycleOrder(cycle - 1, REGULAR_THEMES, 'slingshot-themes-v4')[n - 1];
  if (order[0] === before) [order[0], order[1]] = [order[1], order[0]];
  return order[idx % n];
}

function cycleTheme(idx: number, themes: readonly ThemeId[], salt: string): ThemeId {
  const n = themes.length;
  const cycle = Math.floor(idx / n);
  const pos = ((idx % n) + n) % n;
  const order = cycleOrder(cycle, themes, salt);
  // Don't open a cycle with the theme that closed the last one (only ever touches the first two slots).
  if (order[0] === cycleOrder(cycle - 1, themes, salt)[n - 1]) [order[0], order[1]] = [order[1], order[0]];
  return order[pos];
}

function cycleOrder(cycle: number, themes: readonly ThemeId[], salt: string): ThemeId[] {
  return shuffle(createRng(hashSeed(salt, cycle)), themes);
}

// ————————————————————————————— Sector specs —————————————————————————————

type Difficulty = 1 | 2 | 3 | 4 | 5;
export type Modifier = 'bounce' | 'loop' | 'invisible' | 'fixedPower' | 'hole' | 'heavy' | 'flak' | 'nebula' | 'plasma' | 'gravityLadder' | 'shortFuse' | 'noReserve' | Anomaly;

export interface SectorSpec {
  index: number;
  seed: number;
  difficulty: Difficulty;
  targets: number;
  /** Planet count is drawn from this range. */
  planets: [min: number, max: number];
  /** Shots the player gets for the whole sector. */
  shots: number;
  bounce: boolean;
  /** The edges close into a loop. Left out on the sectors of the days before the loop themes, so their data stays as it was. */
  loop?: boolean;
  invisible: boolean;
  fixedPower: boolean;
  /** A black hole sits in the middle (it does not grow, unlike Event Horizon). */
  hole: boolean;
  /** Planet mass multiplier. */
  gravity: number;
  /** A flak cannon on one planet shoots at the pilot's shots, never at the targets' (it is not a target itself). */
  flak: boolean;
  /** Clouds on the field: they slow a shot and bend it harder. */
  nebulae: number;
  /** The pilot has only this kind of shot. */
  ammo: Ammo | null;
  /** Optional challenge-specific flight clock; omitted on historical challenges to preserve their data. */
  flightTime?: number;
  /** Distinguishes the rising-gravity theme from the standard heavy-gravity modifier. */
  gravityLadder?: boolean;
  /** Marks the exact-target shot budget theme. */
  noReserve?: boolean;
  /** Omitted on historical and ordinary sectors. */
  anomalies?: Anomaly[];
}

/**
 * One shot of a run, all it takes to fly it again: the sector comes from the date, and the rest is what had
 * happened in it by then and how the shot was aimed. It goes to the leaderboard as the run's best.
 */
export interface DailyShot {
  /** What it paid. */
  points: number;
  /** The sector it was fired in, from 0. */
  sector: number;
  /** The targets already down (their ships' numbers). */
  down: number[];
  /** Shots spent on the target so far, this one included: what the shot's factor is read from. */
  attempt: number;
  /** Shots the sector still had after this one. */
  left: number;
  angle: number;
  power: number;
  /** Its path, thinned out: flat [x0, y0, x1, y1, …]. */
  trail: number[];
  /** Hits per original planet, in layout order; a destroyed planet has its full durability. Instabil sectors only. */
  terrain?: number[];
}

export interface Challenge {
  dateKey: string;
  number: number;
  theme: ThemeId;
  sectors: SectorSpec[];
}

/** Difficulty curve over the five sectors, shifted by the day of the week: gentle Monday, spicy weekend. */
const CURVE: Difficulty[] = [1, 2, 3, 3, 4];
const WEEKDAY_TILT = [-1, -1, 0, 0, 0, 1, 1];

const PLANETS: Record<Difficulty, [number, number]> = { 1: [2, 3], 2: [3, 4], 3: [3, 5], 4: [4, 6], 5: [5, 7] };
/** Shots on top of one per target. */
const SLACK: Record<Difficulty, number> = { 1: 3, 2: 3, 3: 2, 4: 2, 5: 1 };
const HEAVY = 1.7;

export function dailyChallenge(key: string): Challenge {
  const number = challengeNumber(key);
  const theme = themeFor(number);
  const tilt = WEEKDAY_TILT[weekday(key)];
  const rng = createRng(hashSeed('slingshot-daily', key));
  const sectors = Array.from({ length: CHALLENGE.SECTORS }, (_, i) => {
    const difficulty = Math.min(5, Math.max(1, CURVE[i] + tilt)) as Difficulty;
    return sectorSpec(ruleOf(theme, number), i, difficulty, rng, hashSeed('slingshot-sector', key, i));
  });
  return { dateKey: key, number, theme, sectors };
}

function ruleOf(theme: ThemeId, number: number): ThemeRule {
  return theme === 'classic' && number >= VARIANTS_FROM ? { ...THEME_RULES.classic, ...CLASSIC_VARIANTS } : THEME_RULES[theme];
}

function sectorSpec(rule: ThemeRule, index: number, difficulty: Difficulty, rng: Rng, seed: number): SectorSpec {
  // Always draw the same number of values, so one sector's choices never shift another's.
  const roll = { bounce: rng(), invisible: rng(), fixedPower: rng(), hole: rng(), heavy: rng(), extra: rng() };
  const on = (rate: Rate | undefined, r: number) => !!rate && index >= rate.from && r < rate.p;

  const invisible = on(rule.invisible, roll.invisible);
  // A hidden hole would hide planets and hole alike — that is cruel, not clever.
  const hole = !invisible && on(rule.hole, roll.hole);
  const fixedPower = on(rule.fixedPower, roll.fixedPower);
  const heavy = on(rule.heavy, roll.heavy);
  // The variations roll on a stream of their own, so adding them never shifts the dice of the older rules.
  const variant = createRng(hashSeed(seed, 'variants'));
  const rollFlak = variant();
  const rollNebula = variant();
  // The loop draws after the others on the same stream, so it never shifts their dice.
  const rollLoop = variant();
  const loop = on(rule.loop, rollLoop);
  // The edges are one rule: a loop takes the place of a wall.
  const bounce = !loop && on(rule.bounce, roll.bounce);
  // A cannon on a hidden planet would be a cannon out of nowhere — cruel, not clever.
  const flak = !invisible && on(rule.flak, rollFlak);
  const nebulae = on(rule.nebula, rollNebula) ? 1 + +(difficulty >= 4) : 0;
  const ammo = rule.ammo && index >= rule.ammo.from ? rule.ammo.kind : null;

  let targets = { 1: 1, 2: 1 + +(roll.extra < 0.4), 3: 1 + +(roll.extra < 0.6), 4: 2, 5: 2 + +(roll.extra < 0.5) }[difficulty];
  let slack = rule.noReserve ? 0 : SLACK[difficulty];
  if (rule.sniper && index >= 1) {
    targets = Math.min(3, targets + 1);
    // Tight, but never without a spare shot: one mistake is allowed.
    slack = Math.max(1, slack - 1);
  }

  let planets = PLANETS[difficulty];
  if (invisible) planets = [2, Math.min(4, planets[1])];
  if (hole) planets = [Math.max(2, planets[0] - 1), Math.max(3, planets[1] - 2)];

  const gravity = rule.gravityLadder ? [1.2, 1.4, 1.6, 1.8, 2][index] : heavy ? HEAVY : 1;
  return {
    index, seed, difficulty, targets, planets, shots: targets + slack, bounce, invisible, fixedPower, hole, gravity,
    flak, nebulae, ammo,
    ...(loop ? { loop: true } : {}),
    ...(rule.anomalies && index >= rule.anomalies.from ? { anomalies: [...rule.anomalies.active] } : {}),
    ...(rule.flightTime ? { flightTime: rule.flightTime } : {}),
    ...(rule.gravityLadder ? { gravityLadder: true } : {}),
    ...(rule.noReserve ? { noReserve: true } : {}),
  };
}

export function modifiersOf(spec: SectorSpec): Modifier[] {
  const out: Modifier[] = [];
  if (spec.bounce) out.push('bounce');
  if (spec.loop) out.push('loop');
  if (spec.invisible) out.push('invisible');
  if (spec.fixedPower) out.push('fixedPower');
  if (spec.hole) out.push('hole');
  if (spec.gravity > 1 && !spec.gravityLadder) out.push('heavy');
  if (spec.flak) out.push('flak');
  if (spec.nebulae) out.push('nebula');
  if (spec.ammo === 'plasma') out.push('plasma');
  if (spec.gravityLadder) out.push('gravityLadder');
  if (spec.flightTime) out.push('shortFuse');
  if (spec.noReserve) out.push('noReserve');
  out.push(...(spec.anomalies ?? []));
  return out;
}

export function sectorRules(spec: SectorSpec): ShotRules {
  const timeLimit = spec.flightTime ?? CHALLENGE.FLIGHT_TIME;
  return { edges: spec.loop ? 'loop' : spec.bounce ? 'wall' : 'void', timeLimit, ...anomalyRules(spec.anomalies ?? [], timeLimit, spec.seed) };
}

/** What the pilot fires in a sector: the rules of the flight, and the kind of shot. */
interface Load {
  rules: ShotRules;
  plasma: boolean;
  /** The extension power-up the shot carries, if any. */
  rider?: string;
}

/** What the pilot's flights play by in a sector, with rules from outside laid over them (`extraAnomalies` add up, the rest is replaced). */
function loadOf(spec: SectorSpec, over?: Partial<ShotRules>): Load {
  const rules = sectorRules(spec);
  if (over) {
    const extraAnomalies = rules.extraAnomalies && over.extraAnomalies ? [...new Set([...rules.extraAnomalies, ...over.extraAnomalies])] : undefined;
    Object.assign(rules, over, extraAnomalies ? { extraAnomalies } : {});
  }
  return { rules, plasma: spec.ammo === 'plasma' };
}

// ————————————————————————————— Ranking —————————————————————————————

/** Score of a flawless-but-plain run: every target on the first try, no trick shots, gentle power factor of 1. */
export function baselineScore(challenge: Challenge): number {
  return challenge.sectors.reduce((sum, s) => sum + s.targets * SCORING.BASE + CHALLENGE.CLEAR_BONUS, 0);
}

/** 0 (cadet) … 5 (gravity master). */
export function rankOf(score: number, challenge: Challenge): number {
  const share = score / baselineScore(challenge);
  let rank = 0;
  CHALLENGE.RANKS.forEach((min, i) => {
    if (share >= min) rank = i;
  });
  return rank;
}

// ————————————————————————————— Building a sector —————————————————————————————

/** A known way to hit one target: proof that the sector can be solved. */
export interface Solution {
  /** Index into `world.ships`. */
  target: number;
  angle: number;
  power: number;
  /** Angle tolerance in degrees around the solution at the same power — how forgiving the shot is. */
  window: number;
  /** The straight line to the target is blocked by a planet. */
  blocked: boolean;
  /** The power-up (of an extension) the shot has to carry. Left out for a plain shot, and on every solution of a daily. */
  rider?: string;
  /** Targets that must be down first (this one stands behind them). Left out when it can be hit with all of them standing. */
  after?: number[];
}

export interface Sector {
  spec: SectorSpec;
  /** Ship 0 is the player, the rest are targets. Treat as read-only; clone before playing. */
  world: World;
  solutions: Solution[];
}

/** What a sector laid out by hand says: where everything stands, how many shots there are, and the rules it plays by. */
export interface SectorLayout {
  /** Where the sector stands in its run; 0 by default. */
  index?: number;
  /** The planets, black holes (they do not grow) and ship positions: the pilot first, then one per target. */
  planets: readonly PlacedPlanet[];
  holes?: readonly { x: number; y: number; radius: number; mass: number }[];
  /** What extensions put on the field (`sim/objects.ts`): mirrors, walls, bumpers. Plain data; they act in every flight, the proof's included. */
  objects?: readonly WorldObject[];
  pilot: { x: number; y: number };
  targets: readonly { x: number; y: number }[];
  /** Shots the sector allows. */
  shots: number;
  /** What the sector plays by, when it is not the plain field. */
  rules?: Partial<Pick<SectorSpec, 'bounce' | 'loop' | 'invisible' | 'fixedPower' | 'gravity' | 'ammo' | 'flightTime' | 'anomalies' | 'difficulty'>>;
}

/** What is wrong with a layout, in words; empty when it can be played. */
export function layoutProblems(layout: SectorLayout): string[] {
  const problems: string[] = [];
  const { width, height } = FIELD;
  const inField = (x: number, y: number, margin = 0) => x >= margin && y >= margin && x <= width - margin && y <= height - margin;
  if (!layout.targets.length) problems.push('There is no target.');
  if (!Number.isInteger(layout.shots) || layout.shots < 1) problems.push('The sector needs at least one shot.');
  const ships = [layout.pilot, ...layout.targets];
  ships.forEach((ship, i) => {
    const name = i === 0 ? 'The pilot' : `Target ${i}`;
    if (!inField(ship.x, ship.y)) problems.push(`${name} is outside the field.`);
    for (const planet of layout.planets) {
      if (Math.hypot(ship.x - planet.x, ship.y - planet.y) < planet.radius) problems.push(`${name} is inside a planet.`);
    }
    const inside = objectAt(layout.objects, ship.x, ship.y, AIM_CLEARANCE);
    if (inside) problems.push(`${name} is inside a ${objectLabel(inside)}.`);
    ships.slice(i + 1).forEach((other, j) => {
      if (Math.hypot(ship.x - other.x, ship.y - other.y) < 20) problems.push(`${name} and target ${i + j + 1} are on top of each other.`);
    });
  });
  for (const planet of layout.planets) {
    if (!(planet.radius > 0)) problems.push('A planet has no size.');
    if (!inField(planet.x, planet.y)) problems.push('A planet is outside the field.');
  }
  for (const object of layout.objects ?? []) problems.push(...objectProblems(object));
  return [...new Set(problems)];
}

/**
 * A sector with everything where somebody put it, in place of one grown from a seed. The targets are not proven
 * reachable (`solutions` is empty) unless `prove` is given: `true` or the options of `proveSector` fly shots to find a way
 * to each target and keep what they found in `solutions`. What `layoutProblems` can tell is only whether the layout makes
 * sense; `checkLayout` says in words which targets cannot be reached. Throws on a layout that makes no sense.
 */
export function layoutSector(layout: SectorLayout, prove?: boolean | ProveOptions): Sector {
  const problems = layoutProblems(layout);
  if (problems.length) throw new Error(`A sector cannot be laid out: ${problems.join(' ')}`);
  const index = layout.index ?? 0;
  const spec: SectorSpec = {
    index,
    seed: hashSeed('layout', index, layout.planets.length, layout.targets.length, layout.pilot.x, layout.pilot.y),
    difficulty: 3,
    targets: layout.targets.length,
    planets: [layout.planets.length, layout.planets.length],
    shots: layout.shots,
    bounce: false,
    invisible: false,
    fixedPower: false,
    hole: (layout.holes?.length ?? 0) > 0,
    gravity: 1,
    flak: false,
    nebulae: 0,
    ammo: null,
    ...layout.rules,
  };
  const world = layoutWorld({ planets: layout.planets, ships: [layout.pilot, ...layout.targets], holes: layout.holes, objects: layout.objects });
  for (const planet of world.planets) planet.mass *= spec.gravity;
  const sector: Sector = { spec, world, solutions: [] };
  if (prove) sector.solutions = proveSector(sector, prove === true ? {} : prove).solutions;
  return sector;
}

/** What a layout is worth: what is wrong with it, and the sector and proof when it can be played. The editor's call. */
export interface LayoutCheck {
  /** Everything wrong, in words: `layoutProblems`, and a target that no shot was found for. Empty when the sector can be played and solved. */
  problems: string[];
  /** Null when the layout makes no sense (`layoutProblems` is not empty). */
  sector: Sector | null;
  proof: SectorProof | null;
}

/** `layoutProblems` and `proveSector` in one: never throws, so an editor can show what is wrong while somebody is still placing things. */
export function checkLayout(layout: SectorLayout, options: ProveOptions = {}): LayoutCheck {
  const problems = layoutProblems(layout);
  if (problems.length) return { problems, sector: null, proof: null };
  const sector = layoutSector(layout);
  const proof = proveSector(sector, options);
  sector.solutions = proof.solutions;
  return { problems: proof.problems, sector, proof };
}

// ————————————————————————————— Proving a sector —————————————————————————————

export interface ProveOptions {
  /**
   * Rules laid over the sector's own: `{ extra: true }` lets the mechanics of extensions act, `extraAnomalies` names the
   * anomalies of extensions the match plays by. Without them the proof flies the plain rules.
   */
  rules?: Partial<ShotRules>;
  /**
   * Power-ups of extensions (`mine:ghost`) to try, in this order, for a target that no plain shot reaches. A target
   * is proven by the first rider that unlocks it, and the rider is named in the proof. The game's own power-ups are not tried.
   */
  riders?: readonly string[];
  /** Degrees between the angles of a sweep; 1 by default. */
  angleStep?: number;
  /** How many powers a sweep tries, evenly from 28 to 100; 5 by default. Ignored (one, the fixed power) in a sector with fixed power. */
  powers?: number;
  /** The most flights the search may fly in all; 6000 by default (some 1.5 s on a laptop). The window of each witness takes up to 18 more. */
  budget?: number;
}

export interface TargetProof {
  /** The ship's place in `world.ships` (1 is the first target). */
  target: number;
  reachable: boolean;
  /** The witness: a shot that hits. */
  shot?: { angle: number; power: number; rider?: string; after?: number[] };
  /** How forgiving the witness is, see `Solution.window`. */
  window?: number;
}

export interface SectorProof {
  /** One entry per target, in order. */
  targets: TargetProof[];
  /** The witnesses as the sector keeps them (`Sector.solutions`). */
  solutions: Solution[];
  /** The targets for which no shot was found. */
  unreachable: number[];
  /** False when the budget ran out before the search was through: an unreachable target may still have a shot. */
  complete: boolean;
  /** Flights flown by the search. */
  flights: number;
  /** What is wrong, in words ("Target 2 cannot be reached with these rules."); empty when every target has a shot. */
  problems: string[];
  /** What is worth knowing about a proof that went through: a target that needs a rider, or that stands behind another. */
  notes: string[];
}

/** Where a sweep stops to look closer, and how close it was. */
interface Near {
  d2: number;
  angle: number;
  power: number;
}

interface Witness {
  angle: number;
  power: number;
}

const PROVE_POWER = { MIN: 28, MAX: 100 };
const REFINE_FROM = 3;
const REFINE_ROUNDS = 10;

const wrapAngle = (a: number): number => round2(((a % 360) + 360) % 360);

/**
 * Looks for a shot to each of `wanted` (indices into `ships`): sweeps angle and power on a grid, then closes in on the
 * places where a shot passed closest. Every shot that hits a wanted target is kept, whoever it was aimed at. Fills `found`;
 * stops when everything wanted is found or the budget is spent. Deterministic: the same call flies the same shots.
 */
function searchShots(world: World, ships: Ship[], wanted: ReadonlySet<number>, load: Load, spec: SectorSpec, options: ProveOptions, budget: { left: number }, found: Map<number, Witness>): void {
  const step = Math.max(0.05, options.angleStep ?? 1);
  const count = Math.max(1, Math.round(360 / step));
  const powerCount = spec.fixedPower ? 1 : Math.max(1, Math.floor(options.powers ?? 5));
  const gap = powerCount > 1 ? (PROVE_POWER.MAX - PROVE_POWER.MIN) / (powerCount - 1) : 0;
  const powers = spec.fixedPower
    ? [AIM.FIXED_POWER]
    : Array.from({ length: powerCount }, (_, i) => round2(powerCount > 1 ? PROVE_POWER.MIN + i * gap : AIM.DEFAULT_POWER));
  const near = new Float64Array(ships.length);
  const open = () => [...wanted].filter((t) => !found.has(t));
  const fly = (angle: number, power: number): void => {
    budget.left--;
    near.fill(Infinity);
    const end = flyEnd(world, ships, angle, power, load, near);
    if (end.kind === 'ship' && wanted.has(end.ship) && !found.has(end.ship)) found.set(end.ship, { angle, power });
  };
  // The sweep. A target is not looked for any more once found, but any shot that hits one counts.
  const closest = new Map<number, Near[]>(open().map((t) => [t, []]));
  for (const power of powers) {
    const here = new Map<number, Near>();
    for (let i = 0; i < count; i++) {
      if (budget.left <= 0) return;
      const angle = wrapAngle(i * step);
      fly(angle, power);
      for (const t of open()) {
        const d2 = near[t];
        if (d2 < (here.get(t)?.d2 ?? Infinity)) here.set(t, { d2, angle, power });
      }
    }
    for (const [t, n] of here) closest.get(t)?.push(n);
    if (!open().length) return;
  }
  // Closing in: from the places where a shot came closest to a target, a pattern search over angle and power that halves its steps when nothing gets closer.
  for (const t of open()) {
    const starts = (closest.get(t) ?? []).sort((a, b) => a.d2 - b.d2).slice(0, REFINE_FROM);
    for (const start of starts) {
      if (found.has(t)) break;
      let { d2, angle, power } = start;
      let da = step / 2;
      let dp = gap / 2;
      for (let round = 0; round < REFINE_ROUNDS && da >= 0.005 && !found.has(t); round++) {
        let moved = false;
        const moves = dp > 0 ? [[da, 0], [-da, 0], [0, dp], [0, -dp], [da, dp], [-da, -dp], [da, -dp], [-da, dp]] : [[da, 0], [-da, 0]];
        for (const [sa, sp] of moves) {
          if (budget.left <= 0) return;
          const a = wrapAngle(angle + sa);
          const p = round2(Math.min(PROVE_POWER.MAX, Math.max(PROVE_POWER.MIN, power + sp)));
          fly(a, p);
          if (found.has(t)) break;
          if (near[t] < d2) {
            d2 = near[t];
            angle = a;
            power = p;
            moved = true;
          }
        }
        if (!moved) {
          da /= 2;
          dp /= 2;
        }
      }
    }
  }
}

/**
 * Proves, by flying real shots, which targets of a sector can be hit, with the rules the sector plays by and `options.rules`
 * laid over them (mechanics from extensions among them). Pure, deterministic and bounded: the same sector and options always
 * give the same proof, in at most `budget` flights. Shots already known (`sector.solutions`) are tried first, one flight each, so a
 * sector that was grown under the same rules costs next to nothing; the rest is searched on a grid of angles and powers, then
 * closed in on. A target found is reachable for certain (the witness is a real shot); one not found is only "no shot found"
 * (`complete` says whether the search was through). A target that no plain shot hits is tried with each of `options.riders`,
 * and one that stands behind another target is hit once the others are down (`after`).
 */
export function proveSector(sector: Sector, options: ProveOptions = {}): SectorProof {
  const { spec, world } = sector;
  const ships = world.ships.map((s) => ({ ...s, alive: true }));
  const targets = ships.map((_, i) => i).slice(1);
  const plain = loadOf(spec, options.rules);
  const budget = { left: Math.max(0, Math.floor(options.budget ?? 6000)) };
  const start = budget.left;
  const found = new Map<number, Witness & { rider?: string; after?: number[] }>();
  const sweep = (wanted: ReadonlySet<number>, load: Load, standing: Ship[]): Map<number, Witness> => {
    const out = new Map<number, Witness>();
    searchShots(world, standing, wanted, load, spec, options, budget, out);
    return out;
  };

  // What the sector already knows: a witness that still hits under these rules is proof enough.
  for (const known of sector.solutions) {
    if (!targets.includes(known.target) || found.has(known.target) || budget.left <= 0) continue;
    const load = { ...plain, ...(known.rider ? { rider: known.rider } : {}) };
    budget.left--;
    if (hits(world, ships, known.angle, known.power, known.target, load)) found.set(known.target, { angle: known.angle, power: known.power, ...(known.rider ? { rider: known.rider } : {}) });
  }

  const unfound = () => new Set(targets.filter((t) => !found.has(t)));
  if (unfound().size) {
    const plainFound = sweep(unfound(), plain, ships);
    for (const [t, w] of plainFound) found.set(t, w);
    // A target behind another one: hit it once the ones found so far are down.
    if (unfound().size && found.size) {
      const down = [...found.entries()].filter(([, w]) => !w.rider).map(([t]) => t);
      if (down.length) {
        const standing = ships.map((s, i) => (down.includes(i) ? { ...s, alive: false } : s));
        for (const [t, w] of sweep(unfound(), plain, standing)) found.set(t, { ...w, after: down });
      }
    }
  }
  for (const rider of options.riders ?? []) {
    if (!unfound().size) break;
    for (const [t, w] of sweep(unfound(), { ...plain, rider }, ships)) found.set(t, { ...w, rider });
  }

  const unreachable = targets.filter((t) => !found.has(t));
  const complete = !unreachable.length || budget.left > 0;
  const solutions: Solution[] = [];
  const proofs: TargetProof[] = targets.map((target) => {
    const w = found.get(target);
    if (!w) return { target, reachable: false };
    const standing = w.after ? ships.map((s, i) => (w.after!.includes(i) ? { ...s, alive: false } : s)) : ships;
    const load = { ...plain, ...(w.rider ? { rider: w.rider } : {}) };
    const window = angleWindow(world, standing, w.angle, w.power, target, load);
    const blocked = lineBlocked(world, ships[0], ships[target]);
    solutions.push({ target, angle: w.angle, power: w.power, window, blocked, ...(w.rider ? { rider: w.rider } : {}), ...(w.after ? { after: w.after } : {}) });
    return { target, reachable: true, shot: { angle: w.angle, power: w.power, ...(w.rider ? { rider: w.rider } : {}), ...(w.after ? { after: w.after } : {}) }, window };
  });
  const problems = unreachable.map((t) => (complete
    ? `Target ${t} cannot be reached with these rules.`
    : `No shot to target ${t} was found before the search ran out of flights.`));
  const notes = proofs.flatMap((p) => [
    ...(p.shot?.rider ? [`Target ${p.target} can only be reached with the power-up ${p.shot.rider}.`] : []),
    ...(p.shot?.after ? [`Target ${p.target} can only be reached after ${p.shot.after.map((t) => `target ${t}`).join(' and ')} ${p.shot.after.length > 1 ? 'are' : 'is'} down.`] : []),
  ]);
  return { targets: proofs, solutions, unreachable, complete, flights: start - budget.left, problems, notes };
}

/** Hardness each difficulty aims for — see `hardness()`. */
const AIM_HARDNESS: Record<Difficulty, number> = { 1: 0.9, 2: 2.3, 3: 3.7, 4: 4.9, 5: 5.9 };
const CANDIDATES = 36;
/** Narrower than this and a solution is a lottery ticket, not a skill shot. */
const MIN_WINDOW = 0.08;
/** Angle offsets (degrees) probed on each side of a solution to measure how forgiving it is. */
const WINDOW_PROBES = [0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56];
/** A target must be at least this far from every field edge, and below the HUD strip. */
const EDGE = 46;
/** How far from an object's body a ship or a target must stand. */
const AIM_CLEARANCE = 20;
const TOP = 96;

/**
 * Grows the sector of a spec: a world from its seed, and targets that each have a shot that is known to hit. With `rules`
 * (`{ extra: true }`, `extraAnomalies`, …) laid over the sector's own, the targets are placed and proven by flying under those
 * rules instead, so mechanics from outside are part of the proof. Without them the sector is the one every player of the day gets.
 */
export function buildSector(spec: SectorSpec, options: { rules?: Partial<ShotRules>; objects?: readonly ObjectGenerator[] } = {}): Sector {
  // A bad layout (no valid placement at all) is vanishingly rare; the retry just keeps it deterministic.
  for (let salt = 0; salt < 8; salt++) {
    const sector = tryBuild(spec, spec.seed + salt, options.rules, options.objects);
    if (sector) return sector;
  }
  throw new Error(`Daily sector ${spec.index} (seed ${spec.seed}) has no valid layout`);
}

function tryBuild(spec: SectorSpec, seed: number, over?: Partial<ShotRules>, objects?: readonly ObjectGenerator[]): Sector | null {
  const world = generateWorld(seed, {
    minPlanets: spec.planets[0],
    maxPlanets: spec.planets[1],
    players: 1 + spec.targets,
    blackHole: spec.hole,
    teams: null,
  });
  for (const p of world.planets) p.mass *= spec.gravity;
  const load = loadOf(spec, over);
  const rng = createRng(hashSeed(seed, 'targets'));
  // The hazards go up before the targets, so every target is placed (and proven reachable) with them in the way.
  const hazards = createRng(hashSeed(seed, 'hazards'));
  if (spec.flak) raiseFlak(world, spec.targets, hazards);
  for (let i = 0; i < spec.nebulae; i++) raiseCloud(world, hazards);
  // So are the objects of extensions, from a stream of their own: without any, nothing is drawn and the sector is the daily's.
  if (objects?.length) generateObjects(world, seed, objects);

  const ships: Ship[] = [world.ships[0]];
  const solutions: Solution[] = [];
  for (let i = 0; i < spec.targets; i++) {
    const placed = placeTarget(world, ships, solutions, spec, load, rng);
    if (!placed) return null;
    ships.push(placed.ship);
    solutions.push(placed.solution);
  }
  world.ships = ships;
  return { spec, world, solutions };
}

interface Placement {
  ship: Ship;
  solution: Solution;
}

function placeTarget(world: World, ships: Ship[], solved: Solution[], spec: SectorSpec, load: Load, rng: Rng): Placement | null {
  const index = ships.length;
  const want = AIM_HARDNESS[spec.difficulty];
  const me = ships[0];
  let best: (Placement & { miss: number }) | null = null;

  for (let attempt = 0; attempt < CANDIDATES; attempt++) {
    const power = spec.fixedPower ? AIM.FIXED_POWER : round2(range(rng, 28, 100));
    const angle = round2(rng() * 360);
    const path = tracePath({ ...world, ships }, angle, power, load);
    const spots = candidateSpots(world, ships, path);
    if (!spots.length) continue;

    for (let pick = 0; pick < 2; pick++) {
      const spot = spots[Math.floor(rng() * spots.length)];
      const ship: Ship = { x: spot.x, y: spot.y, alive: true };
      const all = [...ships, ship];
      // The new target must not shadow an earlier solution.
      if (!solved.every((s) => hits(world, all, s.angle, s.power, s.target, load))) continue;

      const blocked = lineBlocked(world, me, ship);
      const window = angleWindow(world, all, angle, power, index, load);
      if (window < MIN_WINDOW) continue;
      const miss = Math.abs(hardness(window, blocked, spot.curve) - want);
      if (!best || miss < best.miss) best = { ship, solution: { target: index, angle, power, window, blocked }, miss };
    }
    if (best && best.miss < 0.4) break;
  }
  return best;
}

interface Path {
  /** Flat [x, y] per physics step. */
  points: number[];
  /** Accumulated turn of the velocity up to each step, radians. */
  curve: number[];
}

/** Fly a probe from the player's ship and record where it goes. */
function tracePath(world: World, angle: number, power: number, { rules, plasma }: Load): Path {
  const shot = new Shot(world, 0, angle, power, rules, false, [], false, plasma);
  const points: number[] = [];
  const curve: number[] = [];
  let turned = 0;
  let end: ShotEnd | null = null;
  while (!end) {
    const hx = shot.vx;
    const hy = shot.vy;
    end = shot.step();
    const turn = Math.atan2(hx * shot.vy - hy * shot.vx, hx * shot.vx + hy * shot.vy);
    // A bounce flips the velocity — that is no gravity turn.
    if (Math.abs(turn) < 0.5) turned += Math.abs(turn);
    points.push(shot.x, shot.y);
    curve.push(turned);
  }
  // The last point is where the probe died (planet, ship, edge…) — never a place for a target.
  points.length -= 2;
  curve.length -= 1;
  return { points, curve };
}

/** Points along a probe path where a target would be fair: in the field, clear of everything, not right next door. */
function candidateSpots(world: World, ships: Ship[], path: Path): { x: number; y: number; curve: number }[] {
  const out: { x: number; y: number; curve: number }[] = [];
  const { planets, holes } = world;
  // Skip the first ~0.9 s of flight: a target that close is a straight shot at best.
  for (let i = 216; i < path.curve.length; i += 6) {
    const x = path.points[i * 2];
    const y = path.points[i * 2 + 1];
    if (x < EDGE || x > FIELD.width - EDGE || y < TOP || y > FIELD.height - EDGE) continue;
    if (planets.some((p) => Math.hypot(p.x - x, p.y - y) < p.radius + 28)) continue;
    if (holes.some((h) => Math.hypot(h.x - x, h.y - y) < h.radius + 70)) continue;
    if (world.objects && objectAt(world.objects, x, y, AIM_CLEARANCE)) continue;
    if (ships.some((s, k) => Math.hypot(s.x - x, s.y - y) < (k === 0 ? 170 : 110))) continue;
    out.push({ x, y, curve: path.curve[i] });
  }
  return out;
}

/** Does the shot take the target down, and never its own ship? */
function hits(world: World, ships: Ship[], angle: number, power: number, target: number, load: Load): boolean {
  const end = flyEnd(world, ships, angle, power, load);
  return end.kind === 'ship' && end.ship === target;
}

/**
 * How a shot of the pilot ends. `near`, when given, is filled with how close it came to each ship (squared) while it was armed:
 * what a search follows when no shot hits yet.
 */
function flyEnd(world: World, ships: Ship[], angle: number, power: number, { rules, plasma, rider }: Load, near?: Float64Array): ShotEnd {
  const shot = new Shot({ ...world, ships }, 0, angle, power, rules, false, [], false, plasma, rider ?? null);
  let end: ShotEnd | null = null;
  while (!end) {
    end = shot.step();
    if (near && shot.armed) {
      for (let i = 1; i < ships.length; i++) {
        if (ships[i].alive) near[i] = Math.min(near[i], (ships[i].x - shot.x) ** 2 + (ships[i].y - shot.y) ** 2);
      }
    }
  }
  return end;
}

/**
 * Angle tolerance of a solution in degrees. Probes offsets of doubling size on both sides and
 * keeps the last one that still hits without a gap, so the result is accurate to a factor of two.
 * With a flak cannon on the field every probe angle rolls the cannon's dice anew (they are hashed from the shot's aim),
 * so there the window measures some luck along with the aim and the hardness calibrated from it is only rough.
 */
function angleWindow(world: World, ships: Ship[], angle: number, power: number, target: number, load: Load): number {
  const side = (dir: 1 | -1) => {
    let reach = 0;
    for (const off of WINDOW_PROBES) {
      if (!hits(world, ships, angle + dir * off, power, target, load)) break;
      reach = off;
    }
    return reach;
  };
  return side(1) + side(-1);
}

/** Does a planet sit on the straight line between two ships? */
function lineBlocked(world: World, a: Ship, b: Ship): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  return world.planets.some((p: Planet) => {
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < p.radius + 8;
  });
}

/**
 * How nasty a shot is to find: every halving of the angle tolerance below 4° counts one, a planet
 * in the way adds more, and so does every half-turn of bending on the way.
 */
function hardness(window: number, blocked: boolean, curve: number): number {
  return Math.log2(4 / window) + (blocked ? 1.5 : 0) + curve / Math.PI;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Stands a flak cannon on one planet, on the side that faces the middle of the field. It belongs to the first
 * target and spares all of them; the pilot's own ship is spared its stray missiles, so a cannon never ends a run.
 */
function raiseFlak(world: World, targets: number, rng: Rng): void {
  if (!world.planets.length) return;
  const planet = pick(rng, world.planets);
  const toMiddle = Math.atan2(FIELD.height / 2 - planet.y, FIELD.width / 2 - planet.x);
  world.defenses.push({
    x: planet.x + Math.cos(toMiddle) * planet.radius,
    y: planet.y + Math.sin(toMiddle) * planet.radius,
    radius: planet.radius * POWER_UP.DEFENSE_RADIUS_SHARE,
    planet: planet.seed,
    owner: 1,
    protects: Array.from({ length: targets }, (_, i) => i + 1),
    spares: [0],
  });
}

/** Lays a cloud somewhere in the field, clear of the pilot's ship so the shot does not start inside it and clear of the other clouds. Without such a spot after 40 tries there is no cloud, rather than one on the pilot. */
function raiseCloud(world: World, rng: Rng): void {
  const me = world.ships[0];
  for (let attempt = 0; attempt < 40; attempt++) {
    const x = range(rng, NEBULA.RADIUS * 0.8, FIELD.width - NEBULA.RADIUS * 0.8);
    const y = range(rng, TOP + NEBULA.RADIUS * 0.4, FIELD.height - NEBULA.RADIUS * 0.8);
    if (Math.hypot(x - me.x, y - me.y) > NEBULA.RADIUS + 60 && world.nebulae.every((n) => Math.hypot(x - n.x, y - n.y) > NEBULA.RADIUS)) {
      world.nebulae.push({ x, y, radius: NEBULA.RADIUS, seed: rng() });
      return;
    }
  }
}
