import type { StyleKind } from '../sim/physics';
import { scoreChallengeHit } from '../sim/scoring';
import { AIM, COLORS, HORIZON, SCORING, SUDDEN_DEATH, type KillSource, type SuddenDeathKind } from '../sim/config';
import { t } from '../platform/i18n';
import { type VolleyShot } from '../sim/volley';
import { createRng, pick } from '../sim/rng';
import { Match, type MatchSnapshot, type RoundTitle } from './match';
import { swingTowards } from './cpu-desk';
import type { ReplayTurn } from './replay';

export interface ClassicSnapshot extends MatchSnapshot {
  teamCursor: number;
  memberCursor: number[];
  /** Simultaneous shots: seconds left to aim. */
  planClock: number;
  /** The passes the round has had, and the ships that have fired in the one under way. */
  passes?: number;
  fired?: number[];
  /** Sudden death: this round's kind of it, and whether it (not a player) has decided the round. */
  suddenDeathKind?: SuddenDeathKind;
  environmentDecided?: boolean;
  freeFireAnnounced?: boolean;
}

/**
 * The original game, extended to any number of ships: players take turns, one shot each.
 * A hit ship is out; the round ends when one ship — or one team — is left.
 */
export class ClassicMatch extends Match {
  readonly mode: 'classic' | 'solar' = 'classic';

  snapshot(): ClassicSnapshot {
    return {
      ...this.baseSnapshot(),
      teamCursor: this.teamCursor,
      memberCursor: this.memberCursor,
      planClock: this.planClock,
      passes: this.passes,
      fired: [...this.fired],
      suddenDeathKind: this.suddenDeathKind,
      environmentDecided: this.environmentDecided,
      freeFireAnnounced: this.freeFireAnnounced,
    };
  }

  restoreSnapshot(snapshot: ClassicSnapshot): void {
    if (!this.restoreBase(snapshot)) return;
    this.teamCursor = snapshot.teamCursor;
    this.memberCursor = [...snapshot.memberCursor];
    this.planClock = snapshot.planClock;
    this.passes = snapshot.passes ?? 0;
    this.fired = new Set(snapshot.fired ?? []);
    this.suddenDeathKind = snapshot.suddenDeathKind ?? this.suddenDeathKinds[0];
    this.environmentDecided = snapshot.environmentDecided ?? false;
    this.freeFireAnnounced = snapshot.freeFireAnnounced ?? false;
  }

  /** Team mode: which team shoots next, and per team the member who shot last. */
  private teamCursor = 0;
  private memberCursor: number[] = [];

  // Simultaneous shots: everybody aims (the humans one after another at a shared keyboard, online all at once), then all fire.
  private planClock: number = HORIZON.SHOT_CLOCK;
  private queue: number[] = [];
  private salvoNo = 0;

  /** The ships that have fired in the pass under way, and the passes the round has had (a pass: every ship still in has shot). */
  private fired = new Set<number>();
  protected passes = 0;
  /** Sudden death: the kind this round gets (drawn from the round's seed), and whether it, not a player, decided the round. */
  protected suddenDeathKind: SuddenDeathKind = 'gravity';
  protected environmentDecided = false;

  /** The kinds of sudden death a round of this mode draws from. */
  protected get suddenDeathKinds(): readonly SuddenDeathKind[] {
    return ['gravity'];
  }

  /** How many passes into sudden death the round is (1 the pass it sets in), or 0 before then or without the rule. */
  protected get suddenDeathStep(): number {
    return this.settings.suddenDeath ? Math.max(0, this.passes - SUDDEN_DEATH.START_PASS + 1) : 0;
  }

  /** Passes left before sudden death sets in (0 once it has), or null when the room plays without it. */
  get suddenDeathIn(): number | null {
    if (!this.settings.suddenDeath) return null;
    return Math.max(0, SUDDEN_DEATH.START_PASS - this.passes);
  }

  get salvo(): boolean {
    // Fusion needs shots in the air together: it flies every turn as a salvo.
    return this.settings.simultaneousShots || this.settings.anomalies.includes('fusion');
  }

