import { planShot, type Aim, type CpuDecision } from '../sim/ai';
import { cpuBase } from '../sim/cpu-levels';
import { createRng, type Rng } from '../sim/rng';
import { normalizeAngle, simulateShot, type ShotGate, type ShotRules, type World } from '../sim/physics';
import { cpuIgnores, cpuPlanOf, isExtraPowerUp, POWER_UP, type CpuPowerUpContext, type Pickup, type PowerUpCpu } from '../sim/powerups';
import { startPower, type Settings } from '../data/settings';
import { cpuPlacementAim } from './cpu-placement';
import type { CpuDecisionReport, CpuJob, MatchOptions, Mode, PlayerState } from './match-types';

/** What the desk reads of the match whose CPUs it thinks for. */
export interface CpuDeskDeps {
  world(): World;
  players(): PlayerState[];
  rules(): ShotRules;
  settings(): Settings;
  friendsOf(id: number): number[];
  /** The ships a CPU's shot passes through for now (the neighbour grace period). */
  sparedFor(id: number): number[];
  pickups(): Pickup[];
  powerUps(): boolean;
  /** A CPU's teleport: false when it cannot jump now. */
  teleport(id: number): boolean;
  options(): Pick<MatchOptions, 'deterministicCpu' | 'onCpuDecision'>;
  matchSeed(): number;
  mode(): Mode;
  round(): number;
  /** Who this CPU holds a grudge against (the kill ledger knows), or null. */
  grudgeOf(id: number): number | null;
  /** What a kill of each ship pays this CPU beyond a plain hit, in points, by seat (the kill ledger knows). */
  targetValues(id: number): number[];
}

/** Swing a CPU's ship towards its chosen aim like a player would. True once it's there. */
export function swingTowards(p: PlayerState, target: Aim, dt: number, speed = 1): boolean {
  const dA = ((target.angle - p.angle + 540) % 360) - 180;
  const dP = target.power - p.power;
  const stepA = 140 * speed * dt;
  const stepP = 70 * speed * dt;
  const doneA = Math.abs(dA) <= stepA;
  const doneP = Math.abs(dP) <= stepP;
  p.angle = normalizeAngle(doneA ? target.angle : p.angle + Math.sign(dA) * stepA);
  p.power = doneP ? target.power : p.power + Math.sign(dP) * stepP;
  return doneA && doneP;
}

/**
 * The thinking of the CPUs of a match: a planner per CPU on turn, run a little each frame, the grudges they hold, and the one rescue
 * a CPU that found no hitting shot tries. The modes decide when a CPU thinks and what it does with the aim it settles on.
 */
export class CpuDesk {
  private readonly jobs = new Map<number, CpuJob>();
  private readonly rngs = new Map<number, Rng>();
  /** The plain plan of a CPU that armed a power-up of an extension and planned again: what it falls back on when the plan with the rider is worse. */
  private readonly plain = new Map<number, { target: Aim; blind: boolean }>();
  /** The CPU that had the last planning step, or -1: the next frame goes on with the one after it. */
  private lastStepped = -1;

  constructor(private readonly deps: CpuDeskDeps) {}

  /** A new match: the planners start from their seeds again. */
  newMatch(): void {
    this.rngs.clear();
    this.plain.clear();
    this.lastStepped = -1;
  }

  /** A new round: nobody is planning yet. */
  startRound(): void {
    this.jobs.clear();
    this.plain.clear();
    this.lastStepped = -1;
  }

  /** Whatever the CPUs were working on is no longer what the game asks of them. */
  clear(): void {
    this.jobs.clear();
    this.plain.clear();
    this.lastStepped = -1;
  }

  job(id: number): CpuJob | undefined {
    return this.jobs.get(id);
  }

  private rngFor(id: number): Rng {
    let rng = this.rngs.get(id);
    if (!rng) {
      rng = createRng(this.deps.matchSeed() ^ Math.imul(this.deps.players()[id].seat + 1, 0x9e3779b9));
      this.rngs.set(id, rng);
    }
    return rng;
  }

