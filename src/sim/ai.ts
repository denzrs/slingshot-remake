import { AIM, SCORING } from './config';
import { normalizeAngle, simulateShot, simulateStyledShot, type ShotEnd, type ShotGate, type ShotOutcome, type ShotRules, type StyledShotOutcome, type World } from './physics';
import { gaussian, type Rng } from './rng';

import { cpuBase, cpuLevelDefinition, cpuLevelPlan, reranked, type BuiltinCpuLevel, type CpuBase, type CpuLevel } from './cpu-levels';

/** The game's four levels and, named `<extension id>:<id>`, the ones an extension adds (`cpu-levels.ts`). */
export type { CpuLevel };

export interface Aim {
  angle: number;
  power: number;
}

/** How a CPU level aims, learns and picks its victims. */
interface CpuProfile {
  /** Aim error (1σ, in degrees / power units) on the first shot of a round. */
  angle: number;
  power: number;
  /** Every further shot of a round shrinks the aim error by this factor. */
  decay: number;
  /** Below this, a shot passing home or a teammate is too close — aim error could turn it into a friendly hit. */
  selfMargin: number;
  /** How much a hit's power is resented, in cost per unit of power. */
  powerFrugality: number;
  /** Keep refining a hit until its power is as low as the trajectory permits. */
  optimizeHitPower: boolean;
  /** Preference for the nearest enemy: distance in px added to a far enemy's miss cost. */
  distanceBias: number;
  /** Extra pull towards whoever hit this CPU most recently. */
  grudge: number;
  /** Miss distance (px) this CPU will trade for flying through a power-up pickup; 0 to ignore them. */
  pickupAppetite: number;
  /** How much it cares what a kill pays (`targetValues`): 0 takes any hit, 1 takes the one that pays most. */
  greed: number;
}

export const CPU_PROFILES: Readonly<Record<CpuBase, Readonly<CpuProfile>>> = {
  // Kepler: lazy and lucky. Goes for whoever is nearest, tolerates risk, learns slowly.
  easy: { angle: 7, power: 7, decay: 0.85, selfMargin: 20, powerFrugality: 0, optimizeHitPower: false, distanceBias: 0.25, grudge: 0, pickupAppetite: 0, greed: 0 },
  // Newton: efficient and the sorest loser. Wastes no power, keeps a level head, remembers every hit longest.
  medium: { angle: 3.5, power: 3.5, decay: 0.75, selfMargin: 45, powerFrugality: 0.01, optimizeHitPower: true, distanceBias: 0, grudge: 5, pickupAppetite: 0, greed: 0 },
  // Einstein: careful and precise, always angling to scoop up a power-up, and counting what each kill pays.
  hard: { angle: 1.8, power: 1.8, decay: 0.7, selfMargin: 60, powerFrugality: 0.002, optimizeHitPower: false, distanceBias: 0, grudge: 1, pickupAppetite: 350, greed: 1 },
};

/**
 * Hawking searches like Einstein (same aim error, safety and precision) but prefers swing-bys. It keeps
 * Einstein's aim and his long memory for being shot at, and among shots of equal style takes the kill that pays most.
 */
const HAWKING_PROFILE: Readonly<CpuProfile> = {
  angle: 1.8, power: 1.8, decay: 0.7, selfMargin: 60, powerFrugality: 0.002, optimizeHitPower: false, distanceBias: 0, grudge: 3, pickupAppetite: 0, greed: 1,
};
/** Planner result emitted for each menu CPU launch when AI decision logging is enabled. */
export interface CpuDecision {
  level: CpuLevel;
  attempt: number;
  profile: Readonly<CpuProfile>;
  grudgeTarget: number | null;
  considered: number;
  hitCandidates: number;
  searched: (Aim & { cost: number }) | null;
  launch: Aim;
  predicted: { end: ShotEnd; closest: number; selfClosest: number };
}

type CpuDecisionReporter = (decision: CpuDecision) => void;


