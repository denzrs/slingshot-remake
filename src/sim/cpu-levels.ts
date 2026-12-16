import { pick, t, type LocalizedText } from '../platform/i18n';
import type { Aim } from './ai';
import type { ShotEnd, World } from './physics';

/**
 * The CPU levels: the game's four (Kepler, Newton, Einstein, Hawking) and the ones an extension adds, named `<extension id>:<id>`. A level of an
 * extension is plain data that tunes the planner (`CpuLevelPlan`) and two pure hooks that re-rank what it found; it never changes the
 * planner's search itself. Everything here is bounded: a level cannot make planning dearer than the level it is built on.
 */

/** The game's own levels. */
export type BuiltinCpuLevel = 'easy' | 'medium' | 'hard' | 'hawking';
/** The levels a level of an extension can be built on: Hawking's search flies full-length trick shots and costs more, so it is not among them. */
export type CpuBase = Exclude<BuiltinCpuLevel, 'hawking'>;
/** A level of an extension, `<extension id>:<id>`. */
export type ExtraCpuLevel = `${string}:${string}`;
export type CpuLevel = BuiltinCpuLevel | ExtraCpuLevel;

export const BUILTIN_CPU_LEVELS: readonly BuiltinCpuLevel[] = ['easy', 'medium', 'hard', 'hawking'];

/** What a CPU with no level it knows plays as: the middle of the game's own. */
export const FALLBACK_CPU_LEVEL: CpuBase = 'medium';

/** A line of text in German and English, and in any other language by its code. */
export type CpuText = LocalizedText;

/** What a CPU can remark on (`game/banter.ts` says when). */
export type CpuBanterKind = 'nearMiss' | 'kill' | 'died' | 'ownGoal';

/**
 * How a level aims, learns and picks its victims: every field is a number or a switch, and anything left out is the base level's.
 * `CPU_PLAN_BOUNDS` says what each may be; a value outside it is moved to the nearest end when the level is registered.
 */
export interface CpuLevelPlan {
  /** Aim error (1σ, degrees) on the first shot of a round. */
  angle?: number;
  /** Aim error (1σ, power units) on the first shot of a round. */
  power?: number;
  /** Every further shot of a round shrinks the aim error by this factor (lower: learns faster). */
  decay?: number;
  /** How far (px) a shot may pass its own ship or a teammate before the planner calls it risky. */
  selfMargin?: number;
  /** How much a hit's power is resented (cost per unit of power). */
  powerFrugality?: number;
  /** Keep refining a hit until its power is as low as the trajectory permits (dearer: more rounds of search per hit). */
  optimizeHitPower?: boolean;
  /** Preference for the nearest enemy: px of distance that cost a far enemy's weight a hundredth. */
  distanceBias?: number;
  /** Extra pull towards whoever hit it most recently. */
  grudge?: number;
  /** Miss distance (px) it will trade for flying through a power-up pickup; 0 to ignore them. */
  pickupAppetite?: number;
  /** The share of the base level's search it does, from a fifth to all of it: a lazier level thinks less, none thinks more. */
  effort?: number;
  /** Seconds of flight it looks ahead, at most what the match allows. */
  lookahead?: number;
  /** The weight the enemy `chooseTarget` names gets over the others (1 is an ordinary enemy's). */
  focus?: number;
  /** How much it cares what a kill pays (the marks on the cards): 0 takes any hit, 1 takes the one that pays most. */
  greed?: number;
}

export const CPU_PLAN_BOUNDS: Readonly<Record<Exclude<keyof CpuLevelPlan, 'optimizeHitPower'>, readonly [number, number]>> = {
  angle: [0.3, 20],
  power: [0.3, 20],
  decay: [0.4, 1],
  selfMargin: [0, 120],
  powerFrugality: [0, 0.05],
  distanceBias: [0, 2],
  grudge: [0, 10],
  pickupAppetite: [0, 800],
  effort: [0.2, 1],
  lookahead: [3, 12],
  focus: [0, 10],
  greed: [0, 1],
};

/** An enemy as a level sees it. */
export interface CpuEnemy {
  /** The seat. */
  id: number;
  x: number;
  y: number;
  /** Distance from the shooter's ship (px). */
  distance: number;
}

/** What `chooseTarget` is told. Read-only plain data (never change `world`): the same input is the same answer, in a replay and in a test. */
export interface CpuTargetContext {
  world: World;
  shooter: number;
  level: CpuLevel;
  /** How many shots this CPU has fired this round. */
  attempt: number;
  /** The living enemies (not the shooter, not a teammate), nearest first. */
  enemies: readonly CpuEnemy[];
  friends: readonly number[];
  /** Whoever shot this CPU down last: in this round, else in the round before. */
  grudgeTarget: number | null;
}