  /** Online salvos have no turns: everyone who hasn't locked in may aim. */
  canAim(id: number): boolean {
    if (this.replaying) return false;
    if (!(this.salvo && this.simultaneous)) return super.canAim(id);
    const p = this.players[id];
    return this.phase === 'aiming' && !!p && p.alive && !p.away && !p.cpu && !p.locked;
  }

  get shotClock(): number | null {
    if (!this.salvo || this.phase !== 'aiming') return null;
    const aiming = this.simultaneous ? this.players.some((p) => this.canAim(p.id)) : this.isHumanTurn;
    return aiming ? Math.max(0, this.planClock) : null;
  }

  protected get stylePays(): boolean {
    return this.settings.styleBonuses;
  }

  protected get survivorBonus(): number {
    // In a duel the survivor is simply the one who scored the hit — no extra bonus there.
    return this.players.length > 2 ? SCORING.SURVIVOR : 0;
  }

  protected beginRound(): void {
    this.fired.clear();
    this.passes = 0;
    this.environmentDecided = false;
    // Its own stream, so the draw never changes what the world's generator, the storm or the twists draw.
    this.suddenDeathKind = pick(createRng(this.worldSeed ^ SUDDEN_DEATH.SALT), this.suddenDeathKinds);
    if (this.salvo) {
      this.salvoNo = 0;
      return this.startPlanning();
    }
    // Rotate who opens each round.
    if (this.teamMode) {
      this.teamCursor = (this.round - 1) % this.teamMode;
      this.memberCursor = new Array(this.teamMode).fill(-1);
      this.giveTeamTurn();
    } else {
      this.giveTurn((this.round - 1) % this.players.length);
    }
  }

  commit(): void {
    if (this.skipReveal()) return;
    // The fire key during a flight: an armed splitter forks the shot.
    if (this.phase === 'flying') {
      this.splitInFlight(this.viewer ?? this.current);
      return;
    }
    // While a ship aims a teleport or a black hole, fire places it; the placement spends its shot, so it shoots nothing after.
    const by = this.viewer ?? this.current;
    if (this.placingFor(by)) {
      if (this.confirmPlacement(by)) this.spend(by);
      return;
    }
    if (!this.isHumanTurn) return;
    if (this.salvo || !this.betWindowDone) this.lock(this.current);
    else this.fire();
  }

  adjustPlayer(id: number, dAngle: number, dPower: number): void {
    if (!this.canAim(id)) return;
    const player = this.players[id];
    this.setPlayerAim(id, player.angle + dAngle, player.power + dPower);
  }

  setPlayerAim(id: number, angle: number, power: number): void {
    if (!this.canAim(id)) return;
    const player = this.players[id];
    player.angle = ((angle % 360) + 360) % 360;
    if (!this.settings.fixedPower) player.power = Math.min(this.settings.maxPower, Math.max(AIM.MIN_POWER, power));
  }

  commitPlayer(id: number): void {
    this.commitSeat(id, () => this.canAim(id));
  }

  /**
   * Fires the aim that is set on a seat of this match, a CPU's included: the same as `commitPlayer(id)` for a seat on turn in the aiming
   * phase, except that the seat need not be a person, and nothing about it (`cpu` included) is touched. A subclass that plans a CPU's
   * shot by itself sets `angle` and `power` on the player and calls this to fire them. It does nothing for a seat that is not on turn
   * (in a simultaneous salvo: that has locked in, is out or away), while the round's announcement is up (it ends it instead) or in a replay,
   * and in a flight it forks an armed splitter, as the fire key does. A placement, the bet window and the salvo's lock go the usual way.
   * `canAim` is not asked, so overriding it changes nothing here; human input still goes through `canAim` alone.
   */
  protected fireFor(id: number): void {
    this.commitSeat(id, () => this.onTurn(id));
  }

  /** `canAim` without "a person": whether this seat is the one that may shoot now. */
  private onTurn(id: number): boolean {
    const p = this.players[id];
    if (this.replaying || this.phase !== 'aiming' || this.revealing || !p || p.locked) return false;
    if (this.salvo && this.simultaneous) return p.alive && !p.away;
    return this.current === id;
  }

