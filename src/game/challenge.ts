import { buildSector, rankOf, sectorRules, type Challenge, type DailyShot, type Sector, type SectorSpec, type ThemeId } from '../sim/challenge';
import { AIM, CHALLENGE, FIELD, MAYHEM } from '../sim/config';
import { cloneWorld, normalizeAngle, planetDurability, type ShotRules, type StyleKind } from '../sim/physics';
import type { Settings } from '../data/settings';
import { thinTrail } from '../data/stats';
import { t } from '../platform/i18n';
import type { AnyPowerUp } from '../sim/powerups';
import type { VolleyAim, VolleyShot } from '../sim/volley';
import { CLEAR_TARGETS, type Objective } from './objective';
import { Match, newPlayer, type KillRecord, type MatchOptions, type RoundTitle } from './match';
import type { ReplayTurn } from './replay';

export interface ShotLog {
  kind: 'hit' | 'miss' | 'self';
  /** Points of this shot (negative for a self-hit). */
  points: number;
  combo: StyleKind[];
  multiplier: number;
}

export interface SectorResult {
  index: number;
  targets: number;
  /** Shots the sector allowed. */
  budget: number;
  cleared: boolean;
  shots: ShotLog[];
  /** Everything the sector paid, clear bonus included. */
  points: number;
  bonus: number;
}

/** Everything the result screen, the share text and the highscore store need. */
export interface ChallengeResult {
  dateKey: string;
  number: number;
  theme: ThemeId;
  total: number;
  /** 0 … 5, see `CHALLENGE.RANKS`. */
  rank: number;
  sectors: SectorResult[];
}

/** The words a run has for its rounds (`ChallengeMatch.roundNames`). */
export interface RoundNames {
  /** A round by its number (from 1), in the top block and on the pause page: "Wave 3". */
  label?(n: number): string;
  /** The title of the banner after a cleared round. */
  cleared?: string;
  /** The bonus of a round, in that banner: "wave bonus +500". */
  bonus?(n: number): string;
  /** The key hint under that banner: "Next wave". */
  next?: string;
  /** The line of the result card: "Waves cleared: 4". */
  count?(n: number): string;
}

/**
 * The daily challenge: one human, a handful of stationary target drones, a limited number of shots,
 * sector after sector. Nothing here is random — the sectors come from the date — so the score is a
 * pure function of how well you shoot.
 */
export class ChallengeMatch extends Match {
  readonly mode = 'challenge';
  spec!: SectorSpec;
  /** Shots left in this sector. */
  shotsLeft = 0;
  /** Sector results so far (one per finished sector). */
  results: SectorResult[] = [];
  /** The shot of this run that paid the most: it goes along when the run is posted. Null until something is hit. */
  bestShot: DailyShot | null = null;

  /** What the sectors ask of the player; a run of another kind sets its own. */
  protected objective: Objective = CLEAR_TARGETS;
  /**
   * Whether this run is a result of the daily challenge: the end screen is the daily's card, the score is recorded as
   * the day's run and may go up to its board. A run of another kind sets it to false.
   */
  reportsAsDaily = true;
  /** The objective ended the run before the sectors did. */
  private runOver = false;
  /** The power-ups the pilot has yet to be handed in this sector, in order. */
  private stock: AnyPowerUp[] = [];

  private user: Settings;
  private readonly sectors = new Map<number, Sector>();
  /** Shots spent since the last target went down — the shot factor of the next hit. */
  protected attempt = 0;
  private log: ShotLog[] = [];
  private volleyKill: KillRecord | null = null;
  /** The shot in the air, as it was fired. */
  private fired: Omit<DailyShot, 'points' | 'trail'> | null = null;

  constructor(
    settings: Settings,
    readonly challenge: Challenge,
    options: MatchOptions = {},
  ) {
    super(settings, options);
    this.user = settings;
  }

  get rules(): ShotRules {
    const rules = sectorRules(this.spec);
    // The daily is flown by everybody under the same physics: it never feels a mechanic from outside the game.
    if (this.extraMechanics && !this.reportsAsDaily) rules.extra = true;
    return rules;
  }

  protected get survivorBonus(): number {
    return 0;
  }

  /** Your own ship. */
  get pilot() {
    return this.players[0];
  }