/** What `scoreShot` is told about the shot the planner flew. */
export interface CpuCandidate {
  aim: Aim;
  /** The shot kills an enemy (it ends in one, or goes through one). */
  hit: boolean;
  end: ShotEnd['kind'];
  /** Closest approach to an enemy's centre (px). */
  closest: number;
  /** Closest it came to its own ship or a teammate (px, after it left the muzzle). */
  selfClosest: number;
  /** How many power-up pickups it passed through. */
  pickups: number;
  /** How many enemy cannons it would wreck. */
  wrecked: number;
}

export interface CpuShotContext {
  world: World;
  shooter: number;
  level: CpuLevel;
  attempt: number;
  friends: readonly number[];
}

export interface CpuLevelDefinition {
  id: ExtraCpuLevel;
  name: CpuText;
  /** What the level is like, in a sentence. */
  hint: CpuText;
  /**
   * The game's own level it is built on: the numbers it does not change, the search it runs, and the level it plays as
   * where its extension is missing. Easy, medium or hard; medium when left out.
   */
  base?: CpuBase;
  plan?: CpuLevelPlan;
  /**
   * The enemy this CPU prefers this shot (a seat), or null for no preference. The planner's sweep then aims at that enemy `focus` times
   * more often than at the others; it still takes a hit on any enemy when it finds one.
   */
  chooseTarget?(context: CpuTargetContext): number | null;
  /**
   * A number added to the planner's cost of one candidate shot (lower is better): re-ranks what it found, e.g. a cautious pilot adds
   * where a shot passes close to home. It can never turn a miss into a hit or a hit into a miss, never excuse a shot that would
   * kill the CPU or a teammate, and is cut to ±1000. Called for every candidate the planner flies, so keep it cheap.
   */
  scoreShot?(context: CpuShotContext, candidate: CpuCandidate): number;
  /** What it says about a shot, in both languages; `{name}` is the enemy's name. A kind left out is spoken in its base level's voice. */
  banter?: Partial<Record<CpuBanterKind, readonly CpuText[]>>;
}

const WELL_FORMED = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

/** Whether this is spelled like a level of an extension (it says nothing about the build having it). */
export const isExtraCpuLevelId = (level: unknown): level is ExtraCpuLevel => typeof level === 'string' && WELL_FORMED.test(level);

/** Whether this is a level the game could be asked to play: one of its own, or spelled like one of an extension's. */
export const isCpuLevel = (level: unknown): level is CpuLevel => (BUILTIN_CPU_LEVELS as readonly unknown[]).includes(level) || isExtraCpuLevelId(level);

export const isBuiltinCpuLevel = (level: unknown): level is BuiltinCpuLevel => (BUILTIN_CPU_LEVELS as readonly unknown[]).includes(level);

const definitions = new Map<string, CpuLevelDefinition>();

const BASES: readonly string[] = ['easy', 'medium', 'hard'];

/** What is wrong with a level's plan, as a sentence each (a value that is not a finite number in its bounds). Empty when it is fine. */
export function cpuPlanProblems(plan: CpuLevelPlan | undefined): string[] {
  if (plan === undefined) return [];
  if (typeof plan !== 'object' || plan === null) return ['plan is not an object'];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(plan)) {
    if (value === undefined) continue;
    if (key === 'optimizeHitPower') {
      if (typeof value !== 'boolean') problems.push('plan.optimizeHitPower is not true or false');
      continue;
    }
    const bounds = CPU_PLAN_BOUNDS[key as keyof typeof CPU_PLAN_BOUNDS];
    if (!bounds) problems.push(`plan.${key} is not a known setting`);
    else if (typeof value !== 'number' || !Number.isFinite(value)) problems.push(`plan.${key} is not a number`);
    else if (value < bounds[0] || value > bounds[1]) problems.push(`plan.${key} is ${value}, outside ${bounds[0]} to ${bounds[1]}`);
  }
  return problems;
}

const clamp = (value: number, [low, high]: readonly [number, number]): number => Math.min(high, Math.max(low, value));

/** The plan with every number moved into its bounds and anything unknown dropped. */
function clampedPlan(plan: CpuLevelPlan | undefined): CpuLevelPlan {
  const out: CpuLevelPlan = {};
  for (const [key, value] of Object.entries(plan ?? {})) {
    if (key === 'optimizeHitPower') {
      if (typeof value === 'boolean') out.optimizeHitPower = value;
      continue;
    }
    const bounds = CPU_PLAN_BOUNDS[key as keyof typeof CPU_PLAN_BOUNDS];
    if (bounds && typeof value === 'number' && Number.isFinite(value)) (out as Record<string, number>)[key] = clamp(value, bounds);
  }
  return out;
}