  /**
   * A CPU that planned and found no hitting shot tries its way out once and plans again: a teleport jumps to a
   * new spot, a plasma shot is armed. Returns true when it did, so the caller leaves this tick to the new plan.
   */
  rescueIfBlind(p: PlayerState, job: CpuJob | undefined): boolean {
    const plan = isExtraPowerUp(p.powerUp) ? cpuPlanOf(p.powerUp) : null;
    if (plan && job?.target) return this.decideRider(p, job, plan);
    if ((p.powerUp !== 'teleport' && p.powerUp !== 'plasma') || !job?.target || !job.blind || job.rescueTried) return false;
    job.rescueTried = true;
    if (p.powerUp === 'plasma') {
      // Armed already: the plan that came up blind was made with it, so there is nothing left to try.
      if (p.armed) return false;
      p.armed = true;
      this.jobs.clear();
      return true;
    }
    return this.deps.teleport(p.id);
  }

  /**
   * A CPU that holds a power-up of an extension with a `cpu` plan has planned its shot without it. Now it asks the power-up whether to
   * arm it; if so it plans again with the rider flown in every candidate, and when that plan comes back worse than the plain one (it
   * found no hit) it takes the plain one back and keeps the power-up. True when it armed and the plan must be made again.
   */
  private decideRider(p: PlayerState, job: CpuJob, plan: PowerUpCpu): boolean {
    const kept = this.plain.get(p.id);
    if (p.armed) {
      // The plan with the rider is made: keep it if it hits, else fall back on the plain one and hold the power-up for a later shot.
      if (kept) {
        this.plain.delete(p.id);
        if (job.blind) {
          p.armed = false;
          job.target = kept.target;
          job.blind = kept.blind;
          job.rescueTried = true;
        }
      }
      return false;
    }
    if (job.rescueTried) return false;
    job.rescueTried = true;
    const context = this.riderContext(p, job);
    if (!(plan.wantsToArm ? plan.wantsToArm(context) : context.plain.blind)) return false;
    this.plain.set(p.id, { target: job.target!, blind: !!job.blind });
    p.armed = true;
    this.jobs.clear();
    return true;
  }

  private riderContext(p: PlayerState, job: CpuJob): CpuPowerUpContext {
    const { deps } = this;
    const world = deps.world();
    const rules = deps.rules();
    const friends = deps.friendsOf(p.id);
    const spared = [...friends, ...deps.sparedFor(p.id)];
    const rider = p.powerUp;
    return {
      world,
      shooter: p.id,
      level: p.cpu ?? 'medium',
      enemies: deps.players().filter((q) => q.alive && q.id !== p.id && !friends.includes(q.id)).map((q) => q.id),
      friends,
      rules,
      plain: { aim: job.searched ?? job.target!, blind: !!job.blind },
      fly: (aim, withRider) => simulateShot(world, p.id, aim.angle, aim.power, rules, spared, [], false, false, withRider ? rider : null),
    };
  }

  /** Where a CPU lays the placement it holds, as an aim (see `cpuPlacementAim`). */
  placementAim(p: PlayerState): Aim | null {
    return cpuPlacementAim(this.deps.world(), this.deps.players(), p, this.deps.friendsOf(p.id));
  }