  /** Targets still standing. */
  get targetsLeft(): number {
    return this.players.filter((p) => p.target && p.alive).length;
  }

  get targetsTotal(): number {
    return this.players.filter((p) => p.target).length;
  }

  get total(): number {
    return this.pilot.score;
  }

  result(): ChallengeResult {
    const { dateKey, number, theme } = this.challenge;
    return { dateKey, number, theme, total: this.total, rank: rankOf(this.total, this.challenge), sectors: this.results };
  }

  /** The rounds before the first one this match plays. */
  protected get roundsBefore(): number {
    return 0;
  }

  /** A challenge is played again on its own sectors, never on new worlds. */
  rematch(): void {
    this.newMatch();
  }

  newMatch(): void {
    this.round = this.roundsBefore;
    this.clock = 0;
    this.killFeed = [];
    this.results = [];
    this.bestShot = null;
    this.totalRounds = this.sectorCount();
    this.runOver = false;
    // A daily is flown again on the same sectors; any other run asks for its worlds anew.
    if (!this.reportsAsDaily) this.sectors.clear();
    this.teamMode = 0;
    this.startRound();
  }

  startRound(): void {
    this.killcam.reset();
    this.round++;
    const sector = this.sector(this.round - 1);
    this.spec = sector.spec;
    this.worldSeed = this.spec.seed;
    this.world = cloneWorld(sector.world);
    const carried = this.players[0]?.score ?? 0;
    // A retry starts from zero, not from the last run's score.
    const score = this.round === 1 ? 0 : carried;
    this.players = this.world.ships.map((_, id) => newPlayer(id, id, id === 0 ? 'human' : 'easy', null, id > 0));
    this.pilot.score = score;
    this.settings = this.effectiveSettings();
    this.hiddenPlanets = this.spec.invisible;
    this.trails = [];
    this.volley = null;
    this.summary = null;
    this.lastKill = null;
    this.volleyKill = null;
    this.shotsLeft = this.spec.shots;
    this.attempt = 0;
    this.log = [];
    if (this.powerUps) {
      this.power.startRound();
      this.stock = [...this.loadout(this.spec)];
      this.restock();
    }
    const ship = this.world.ships[0];
    this.pilot.angle = normalizeAngle(Math.round((Math.atan2(ship.y - FIELD.height / 2, FIELD.width / 2 - ship.x) * 180) / Math.PI));
    this.pilot.power = this.settings.fixedPower ? AIM.FIXED_POWER : AIM.DEFAULT_POWER;
    const hasAnomalies = (this.spec.anomalies?.length ?? 0) > 0;
    this.anomalyAlert = hasAnomalies && !this.replaying;
    if (this.anomalyAlert) {
      this.revealEnd = this.clock + MAYHEM.REVEAL_TIME;
      this.revealHeld = true;
    } else {
      this.revealEnd = 0;
      this.revealHeld = false;
    }
    this.emit({ type: 'round' });
    this.beginRound();
  }

  applySettings(settings: Settings): void {
    this.user = { ...this.user, contours: settings.contours };
    this.settings = this.effectiveSettings();
  }

  /** The sector's own rules win over whatever the player has set up for free play. */
  private effectiveSettings(): Settings {
    return { ...this.user, maxPower: AIM.MAX_POWER, fixedPower: this.spec.fixedPower, edges: this.spec.loop ? 'loop' : this.spec.bounce ? 'wall' : 'void', invisiblePlanets: this.spec.invisible, anomalies: [...(this.spec.anomalies ?? [])] };
  }

  /**
   * Whether the pilot holds power-ups in this run. They are not found on the field but handed out by `loadout`: one at
   * a time, the next as soon as the pilot's hands are empty. A run that is off (the default) is as it was.
   */
  protected get usesPowerUps(): boolean {
    return false;
  }

  get powerUps(): boolean {
    return this.usesPowerUps;
  }

  /** The pilot's power-ups come from `loadout`, never from the field. */
  protected get laysPickups(): boolean {
    return false;
  }

  /** The power-ups a sector hands the pilot, in the order they are used. Only asked when the run uses power-ups. */
  protected loadout(_spec: SectorSpec): AnyPowerUp[] {
    return [];
  }