export interface PlanOptions {
  rules: ShotRules;
  level: CpuLevel;
  /** Shots the CPU already fired this round — it "learns" and aims tighter each time. */
  attempt: number;
  /** When set, only the angle is searched. */
  fixedPower: number | null;
  /** The highest power the CPU may choose (default: no cap). */
  maxPower?: number;
  rng: Rng;
  /** Scales the search size (1 = full); lower it when several CPUs plan at once. */
  effort?: number;
  /** Seconds of flight the planner looks ahead (default 12; Hawking always uses the full shot limit). */
  lookahead?: number;
  friends?: readonly number[];
  /** Power-up pickups in play: a CPU with a `pickupAppetite` prefers shots that fly through them. */
  pickups?: readonly ShotGate[];
  /** Keep refining a valid hit to find the lowest hit power. */
  optimizeHitPower?: boolean;
  /** Enemy this CPU would like to see dead: whoever shot it down last. */
  grudgeTarget?: number | null;
  /** What a kill of each ship pays beyond a plain hit, in points, by seat (the marks on the cards): a level with `greed` aims by it. */
  targetValues?: readonly number[];
  /** Receives the selected candidate, launch perturbation, and predicted outcome. */
  onDecision?: CpuDecisionReporter;
  /** Armor piercing: the CPU's shot goes through ships, so a pass-through counts as a hit. */
  pierce?: boolean;
  /** Plasma: the CPU's shot is hard to bend and ignores clouds, so the search flies it that way. */
  plasma?: boolean;
  /** An extension power-up the CPU has armed (`mine:ghost`): the search flies every candidate with that rider, so its mechanic acts in the plan as it will in the shot. */
  rider?: string | null;
}

/** The cost of an armor-piercing shot that wrecks an enemy cannon but kills nobody: just short of a miss that touched, far from a hit. */
const WRECK_COST = 0.05;

/** How much less a near miss of an enemy cannon is worth than the same near miss of an enemy ship (px added to its distance). */
const CANNON_PULL = 15;

/** What a shot that would wreck a cannon of its own side costs: enough to pick another line to the same kill, never enough to lose the kill (hits stay below 0). */
const OWN_WRECK_COST = 0.4;

/** How much better a killing shot is for also wrecking an enemy cannon: more than power-saving, less than a kill itself. */
const WRECK_BONUS = 0.3;

/** How far a kill's worth may lower it (a kill on the ship alone in last place pays less): it stays a kill, well below any miss. */
const LEAST_WORTH = -0.4;

/** How much better a kill is for what it pays beyond a plain hit, a hit's base points being 1: the ship it ends in and those it went through. */
function killWorth(end: ShotEnd, pierced: readonly number[], values: readonly number[] | null, greed: number): number {
  if (!values || greed === 0) return 0;
  const points = (end.kind === 'ship' ? values[end.ship] ?? 0 : 0) + pierced.reduce((sum, ship) => sum + (values[ship] ?? 0), 0);
  return Math.max(LEAST_WORTH, (greed * points) / SCORING.BASE);
}

/** Planning cost: 0 or below means a hit, lower power is slightly preferred among hits. */
function evaluate(world: World, shooter: number, aim: Aim, rules: ShotRules, friends: readonly number[], profile: Readonly<CpuProfile>, gates: readonly ShotGate[], pierce: boolean, plasma: boolean, rider: string | null, values: readonly number[] | null, rate: Rater | null): number {
  const flight = simulateShot(world, shooter, aim.angle, aim.power, rules, friends, gates, pierce, plasma, rider);
  const cost = costOfFlight(world, shooter, aim, flight, friends, profile, values);
  return rate ? rate(aim, flight, cost) : cost;
}

/** A level of an extension that re-ranks the candidates: given the flight and the planner's own cost, the cost to use. Null for the game's own levels, which pay nothing for it. */
type Rater = (aim: Aim, flight: ShotOutcome, cost: number) => number;