  /** What `commitPlayer` and `fireFor` share; `may` is the caller's own question whether this seat may shoot now, asked after the announcement and the flight are dealt with. */
  private commitSeat(id: number, may: () => boolean): void {
    if (this.skipReveal()) return;
    // The fire key during a flight: an armed splitter forks the shot.
    if (this.phase === 'flying') {
      this.splitInFlight(id);
      return;
    }
    if (!may()) return;
    // While a ship aims a teleport or a black hole, fire places it; the placement spends its shot, so it shoots nothing after.
    if (this.placingFor(id)) {
      if (this.confirmPlacement(id)) this.spend(id);
      return;
    }
    if (this.salvo || !this.betWindowDone) this.lock(id);
    else this.fire();
  }

  /** The ship spent its shot on a teleport: it fires nothing, and the turn moves on. */
  private spend(id: number): void {
    this.players[id].passed = true;
    this.lock(id);
  }

  // ————————————————————————————— Simultaneous shots —————————————————————————————

  private startPlanning(): void {
    this.salvoNo++;
    const alive = this.alive;
    for (const p of alive) {
      p.locked = false;
      p.passed = false;
    }
    // Rotate who aims first so nobody always waits last.
    const start = (this.round + this.salvoNo) % alive.length;
    const order = [...alive.slice(start), ...alive.slice(0, start)];
    this.queue = this.simultaneous ? [] : order.filter((p) => !p.cpu).map((p) => p.id);
    this.cpu.clear();
    this.setPhase('aiming');
    if (this.simultaneous) {
      this.current = -1;
      this.planClock = HORIZON.SIMULTANEOUS_CLOCK;
    } else {
      this.nextHuman();
    }
  }

  private nextHuman(): void {
    this.current = this.queue.shift() ?? -1;
    this.planClock = HORIZON.SHOT_CLOCK;
    if (this.current >= 0) this.emit({ type: 'turn', player: this.current });
  }

  private lock(id: number): void {
    this.players[id].locked = true;
    this.emit({ type: 'lock', player: id });
    if (this.salvo && !this.simultaneous) this.nextHuman();
  }

  private updatePlanning(dt: number): void {
    const cpus = this.alive.filter((p) => p.cpu && !p.locked);
    if (cpus.length) {
      // All CPUs think in parallel while the humans aim.
      this.cpu.run(cpus.map((p) => p.id), 8, 0.8);
      for (const p of cpus) {
        const job = this.cpu.job(p.id);
        if (this.cpu.rescueIfBlind(p, job)) continue;
        const place = this.cpu.placementAim(p);
        if (place && !job?.placeFailed && this.phaseTime >= 0.5) {
          // It lays the placement once its aim is on the spot; the placement spends its shot, so it fires nothing.
          if (!swingTowards(p, place, dt, 2)) continue;
          if (this.placeForCpu(p.id)) {
            p.passed = true;
            p.locked = true;
            this.emit({ type: 'lock', player: p.id });
            continue;
          }
          // Nowhere to lay it this volley: it keeps the power-up and aims a shot instead.
          if (job) job.placeFailed = true;
        }
        if (!job?.target || this.phaseTime < 0.5) continue;
        if (swingTowards(p, job.target, dt, 2)) {
          job.settle += dt;
          if (job.settle > 0.2) {
            p.locked = true;
            this.emit({ type: 'lock', player: p.id });
          }
        }
      }
    }
    if (this.simultaneous) {
      const waiting = this.alive.filter((p) => !p.cpu && !p.locked);
      if (waiting.length) {
        this.planClock -= dt;
        if (this.planClock <= 0) for (const p of waiting) this.lock(p.id);
      }
    } else if (this.current >= 0) {
      this.planClock -= dt;
      if (this.planClock <= 0) this.commit();
    }
    // With every ship still in off the field (their people away), the volley waits for them rather than flying empty.
    if (this.alive.length && this.alive.every((p) => p.locked) && this.phaseTime > 0.6 && this.betWindowDone) this.launchVolley();
  }

  protected playTurn(turn: ReplayTurn): void {
    if (this.salvo) {
      if (this.replay.stage(turn, this.alive)) this.launchVolley();
      return;
    }
    // One ship's turn: the recording has a shot of theirs or none.
    const p = this.players[this.current];
    if (turn.shots.some((shot) => shot.player !== p.id)) {
      this.replayState = 'drifted';
      return;
    }
    if (this.replay.stage(turn, [p])) this.fire();
  }