  /** Puts the next power-up of the stock in the pilot's hand, when it holds none. */
  private restock(): void {
    const p = this.pilot;
    if (!this.powerUps || p.powerUp || !this.stock.length) return;
    p.powerUp = this.stock.shift()!;
    // A splitter needs no key: its fire press comes mid-flight.
    p.armed = p.powerUp === 'splitter';
  }

  /** How many sectors the run has; 0 for one that goes on until the objective ends it. */
  protected sectorCount(): number {
    return this.challenge.sectors.length;
  }

  get isLastRound(): boolean {
    return this.runOver || super.isLastRound;
  }

  /** What the field's heading and the pause menu call this run: its title, and a line under it. */
  heading(): { title: string; subtitle: string } {
    return { title: t('daily.hud.label', { n: this.challenge.number }), subtitle: t(`daily.theme.${this.challenge.theme}`) };
  }

  /**
   * What this run calls its rounds, for one that does not speak of sectors. Each text is shown as given, in the language in
   * force; one left out is the game's own. Asked whenever a text is drawn, so keep it cheap.
   */
  roundNames(): RoundNames {
    return {};
  }

  /**
   * Where the sectors' worlds come from. A run of another kind overrides this: endless waves, fixed levels, a world
   * somebody laid out by hand. By default a world is built from the challenge's description of the sector.
   */
  protected makeSector(index: number): Sector {
    return buildSector(this.challenge.sectors[index]);
  }

  private sector(index: number): Sector {
    let sector = this.sectors.get(index);
    if (!sector) {
      sector = this.makeSector(index);
      this.sectors.set(index, sector);
    }
    return sector;
  }

  protected beginRound(): void {
    this.current = 0;
    this.setPhase('aiming');
    this.emit({ type: 'turn', player: 0 });
  }

  commit(): void {
    if (this.skipReveal()) return;
    if (this.powerUps) {
      // The fire key during a flight forks an armed splitter's shot.
      if (this.phase === 'flying') {
        this.splitInFlight(0);
        return;
      }
      // While the pilot aims a placement, fire lays it: it costs no shot, and the next power-up is handed out.
      if (this.placingFor(0)) {
        if (this.confirmPlacement(0)) this.restock();
        return;
      }
    }
    if (this.isHumanTurn) this.fire();
  }

  protected fire(): void {
    const p = this.pilot;
    p.shots++;
    this.attempt++;
    this.shotsLeft--;
    this.volleyKill = null;
    this.fired = {
      sector: this.spec.index,
      down: this.players.filter((other) => other.target && !other.alive).map((other) => other.id),
      attempt: this.attempt,
      left: this.shotsLeft,
      angle: p.angle,
      power: p.power,
      ...(this.rules.unstable ? { terrain: this.sector(this.spec.index).world.planets.map((original) => {
        const planet = this.world.planets.find((p) => p.seed === original.seed);
        return planet ? planet.fractures?.length ?? 0 : planetDurability(original);
      }) } : {}),
    };
    // The sector's ammo: plasma bends little and ignores clouds.
    const ammo = this.spec.ammo === 'plasma' ? { plasma: true } : {};
    const aims: VolleyAim[] = this.powerUps
      ? this.aimsFor(p).map((aim) => ({ ...aim, ...ammo }))
      : [{ player: 0, angle: p.angle, power: p.power, ...ammo }];
    this.launch(aims, true);
  }

  protected updatePhase(_dt: number): void {}

  protected killPoints(vs: VolleyShot): { points: number; combo: StyleKind[]; multiplier: number } {
    const kinds = (vs.shot.style ?? []).map((e) => e.kind);
    const { points, multiplier } = this.objective.points({ attempt: this.attempt, power: vs.shot.power, fixedPower: this.settings.fixedPower, kinds });
    return { points, combo: kinds, multiplier };
  }

  protected recordKill(record: KillRecord): void {
    this.volleyKill = record;
    super.recordKill(record);
  }

  protected afterVolley(): void {
    const kill = this.volleyKill;
    this.log.push({
      kind: !kill ? 'miss' : kill.self ? 'self' : 'hit',
      points: kill?.points ?? 0,
      combo: kill?.combo ?? [],
      multiplier: kill?.multiplier ?? 1,
    });
    if (kill && !kill.self) {
      this.attempt = 0;
      if (kill.points > (this.bestShot?.points ?? 0)) this.noteBest(kill.points);
    }

    const verdict = this.objective.verdict({ targetsLeft: this.targetsLeft, shotsLeft: this.shotsLeft, selfHit: !!kill?.self });
    if (verdict) return this.finishSector(verdict);
    this.restock();
    this.beginRound();
  }