function costOfFlight(world: World, shooter: number, aim: Aim, flight: ShotOutcome, friends: readonly number[], profile: Readonly<CpuProfile>, values: readonly number[] | null): number {
  const { end, closest, selfClosest, gates: passed, pierced, wrecked, cannonClosest } = flight;
  // An armor-piercing shot kills what it goes through and flies on, so its end state alone would read as a miss.
  const onFriend = (ship: number): boolean => ship === shooter || friends.includes(ship);
  if ((end.kind === 'ship' && onFriend(end.ship)) || pierced.some(onFriend)) return 1e6;
  const risk = selfClosest < profile.selfMargin ? (profile.selfMargin - selfClosest) * 20 : 0;
  // A cannon standing for this CPU or its team is worth keeping: a shot of its own that would wreck one is the worse for it.
  const ownWreck = wrecked.some((i) => world.defenses[i].protects.includes(shooter));
  const enemyWreck = wrecked.some((i) => !world.defenses[i].protects.includes(shooter));
  const penalty = ownWreck ? OWN_WRECK_COST : 0;
  // Among the shots that kill, one that pays more is the better one, and so is one that also clips an enemy cannon on the way.
  if (end.kind === 'ship' || pierced.length) return -1 - killWorth(end, pierced, values, profile.greed) - (enemyWreck ? WRECK_BONUS : 0) + penalty + aim.power * (1 / 1000 + profile.powerFrugality) + risk;
  // Knocking out an enemy cannon is no kill, but better than any miss: it only reorders the shots that miss.
  if (enemyWreck && !ownWreck) return WRECK_COST + risk;
  // A shot that would collect a pickup is worth some extra miss distance. The bounty is capped at the
  // current miss, so a non-hit can never beat a hit — it only reorders shots that miss either way.
  // An armor-piercing shot that nears an enemy cannon is on its way to wrecking it: that counts like nearing a ship, a little less.
  const miss = Math.min(closest, cannonClosest + CANNON_PULL);
  const bounty = passed.length && profile.pickupAppetite > 0 ? Math.min(profile.pickupAppetite, miss) : 0;
  return miss - bounty + risk;
}

/**
 * Searches for a shot that hits any opponent: coarse random sweep, then hill-climbing
 * around the best candidates. It's a generator so the game can spread the work over frames.
 */