  private launchVolley(): void {
    this.makeHeldPlacements();
    const aims = this.alive.filter((p) => !p.passed).flatMap((p) => this.aimsFor(p));
    for (const p of this.alive) if (!p.passed) p.shots++;
    this.notice = { text: t('notice.volley'), color: COLORS.bone, at: this.clock };
    this.emit({ type: 'volley' });
    this.launch(aims, true);
  }

  private fire(): void {
    const p = this.players[this.current];
    p.locked = false;
    // A ship that spent its shot on a teleport fires nothing; the turn still moves on.
    const aims = p.passed ? [] : this.aimsFor(p);
    if (!p.passed) p.shots++;
    p.passed = false;
    // Trick shots are always tracked (the scorecard counts them); they only pay points when the option is on.
    this.launch(aims, true);
  }

  protected updatePhase(dt: number): void {
    if (this.phase !== 'aiming') return;
    if (this.salvo) return this.updatePlanning(dt);
    if (this.current < 0) return;
    const p = this.players[this.current];
    if (p.locked) {
      if (this.betWindowDone) this.fire();
      return;
    }
    if (!p.cpu) return;
    this.cpu.run([p.id], 6, 1);
    const job = this.cpu.job(p.id);
    if (this.cpu.rescueIfBlind(p, job)) return;
    const place = this.cpu.placementAim(p);
    if (place && !job?.placeFailed && this.phaseTime >= 0.7) {
      // It lays the placement once its aim is on the spot; the placement spends its shot, so the turn moves on.
      if (!swingTowards(p, place, dt)) return;
      if (this.placeForCpu(p.id)) {
        this.spend(p.id);
        return;
      }
      // Nowhere to lay it this turn: it keeps the power-up and shoots instead.
      if (job) job.placeFailed = true;
    }
    if (!job?.target || this.phaseTime < 0.7) return;
    if (swingTowards(p, job.target, dt)) {
      job.settle += dt;
      if (job.settle > 0.35) this.fire();
    }
  }

  protected afterVolley(): void {
    if (this.decided) return this.endRound();
    this.checkFreeFire();
    if (this.passOver() && this.endPass()) return;
    this.nextTurn();
  }

  /** Whether this volley finished a pass: everybody still in has had a shot (with simultaneous shots, every volley does). */
  private passOver(): boolean {
    if (this.salvo) for (const p of this.alive) this.fired.add(p.id);
    else this.fired.add(this.current);
    if (this.alive.some((p) => !this.fired.has(p.id))) return false;
    this.fired.clear();
    this.passes++;
    return true;
  }

  /**
   * A pass is over. True when the mode moves the round on by itself (a Solar System turns first, a finale plays).
   * Sudden death is announced as it sets in, steps up every pass, and after its last pass plays its finale, if its kind has one.
   */
  protected endPass(): boolean {
    const step = this.suddenDeathStep;
    if (!step) return false;
    if (step === 1) this.announceSuddenDeath();
    this.suddenDeathPass(step);
    return step === SUDDEN_DEATH.FINALE_STEP && this.finale();
  }

  private announceSuddenDeath(): void {
    this.notice = { text: t(`notice.${this.suddenDeathKind}`), color: COLORS.danger, at: this.clock };
    this.emit({ type: 'suddenDeath', kind: this.suddenDeathKind });
  }

  /** Sudden death's `step`th pass is over: it grows stronger. */
  protected suddenDeathPass(step: number): void {
    if (this.suddenDeathKind === 'gravity') this.tightenPull(step);
  }

  /** Sudden death's last pass is over. True when a finale plays that ends the round; the gravity well has none. */
  protected finale(): boolean {
    return false;
  }

  /** Sudden death took the ship, not a player: no points either way, and if that decides the round, nobody wins it. */
  protected takeShip(id: number, source: KillSource): void {
    this.players[id].alive = false;
    this.world.ships[id].alive = false;
    if (this.decided) this.environmentDecided = true;
    this.recordKill({ killer: null, victim: id, points: 0, self: false, friendly: false, source, combo: [], multiplier: 1, shots: 0, power: 0, at: this.clock });
  }

  protected get noWinner(): boolean {
    return this.environmentDecided;
  }