  private noteBest(points: number): void {
    // A flak cannon's stray missiles fly for the targets' side: the pilot's own path is the last of theirs.
    const flown = [...this.trails].reverse().find((trail) => trail.owner === 0)?.points;
    if (!this.fired || !flown) return;
    const every = Math.ceil(flown.length / 2 / (CHALLENGE.SHOT_TRAIL - 1));
    this.bestShot = { ...this.fired, points, trail: thinTrail(flown, every) };
  }

  private finishSector(title: RoundTitle): void {
    if (this.objective.endsRun(title)) this.runOver = true;
    const cleared = title === 'cleared';
    const bonus = this.objective.bonus(title);
    this.pilot.score += bonus;
    this.results.push({
      index: this.spec.index,
      targets: this.targetsTotal,
      budget: this.spec.shots,
      cleared,
      shots: this.log,
      points: this.log.reduce((sum, s) => sum + s.points, 0) + bonus,
      bonus,
    });
    this.summary = { title, survivor: null, team: null, bonus, lastKill: this.lastKill };
    this.current = -1;
    this.setPhase('roundOver');
    this.emit({ type: 'roundEnd' });
  }

  protected roundTitle(): RoundTitle {
    return 'cleared';
  }
}

/** The shot of a day flown again on the full field: its sector as it stood, the shot, and no more. */
export class ShotReplay extends ChallengeMatch {
  /** When the shot hit, in phase time. Null until it does. */
  private landedAt: number | null = null;
  private holdSkipped = false;

  constructor(
    settings: Settings,
    challenge: Challenge,
    readonly shot: DailyShot & { name: string },
  ) {
    const { sector, angle, power } = shot;
    super(settings, challenge, { script: { turns: [{ round: sector + 1, turn: 1, placements: [], shots: [{ player: 0, angle, power, rider: null, splitAt: null }] }] } });
  }

  protected get roundsBefore(): number {
    return this.shot.sector;
  }

  protected beginRound(): void {
    this.landedAt = null;
    this.holdSkipped = false;
    for (const id of this.shot.down) {
      if (!this.players[id]?.target) continue;
      this.players[id].alive = false;
      this.world.ships[id].alive = false;
    }
    const terrain = this.shot.terrain;
    if (this.rules.unstable && terrain) {
      this.world.planets = this.world.planets.filter((planet, index) => {
        const hits = terrain[index] ?? 0;
        if (hits >= planetDurability(planet)) {
          for (const defense of this.world.defenses) if (defense.planet === planet.seed) defense.wrecked = true;
          return false;
        }
        if (hits) planet.fractures = Array(hits).fill(0);
        return true;
      });
      this.world.version++;
    }
    // The hit pays what it paid: the shot's factor comes from the shots before it.
    this.attempt = this.shot.attempt - 1;
    this.shotsLeft = this.shot.left + 1;
    this.pilot.angle = this.shot.angle;
    this.pilot.power = this.shot.power;
    super.beginRound();
  }

  protected playTurn(turn: ReplayTurn): void {
    if (this.replay.stage(turn, [this.pilot])) this.fire();
  }

  protected recordKill(record: KillRecord): void {
    this.landedAt = this.phaseTime;
    super.recordKill(record);
  }

  /** The end card waits for the hit's moment, which stray missiles may already have used up; a miss gets it once the flight has ended. */
  protected get afterVolleyDelay(): number {
    if (this.holdSkipped) return 0;
    return CHALLENGE.SHOT_LINGER - (this.landedAt === null ? 0 : this.flightDoneAt! - this.landedAt);
  }

  skipHold(): boolean {
    if (this.phase !== 'flying' || this.flightDoneAt === null) return false;
    this.holdSkipped = true;
    return true;
  }

  /** One shot is all there is. */
  protected afterVolley(): void {
    this.current = -1;
    this.setPhase('gameOver');
    this.emit({ type: 'gameOver' });
  }
}