export function* planShot(world: World, shooter: number, opts: PlanOptions): Generator<void, Aim> {
  const { rng, rules } = opts;
  const maxPower = opts.maxPower ?? AIM.MAX_POWER;
  const fixedPower = opts.fixedPower === null ? null : Math.min(opts.fixedPower, maxPower);
  // A level of an extension is a built-in one (its base) with some numbers changed; a level this build does not know plays as medium.
  const base: BuiltinCpuLevel = cpuBase(opts.level);
  const hawking = base === 'hawking';
  const extra = base === opts.level ? null : cpuLevelDefinition(opts.level);
  const { effort: planEffort, lookahead: planLookahead, focus: planFocus, ...planNumbers } = (extra && cpuLevelPlan(opts.level)) || {};
  const profile: Readonly<CpuProfile> = hawking ? HAWKING_PROFILE : extra ? { ...CPU_PROFILES[base as CpuBase], ...planNumbers } : CPU_PROFILES[base as CpuBase];
  const optimizeHitPower = opts.optimizeHitPower ?? profile.optimizeHitPower;
  // Ordinary CPUs retain their cheap horizon; Hawking searches full-length trick shots.
  const planRules: ShotRules = { ...rules, timeLimit: hawking ? rules.timeLimit : Math.min(rules.timeLimit, opts.lookahead ?? 12, planLookahead ?? Infinity) };
  const randomPower = () => fixedPower ?? Math.min(maxPower, 15 + rng() * 85);

  type Candidate = Aim & { cost: number; style?: StyledShotOutcome };
  const pool: Candidate[] = [];
  const self = world.ships[shooter];
  function reportDecision(searched: Candidate | null, launch: Aim): void {
    if (!opts.onDecision) return;
    const predicted = simulateShot(world, shooter, launch.angle, launch.power, rules, friends, [], opts.pierce ?? false, opts.plasma ?? false, opts.rider ?? null);
    opts.onDecision({
      level: opts.level,
      attempt: opts.attempt,
      profile,
      grudgeTarget,
      considered: pool.length,
      hitCandidates: pool.filter((candidate) => candidate.cost < 0).length,
      searched: searched && { angle: searched.angle, power: searched.power, cost: searched.cost },
      launch,
      predicted,
    });
  }
  const friends = opts.friends ?? [];
  const pierce = opts.pierce ?? false;
  const plasma = opts.plasma ?? false;
  const rider = opts.rider ?? null;
  const grudgeTarget = opts.grudgeTarget ?? null;
  const values = opts.targetValues ?? null;
  // A pickup the CPU ignores (a preview) is not worth aiming at, so the caller filters those out.
  const gates = opts.pickups ?? [];
  // A level of an extension may re-rank the candidates it flies; the game's own levels have no rater and pay nothing for it.
  const scoreShot = extra?.scoreShot;
  const rate: Rater | null = scoreShot
    ? (aim, flight, cost) => reranked(cost, scoreShot({ world, shooter, level: opts.level, attempt: opts.attempt, friends }, {
        aim,
        hit: cost < 0,
        end: flight.end.kind,
        closest: flight.closest,
        selfClosest: flight.selfClosest,
        pickups: flight.gates.length,
        wrecked: flight.wrecked.length,
      }))
    : null;
  const evaluateAim = (aim: Aim): number => evaluate(world, shooter, aim, planRules, friends, profile, gates, pierce, plasma, rider, values, rate);
  /** Whether one of these ships is the shooter or a teammate: a hit on one of them is a blunder to avoid. */
  const onFriend = (ship: number): boolean => ship === shooter || friends.includes(ship);
  /** Whether a styled flight killed anybody (a plain hit, or a hull it went through with armor piercing). */
  const killed = (s: StyledShotOutcome): boolean => s.end.kind === 'ship' || s.pierced.length > 0;
  /** Whether that killing stroke landed on the shooter or a teammate. */
  const blundered = (s: StyledShotOutcome): boolean => (s.end.kind === 'ship' && onFriend(s.end.ship)) || s.pierced.some(onFriend);
  function* candidate(aim: Aim): Generator<void, Candidate> {
    if (!hawking) return { ...aim, cost: evaluateAim(aim) };
    const style = yield* simulateStyledShot(world, shooter, aim.angle, aim.power, planRules, friends, pierce, plasma, rider);
    const risk = style.selfClosest < profile.selfMargin ? (profile.selfMargin - style.selfClosest) * 20 : 0;
    const cost = blundered(style) ? 1e6 : killed(style) ? -1 - killWorth(style.end, style.pierced, values, profile.greed) + aim.power * (1 / 1000 + profile.powerFrugality) + risk : style.closest + risk;
    return { ...aim, cost, style };
  }
  const compare = (a: Candidate, b: Candidate): number => {
    if (!hawking) return a.cost - b.cost;
    const sa = a.style!;
    const sb = b.style!;
    const safety = (s: StyledShotOutcome): number => (blundered(s) ? 2 : s.selfClosest < profile.selfMargin ? 1 : 0);
    const safetyDifference = safety(sa) - safety(sb);
    if (safetyDifference) return safetyDifference;
    // No amount of style can outweigh safety or an enemy hit.
    if (safety(sa) !== 0 && sa.selfClosest !== sb.selfClosest) return sb.selfClosest - sa.selfClosest;
    const hitDifference = Number(killed(sb)) - Number(killed(sa));
    if (hitDifference) return hitDifference;
    return sb.swingbys - sa.swingbys || sb.flightTime - sa.flightTime || sb.pathLength - sa.pathLength || a.cost - b.cost;
  };
  // A level of an extension may name the enemy it wants this shot; the game's own levels have none (null matches no seat).
  const focusTarget = extra?.chooseTarget
    ? extra.chooseTarget({
        world,
        shooter,
        level: opts.level,
        attempt: opts.attempt,
        friends,
        grudgeTarget,
        enemies: world.ships
          .flatMap((ship, i) => (i === shooter || !ship.alive || friends.includes(i) ? [] : [{ id: i, x: ship.x, y: ship.y, distance: Math.hypot(ship.x - self.x, ship.y - self.y) }]))
          .sort((a, b) => a.distance - b.distance || a.id - b.id),
      })
    : null;
  const directs = world.ships
    .flatMap((t, i) => (i === shooter || !t.alive || friends.includes(i)) ? [] : [{
      angle: normalizeAngle((Math.atan2(-(t.y - self.y), t.x - self.x) * 180) / Math.PI),
      // Personality weight for the sweep: 1 for a plain enemy, less the farther away (Kepler
      // is lazy), a fixed premium for whoever shot this CPU down last (Newton holds grudges),
      // and for what a kill pays on top: twice a hit's points, swept twice as often (Einstein counts).
      weight: Math.max(0.1, 1 - profile.distanceBias * Math.hypot(t.x - self.x, t.y - self.y) / 100)
        + (grudgeTarget === i ? profile.grudge : 0)
        + profile.greed * Math.max(0, values?.[i] ?? 0) / SCORING.BASE
        + (focusTarget === i ? planFocus ?? 3 : 0),
    }])
  if (directs.length === 0) {
    const launch = { angle: rng() * 360, power: randomPower() };
    reportDecision(null, launch);
    return launch;
  }
  // A level of an extension can only think less than its base (its effort is at most 1), never more.
  const effort = (opts.effort ?? 1) * (planEffort ?? 1);
  const samples = Math.round(260 * effort);
  // A level that counts what a kill pays searches on past the first few hits while the enemies do not all pay alike: they may all be on the wrong one.
  const chasing = !hawking && profile.greed > 0 && !!values && values.some((points, i) => points !== 0 && i !== shooter && !friends.includes(i));
  // The sweep picks its targets by personality: near ones for Kepler, grudged ones for Newton.
  // Uniform weights cycle through the enemies exactly like the original sweep, keeping the
  // planner's random stream — and thus its seeded results — unchanged when nobody stands out.
  const uniform = directs.every((d) => d.weight === directs[0].weight);
  const totalWeight = uniform ? 0 : directs.reduce((sum, d) => sum + Math.max(d.weight, 0), 0);
  const pickDirect = (i: number): number => {
    if (uniform) return i % directs.length;
    if (totalWeight <= 0) return Math.floor(rng() * directs.length);
    let draw = rng() * totalWeight;
    for (let k = 0; k < directs.length; k++) {
      draw -= Math.max(directs[k].weight, 0);
      if (draw < 0) return k;
    }
    return directs.length - 1;
  };
  for (let i = 0; i < samples; i++) {
    // Half the samples fan out around the direct line to some enemy, half anywhere.
    const direct = directs[pickDirect(i)].angle;
    const angle = i % 2 === 0 ? normalizeAngle(direct + gaussian(rng) * 50) : rng() * 360;
    const aim = { angle, power: randomPower() };
    pool.push(yield* candidate(aim));
    // Small slices keep each frame's thinking within budget, even with many ships to check.
    if (i % 4 === 3) yield;
    if (!hawking && !optimizeHitPower && !chasing && i > samples * 0.4 && pool.filter((c) => c.cost < 0).length >= 3) break;
  }

  pool.sort(compare);
  let best = pool[0];
  const seeds = Math.max(2, Math.round(5 * effort));
  // Refined from the best lines, or, chasing what a kill pays, from the best lines that point apart: the best few may all be on the cheaper ship.
  for (const seed of chasing ? distinctLines(pool, seeds) : pool.slice(0, seeds)) {
    let local = seed;
    let spread = 6;
    for (let i = 0; i < 45 && (hawking || local.cost > -0.5 || (optimizeHitPower && local.cost < 0)); i++) {
      const aim = {
        angle: normalizeAngle(local.angle + gaussian(rng) * spread),
        power: fixedPower ?? clampPower(local.power + gaussian(rng) * spread, maxPower),
      };
      const proposed = yield* candidate(aim);
      if (compare(proposed, local) < 0) local = proposed;
      else spread = Math.max(0.05, spread * 0.93);
      if (i % 4 === 3) yield;
    }
    if (compare(local, best) < 0) best = local;
    if (!hawking && !optimizeHitPower && !chasing && best.cost < 0) break;
    if (!hawking && optimizeHitPower && fixedPower === null && local.cost < 0) {
      let lower = Math.min(5, maxPower);
      let upper = local.power;
      for (let i = 0; i < 9 && upper - lower > 0.1; i++) {
        const power = (lower + upper) / 2;
        const cost = evaluateAim({ angle: local.angle, power });
        if (cost < 0) {
          local = { ...local, power, cost };
          upper = power;
        } else {
          lower = power;
        }
        if (i % 4 === 3) yield;
      }
    }
    if (compare(local, best) < 0) best = local;
  }

  const err = profile;
  const scale = Math.pow(err.decay, opts.attempt);
  const launch = {
    angle: normalizeAngle(best.angle + gaussian(rng) * err.angle * scale),
    power: fixedPower ?? clampPower(best.power + gaussian(rng) * err.power * scale, maxPower),
  };
  reportDecision(best, launch);
  return launch;
}

/** How far apart two lines must point to be refined as two (degrees). */
const DISTINCT_LINES = 8;

/** The first `count` of the sorted candidates whose lines point apart from those taken before them. */
function distinctLines<T extends Aim>(sorted: readonly T[], count: number): T[] {
  const taken: T[] = [];
  for (const c of sorted) {
    if (taken.length === count) break;
    if (taken.every((t) => Math.abs(((c.angle - t.angle + 540) % 360) - 180) >= DISTINCT_LINES)) taken.push(c);
  }
  return taken;
}

function clampPower(p: number, max: number): number {
  return Math.min(max, Math.max(5, p));
}