  /** Whether sudden death, not a player, has decided the round (the HUD then says nobody wins it). */
  get decidedBySuddenDeath(): boolean {
    return this.environmentDecided;
  }

  /** The next turn, or the next volley's aiming. */
  protected nextTurn(): void {
    if (this.salvo) return this.startPlanning();
    if (this.teamMode) this.giveTeamTurn();
    else this.giveTurn(this.current + 1);
  }

  /** Sudden death: every ship pulls its enemies' shots in, a little harder each pass, up to a limit. */
  private tightenPull(step: number): void {
    const pull = Math.min(step, SUDDEN_DEATH.PULL_STEPS) * SUDDEN_DEATH.PULL_STEP;
    for (const p of this.players) {
      const ship = this.world.ships[p.id];
      ship.pull = pull;
      ship.team = p.team;
    }
  }

  /** Dev and tests: ends the pass under way as if every ship still in had fired, `passes` passes into the round. */
  debugEndPass(passes = this.passes + 1): void {
    this.passes = passes - 1;
    for (const p of this.alive) this.fired.add(p.id);
    this.afterVolley();
  }

  protected passTurnOf(id: number): void {
    // A salvo waits for the ships still in; the one that left (or is away) is not among them.
    if (this.salvo) super.passTurnOf(id);
    else if (this.current === id) this.afterVolley();
  }

  protected giveTurnBackTo(id: number): void {
    if (this.salvo) super.giveTurnBackTo(id);
    // The turn was waiting with somebody else who dropped out (nobody on the field could take it): whoever is back takes it.
    else if (this.players[this.current]?.away) this.takeTurn(id);
  }

  protected volleyQueue(): number[] | null {
    return this.salvo && !this.simultaneous ? this.queue : null;
  }

  protected nextInQueue(): void {
    this.nextHuman();
  }

  /**
   * Free for all: hand the turn to the next living player starting at `from`, passing over those who
   * dropped out. When nobody else is there to shoot, the turn waits with one of them.
   */
  private giveTurn(from: number): void {
    const n = this.players.length;
    for (const passOver of [true, false]) {
      for (let i = 0; i < n; i++) {
        const id = (from + i) % n;
        const p = this.players[id];
        if (p.alive && !(passOver && p.away)) return this.setTurn(id);
      }
    }
  }

  /**
   * Team mode: teams take turns (a small team shoots as often as a big one), and within a
   * team the living members rotate.
   */
  private giveTeamTurn(): void {
    // As in a free for all: those who dropped out are passed over while anybody else can shoot.
    for (const passOver of [true, false]) {
      for (let k = 0; k < this.teamMode; k++) {
        const team = (this.teamCursor + k) % this.teamMode;
        const members = this.players.filter((p) => p.team === team);
        for (let i = 1; i <= members.length; i++) {
          const idx = (this.memberCursor[team] + i) % members.length;
          if (!members[idx].alive || (passOver && members[idx].away)) continue;
          return this.takeTurn(members[idx].id);
        }
      }
    }
  }

  /** This ship takes the turn; in team mode its team and its place in the team are where the rotation goes on from. */
  private takeTurn(id: number): void {
    const team = this.players[id].team;
    if (this.teamMode && team !== null) {
      this.memberCursor[team] = this.players.filter((p) => p.team === team).findIndex((p) => p.id === id);
      this.teamCursor = (team + 1) % this.teamMode;
    }
    this.setTurn(id);
  }

  private setTurn(id: number): void {
    this.players[id].locked = false;
    this.current = id;
    this.setPhase('aiming');
    this.emit({ type: 'turn', player: id });
  }

  protected killPoints(vs: VolleyShot): { points: number; combo: StyleKind[]; multiplier: number } {
    const shooter = this.players[vs.owner];
    const combo = this.settings.styleBonuses ? (vs.shot.style ?? []).map((e) => e.kind) : [];
    const { points, multiplier } = scoreChallengeHit(shooter.shots, vs.shot.power, this.settings.fixedPower, combo);
    return { points, combo, multiplier };
  }

  protected roundTitle(survivor: number | null): RoundTitle {
    // Only a volley can take every ship down at once.
    if (survivor === null) return 'noneLeft';
    return this.lastKill?.self ? 'selfHit' : 'hit';
  }
}