  /**
   * Think for the given CPU players, in the order of their ids, sharing a per-frame time budget round-robin. The clock is read after each
   * step, so a call overruns its budget by one step at most, however many CPUs there are; the next call goes on with the CPU whose turn
   * is next. With `deterministicCpu` every planner runs to its end within the call.
   */
  run(ids: number[], budgetMs: number, effort: number, lookahead?: number): void {
    const { deps } = this;
    const options = deps.options();
    const world = deps.world();
    const players = deps.players();
    const logDecisions = (typeof process !== 'undefined' && process.env.AI_DECISION_LOGS === '1')
      || import.meta.env?.VITE_AI_DECISION_LOGS === '1';
    for (const id of ids) {
      if (this.jobs.has(id)) continue;
      const p = players[id];
      const settings = deps.settings();
      const friends = [...deps.friendsOf(id), ...deps.sparedFor(id)];
      // Einstein and Hawking (and a level of an extension built on Einstein) hold armor piercing for a cannon: it may wreck one an ordinary shot only meets a missile from.
      if (p.powerUp === 'piercing' && !p.armed && (cpuBase(p.cpu) === 'hard' || cpuBase(p.cpu) === 'hawking') && world.defenses.some((d) => !d.wrecked && !d.protects.includes(id))) p.armed = true;
      const pierce = !!p.armed && p.powerUp === 'piercing';
      const plasma = !!p.armed && p.powerUp === 'plasma';
      // A power-up of an extension the CPU armed: every candidate of the search carries it, so its mechanic acts in the plan as in the shot.
      const rider = p.armed && isExtraPowerUp(p.powerUp) ? p.powerUp : null;
      const decidesRider = isExtraPowerUp(p.powerUp) && cpuPlanOf(p.powerUp) !== null;
      // The pickups a CPU would actually keep (a preview is of no use to it): the planner steers its
      // search through them, so a power-up-hungry level like Einstein collects more.
      const pickups: ShotGate[] = deps.powerUps()
        ? deps.pickups()
            .filter((pickup) => !cpuIgnores(pickup.kind))
            .map((pickup) => ({ x: pickup.x, y: pickup.y, r: POWER_UP.PICKUP_RADIUS }))
        : [];
      const planner = planShot(world, id, {
        rules: deps.rules(),
        level: p.cpu ?? 'medium',
        attempt: p.shots,
        fixedPower: settings.fixedPower ? startPower(settings) : null,
        maxPower: settings.maxPower,
        rng: this.rngFor(id),
        effort,
        lookahead,
        friends,
        pierce,
        plasma,
        rider,
        pickups,
        grudgeTarget: deps.grudgeOf(id),
        targetValues: deps.targetValues(id),
        // A CPU holding a teleport, a plasma shot or a power-up of an extension that decides for itself also wants to know whether it found a hitting shot at all.
        ...(logDecisions || options.onCpuDecision || (deps.powerUps() && (p.powerUp === 'teleport' || p.powerUp === 'plasma' || decidesRider))
          ? {
              onDecision: (decision) => {
                const job = this.jobs.get(id);
                if (job) {
                  // A power-up of an extension is asked about the plan as it ended, after the search refined its candidates: a sweep that found no hit may still end in one.
                  job.blind = decidesRider ? !(decision.searched && decision.searched.cost < 0) : decision.hitCandidates === 0;
                  job.searched = decision.searched ? { angle: decision.searched.angle, power: decision.searched.power } : undefined;
                }
                if (logDecisions || options.onCpuDecision) this.report(id, decision, logDecisions);
              },
            }
          : {}),
      });
      this.jobs.set(id, { planner, target: null, settle: 0 });
    }
    if (options.deterministicCpu) this.finishPlanning(ids);
    else this.planWithin(ids, budgetMs);
  }

  private finishPlanning(ids: number[]): void {
    let busy = true;
    while (busy) {
      busy = false;
      for (const id of ids) {
        const job = this.jobs.get(id);
        if (!job?.planner) continue;
        busy = true;
        this.step(job);
      }
    }
  }

  /** Takes steps in turn until the budget is spent: one at the least, so that a slow device still gets on. */
  private planWithin(ids: number[], budgetMs: number): void {
    const deadline = performance.now() + budgetMs;
    // By id, not by place: `ids` gets shorter as CPUs lock in.
    const first = ids.findIndex((id) => id > this.lastStepped);
    // `passed` counts the CPUs in a row with nothing left to plan: once it is all of them, there is nothing to do.
    for (let i = Math.max(0, first), passed = 0; passed < ids.length; i++) {
      const id = ids[i % ids.length];
      const job = this.jobs.get(id);
      if (!job?.planner) {
        passed++;
        continue;
      }
      passed = 0;
      this.step(job);
      this.lastStepped = id;
      if (performance.now() >= deadline) return;
    }
  }

  private step(job: CpuJob): void {
    const r = job.planner!.next();
    if (r.done) {
      job.target = r.value;
      job.planner = null;
    }
  }

  private report(player: number, decision: CpuDecision, logsEnabled: boolean): void {
    const report: CpuDecisionReport = {
      mode: this.deps.mode(),
      round: this.deps.round(),
      player,
      shot: this.deps.players()[player].shots + 1,
      ...decision,
    };
    this.deps.options().onCpuDecision?.(report);
    if (logsEnabled) console.info('[AI] decision', report);
  }
}