const complained = new Set<string>();

/** A hook that throws is named once on the console and counts as not there: the planner runs inside the game's frame. */
function guarded<A extends unknown[], R>(id: string, hook: string, fn: (...args: A) => R, fallback: R, accept: (value: R) => boolean): (...args: A) => R {
  return (...args) => {
    try {
      const value = fn(...args);
      return accept(value) ? value : fallback;
    } catch (error) {
      if (!complained.has(`${id}/${hook}`)) {
        complained.add(`${id}/${hook}`);
        console.error(`CPU level ${id}: ${hook} failed and is left out:`, error);
      }
      return fallback;
    }
  };
}

/**
 * Adds a level. False when its id is not `<extension id>:<id>` or is taken, its name or hint is missing in a language, or its base is
 * not easy, medium or hard. A plan number outside its bounds is moved to the nearest end.
 */
export function registerCpuLevel(definition: CpuLevelDefinition): boolean {
  const { id } = definition;
  if (!WELL_FORMED.test(id) || definitions.has(id)) return false;
  for (const text of [definition.name, definition.hint]) if (!text?.de?.trim() || !text?.en?.trim()) return false;
  if (definition.base !== undefined && !BASES.includes(definition.base)) return false;
  definitions.set(id, {
    ...definition,
    base: definition.base ?? FALLBACK_CPU_LEVEL,
    plan: clampedPlan(definition.plan),
    chooseTarget: definition.chooseTarget && guarded(id, 'chooseTarget', definition.chooseTarget, null, (v) => v === null || Number.isInteger(v)),
    scoreShot: definition.scoreShot && guarded(id, 'scoreShot', definition.scoreShot, 0, Number.isFinite),
  });
  return true;
}

/** Takes a level away again (a test's, mostly). */
export function unregisterCpuLevel(id: string): boolean {
  return definitions.delete(id);
}

/** The levels extensions added, in the order they were added. */
export const registeredCpuLevels = (): ExtraCpuLevel[] => [...definitions.keys()] as ExtraCpuLevel[];

/** The definition of a level of an extension this build has, or null (a level of the game's own, or one this build does not know). */
export const cpuLevelDefinition = (level: CpuLevel | null | undefined): CpuLevelDefinition | null => (level ? definitions.get(level) ?? null : null);

/**
 * The game's own level that does the planning for this one: itself when it is one of the game's, the base of a registered one, and
 * medium for a level this build does not have (a saved seat or a room's whose extension is missing plays on as Newton).
 */
export function cpuBase(level: CpuLevel | null | undefined): BuiltinCpuLevel {
  if (!level) return FALLBACK_CPU_LEVEL;
  if (isBuiltinCpuLevel(level)) return level;
  return definitions.get(level)?.base ?? FALLBACK_CPU_LEVEL;
}

/** Whether this build can play the level as it is meant (it is one of the game's, or an extension registered it). */
export const cpuLevelKnown = (level: CpuLevel | null | undefined): boolean => !!level && (isBuiltinCpuLevel(level) || definitions.has(level));

/** The levels a seat can be set to here: the game's own, then those of the extensions that are on. */
export const cpuLevelChoices = (): CpuLevel[] => [...BUILTIN_CPU_LEVELS, ...definitions.keys() as Iterable<ExtraCpuLevel>];

/**
 * What a level is called: the game's names, a registered level's own, and for one this build does not have a neutral label (the
 * seat's own name, which the relay set, says who it is).
 */
export function cpuLevelName(level: CpuLevel): string {
  if (isBuiltinCpuLevel(level)) return t(`cpu.${level}`);
  const definition = definitions.get(level);
  return definition ? pick(definition.name) : t('cpu.unknown');
}

/** What a level is like, in a sentence; empty for one this build does not have. */
export function cpuLevelHint(level: CpuLevel): string {
  return isBuiltinCpuLevel(level) ? '' : (definitions.get(level) ? pick(definitions.get(level)!.hint) : '');
}

/** The plan numbers of a registered level (already in bounds), or null for any other. */
export const cpuLevelPlan = (level: CpuLevel): Readonly<CpuLevelPlan> | null => definitions.get(level)?.plan ?? null;

/** The cost of a candidate after the level's `scoreShot`: it never crosses between hit and miss, and a shot that would kill its own side stays as bad as it was. */
export function reranked(cost: number, adjustment: number): number {
  if (cost >= 1e5 || adjustment === 0) return cost;
  const moved = cost + Math.max(-1000, Math.min(1000, adjustment));
  return cost < 0 ? Math.min(moved, -0.01) : Math.max(moved, 0);
}
