import { interceptPoints } from '../sim/scoring';
import { AIM, ANOMALY, COLORS, FIELD, fieldSizeFor, fitFieldSize, GRACE, KILLCAM, MAX_TRAILS_PER_PLAYER, MAYHEM, BETS, FANS, PHYSICS, SCORING, TRAIL_FADE } from '../sim/config';
import type { FieldSize } from '../sim/config';
import type { AnyGameMode } from '../sim/modes';
import { seatColor, teamColor } from '../data/palette';
import { t } from '../platform/i18n';
import { applyTwists, MayhemDeck, setsPlanets, type MayhemRound } from './mayhem';
import { normalizeAngle, hasTrickShotSources, type ShotRules, type StyleKind, type World } from '../sim/physics';
import { createRng, randomSeed, type Rng } from '../sim/rng';
import { anomalyRules } from '../sim/anomalies';
import { bump, closestApproach, improve, newStatBook, pathLength, type StatBook } from '../data/stats';
import type { KillcamPlayback } from '../data/roomRules';
import { seatTeamsFor, startPower, type Settings } from '../data/settings';
import { Volley, type VolleyAim, type VolleyEvent, type VolleyShot } from '../sim/volley';
import { type Pickup } from '../sim/powerups';
import { generateWorld } from '../sim/world';
import { ruleObjectGenerators, type ObjectGenerator } from '../sim/objects';
import { ShotLog } from './shotLog';
import { NEAR_MISS_GAP, type BanterCue } from './banter';
import { MAX_SECRET_ANSWERS, type ReplayTurn, type SeatChange, type SeatChangeKind, type SeatChangeWhen, type SecretAnswer } from './replay';
import { Crowd } from './crowd';
import { Killcam } from './killcam';
import { BetBook, stakeOptions, type SettledBet, type StakeOption } from './bets';
import { FanClub, type CallKind } from './fans';
import { PowerUpField } from './powerup-field';
import { DARK_FOUND_RADIUS, DarkMatter } from './dark-matter';
import type { Experiment } from './experiments';
import { KillLedger } from './kill-ledger';
import { extensionBonuses, hasExtraBonuses, isOwnBonus, type BonusContext, type BonusSeat } from './bonuses';
import { CpuDesk } from './cpu-desk';
import { ReplayDriver } from './replay-driver';
import { HostPause, type PauseState } from './host-pause';
import { SkipVoting } from './skip-vote';
import type { MatchSnapshot } from './match-types';

export * from './match-types';
import { newPlayer, atTable, shotDown, sidesOf, teamName, type Mode, type Phase, type PlayerState, type Trail, type KillRecord, type Falling, type RoundTitle, type SkipVote, type RoundSummary, type Scene, type GameEvent, type Bonus, type Mark, type MatchOptions } from './match-types';

/** The most a seat's secret may be, as the JSON it is sent as; the relay turns away more (`MAX_SECRET_BYTES` in `server/src/protocol.rs`). */
export const MAX_SECRET_BYTES = 2048;

/**
 * Everything the modes share: players, rounds, scoring, CPU thinking and flying volleys.
 * Subclasses decide how turns are structured.
 */
export abstract class Match {
  abstract readonly mode: Mode;
  world!: World;
  phase: Phase = 'aiming';
  /** Seconds spent in the current phase. */
  phaseTime = 0;
  /** Seconds since the match started. */
  clock = 0;
  round = 0;
  /** Rounds in this match (0 = endless) — fixed when the match starts. */
  totalRounds = 0;
  /** Planets hidden this round — fixed when the round starts. */
  hiddenPlanets = false;
  /** Number of teams in this match; 0 = free for all. Fixed when the match starts. */
  teamMode = 0;
  players: PlayerState[] = [];
  /** Player currently aiming, -1 if nobody. */
  current = -1;
  trails: Trail[] = [];
  volley: Volley | null = null;
  /** The high-fives in a row of each pair (\"low:high\" seat ids) in this round: one more for every flight the pair had one in. */
  private fiveChains = new Map<string, number>();
  /** The pairs that had a high-five in the flight that is going on. */
  private fivesThisFlight = new Set<string>();
  /** Anomaly Dark Matter: the matter over this round's field and how far each trail has been read into it. */
  private darkState: { key: string; dark: DarkMatter; read: Map<string, number>; spotting: Set<string> } | null = null;
  killFeed: KillRecord[] = [];
  lastKill: KillRecord | null = null;
  protected readonly killcam = new Killcam();
  summary: RoundSummary | null = null;
  /** Big transient announcement, e.g. "SALVE!". */
  notice: { text: string; color: string; at: number } | null = null;
  /** What happened this round, and in the whole match — for the scorecard. */
  roundStats: StatBook = newStatBook();
  /** Each shot of the round, for the host's report to the relay. */
  readonly shotLog = new ShotLog();
  matchStats: StatBook = newStatBook();
  /** Everybody's score at the start of the match and after every round — for the chart on the final screen. */
  scoreHistory: number[][] = [];
  /** The shot-down players' bets on who wins the round, with points of the match (online only). */
  readonly bets = new BetBook();
  /**
   * The stands: people watching an online room bet on the round too, in a book of their own, and — since they have
   * no score in the match — with a bankroll each, kept in `crowd`.
   */
  readonly stands = new BetBook(true);
  readonly crowd = new Crowd();
  /** Online, the shot-down root for a ship from their escape pods and cheer it on: for fun, it counts for nothing. */
  readonly fans = new FanClub();
  /** The stands root for ships too, from UFOs of their own, in a club of their own (by their place in the stands). */
  readonly standsFans = new FanClub();
  /** How many calls on the next shot each player got right this match: their cheers grow more epic with it. */
  callsRight: number[] = [];
  /** `callsRight` as the round began, so a skipped round takes its calls back with its points. */
  private callsRightAtStart: number[] = [];
  /** Match clock when the flight in the air was launched: the kills since then are its own (for the fans' calls). */
  private flightLaunchedAt = 0;
  /** Match clock when the current round began, so kills can be timed from the start of the round. */
  protected roundStartedAt = 0;
  /** How long the current round has run, in seconds of match clock. */
  get roundSeconds(): number {
    return this.clock - this.roundStartedAt;
  }
  /** Seed used to generate the current round's battlefield. */
  worldSeed = 0;
  /** Mayhem: how this round plays — its twists, whether it is the finale or a jackpot. Null when the match has no twists. */
  mayhem: MayhemRound | null = null;
  /** Mayhem: the match clock when the announcement of the round is over and the ships may aim. */
  revealEnd = 0;
  /** Mayhem: once the twists have landed, the announcement stays up until somebody dismisses it, so they can be read. */
  revealHeld = false;
  /**
   * Anomalies: the first round of a match that plays by them opens with an alarm, which names them. It is part of the
   * round's announcement (it holds the ships back, and the fire key dismisses it), with Mayhem's twists if there are any.
   */
  anomalyAlert = false;
  freeFireAnnounced = false;
  /** Mayhem: how every round of the match so far was played, for the recap. */
  mayhemHistory: MayhemRound[] = [];
  /** Mayhem: the rules the room was set up with. `settings` is these with the round's twists laid over them. */
  protected baseSettings: Settings;
  private deck: MayhemDeck | null = null;
  /** Online: the player sitting at this screen. null = hot-seat, where whoever is on turn is at the keyboard. */
  viewer: number | null = null;
  /** Whether this screen may move the match on (next round, skip the killcam, rematch). Online only the host may. */
  canAdvance = true;
  /** Online host: a rematch from the results waits for the relay, which is asked with its seed here; `rematch` starts it once agreed. */
  askRematch: ((seed: number) => void) | null = null;
  /** Online: this screen's place in the stands, if it sits there. It follows the match but takes no part in it. */
  spectatorId: number | null = null;

  protected rng: Rng;
  private matchSeed: number;
  private worldRng: Rng;
  /** Phase time when the current volley finished, replicated so online guests keep the same post-flight delay. */
  protected flightDoneAt: number | null = null;
  /** Who shot whom, for the extras a kill pays and the marks on the cards. */
  private readonly ledger = new KillLedger({
    players: () => this.players,
    payFactor: () => this.payFactor,
    friendsOf: (id) => this.friendsOf(id),
    marksOpen: () => this.phase === 'aiming' && this.paysKillBonuses && !this.forfeited,
  });
  private disposed = false;
  /** The host's pause, and the vote to skip a round. */
  private readonly hostPause = new HostPause();
  private readonly skipVoting = new SkipVoting({
    clock: () => this.clock,
    voters: () => this.voters,
    canSkipRound: () => this.canSkipRound,
    skipRound: () => this.skipRound(),
    online: () => this.online,
    isCpu: (player) => !!this.players[player]?.cpu,
    said: (text) => {
      this.notice = { text: t(text), color: COLORS.boneDim, at: this.clock };
    },
  });
  /** The thinking of the CPUs. */
  protected readonly cpu = new CpuDesk({
    world: () => this.world,
    players: () => this.players,
    rules: () => this.rules,
    settings: () => this.settings,
    friendsOf: (id) => this.friendsOf(id),
    sparedFor: (id) => this.sparedFor(id),
    pickups: () => this.power.pickups,
    powerUps: () => this.powerUps,
    teleport: (id) => this.power.teleport(id),
    options: () => this.options,
    matchSeed: () => this.matchSeed,
    mode: () => this.mode,
    round: () => this.round,
    grudgeOf: (id) => this.ledger.grudgeOf(id),
    targetValues: (id) => this.ledger.targetValues(id),
  });
  private listeners: ((e: GameEvent) => void)[] = [];
  private disposeListeners: (() => void)[] = [];
  private turnListeners: (() => void)[] = [];
  private seatListeners: ((change: SeatChange) => void)[] = [];
  private banterListeners: ((cue: BanterCue) => void)[] = [];

  // ————————————————————————————— Replay —————————————————————————————

  /** Flies the recording when this match is a replay (`options.script`); idle in a game that is played. */
  protected readonly replay: ReplayDriver;

  /**
   * How the replay stands: `finished` when the recording has run out, `drifted` when the game stopped doing
   * what the recording says it did (a version that plays differently from the one that was recorded).
   */
  get replayState(): ReplayDriver['state'] {
    return this.replay.state;
  }

  set replayState(state: ReplayDriver['state']) {
    this.replay.state = state;
  }

  /** Whether this match flies a recording instead of being played. */
  get replaying(): boolean {
    return this.replay.active;
  }
  protected simClock = 0;
  /** The id of the extension's game mode this match was made for (`createMatch`); unset for the game's own modes, whose id is `mode`. */
  gameModeId?: AnyGameMode;
  private fieldSize: FieldSize = FIELD;
  /** Power-ups: the pickups on the field, who holds what, and what each one does. */
  readonly power = new PowerUpField({
    enabled: () => this.powerUps,
    laysPickups: () => this.laysPickups,
    world: () => this.world,
    players: () => this.players,
    rng: () => this.rng,
    rules: () => this.rules,
    volley: () => this.volley,
    phase: () => this.phase,
    viewer: () => this.viewer,
    current: () => this.current,
    localCanAim: () => this.localCanAim,
    canAim: (id) => this.canAim(id),
    friendsOf: (id) => this.friendsOf(id),
    sparedFor: (id) => this.sparedFor(id),
    volleysPerPass: () => this.volleysPerPass,
    kinds: () => this.settings.powerUpKinds,
    amount: () => this.settings.powerUpAmount,
    emit: (event) => this.emit(event),
    placed: (placement) => {
      this.shotLog.placed(placement);
      if (placement.kind === 'planetkiller') this.checkFreeFire();
    },
    clearCpuJobs: () => this.cpu.clear(),
    record: (update) => this.record(update),
  });

  constructor(
    public settings: Settings,
    protected readonly options: MatchOptions = {},
  ) {
    this.baseSettings = settings;
    this.matchSeed = options.seed ?? randomSeed();
    this.rng = createRng(this.matchSeed ^ 0x4f1bbcdc);
    this.worldRng = createRng(this.matchSeed);
    this.replay = new ReplayDriver(options.script, {
      round: () => this.round,
      turn: () => this.shotLog.turn,
      phase: () => this.phase,
      phaseTime: () => this.phaseTime,
      nextTurnKey: () => this.nextTurnKey(),
      removePlayer: (id) => this.removePlayer(id),
      setAway: (id, away) => this.setAway(id, away),
      placeLogged: (placement) => this.power.placeLogged(placement),
      hearSecret: (seat, value) => this.receiveSecret(seat, value),
      splitInFlight: (player) => this.power.splitInFlight(player),
      skipRound: () => this.skipRound(),
      advance: () => this.advance(),
      updatePhase: (dt) => this.updatePhase(dt),
      playTurn: (turn) => this.playTurn(turn),
    });
    if (options.script) this.power.scripted = true;
  }

  /** Rebuilt only when what it is made from changes: the renderer asks for it every frame. */
  private rulesMemo: { rules: ShotRules; edges: string; shotTime: number; powerCap: number; anomalies: readonly string[]; extraRules: unknown; seed: number; world: World | undefined; version: number; sources: number } | null = null;

  private extra = false;

  /**
   * What lays objects on the worlds of this match (`sim/objects.ts`): by default the rules of extensions the match's rules give a value that
   * does (online they are on only when every client at the table has them, so the objects are in a world every client can fly). A mode of
   * an extension overrides this to add its own. Called for every world, from the world's seed: nothing is drawn when it returns none.
   */
  protected worldObjects(): readonly ObjectGenerator[] {
    return ruleObjectGenerators(this.settings.extra);
  }

  /**
   * Whether mechanics from outside the game act in this match's flights. Only a match that stays on this device may set it:
   * the host, the guests and a replay of an online game all have to fly the same flights.
   */
  get extraMechanics(): boolean {
    return this.extra;
  }

  set extraMechanics(on: boolean) {
    this.extra = on;
    this.rulesMemo = null;
  }

  /** What a flight plays by: the edges and shot time, with the anomalies on top. Trick Shots Only gives way to direct fire once the field offers nothing to arm a shot with. */
  get rules(): ShotRules {
    const { edges, shotTime, anomalies, extra: extraRules } = this.settings;
    const powerCap = this.settings.fixedPower ? this.settings.fixedPowerLevel : this.settings.maxPower;
    const { world, worldSeed } = this;
    const sources = world ? world.planets.length + world.holes.length + world.wormholes.length : 0;
    const memo = this.rulesMemo;
    if (memo && memo.edges === edges && memo.shotTime === shotTime && memo.powerCap === powerCap && memo.anomalies === anomalies && memo.extraRules === extraRules && memo.seed === worldSeed && memo.world === world && memo.version === (world?.version ?? 0) && memo.sources === sources) return memo.rules;
    const rules: ShotRules = { edges, timeLimit: shotTime, ...anomalyRules(anomalies, shotTime, worldSeed, powerCap) };
    if (rules.trickShots && world && !hasTrickShotSources(world, rules)) rules.trickShots = false;
    if (this.extra) rules.extra = true;
    // The rules of extensions that are not at their default: what the mechanics of those rules read.
    if (extraRules && Object.keys(extraRules).length) rules.extraRules = extraRules;
    this.rulesMemo = { rules, edges, shotTime, powerCap, anomalies, extraRules, seed: worldSeed, world, version: world?.version ?? 0, sources };
    return rules;
  }
  /** Enter / "ready": classic fires, Event Horizon locks the aim in. */
  abstract commit(): void;
  protected abstract beginRound(): void;
  protected abstract updatePhase(dt: number): void;
  protected abstract afterVolley(): void;
  protected abstract killPoints(vs: VolleyShot): { points: number; combo: StyleKind[]; multiplier: number };
  protected abstract get survivorBonus(): number;
  /** Whether trick shots multiply a hit's points in this match. */
  protected get stylePays(): boolean {
    return true;
  }
  /**
   * Whether kills pay the extras on top: the multi-kill chain, first blood, the bounty and revenge. The daily challenge
   * keeps a score of its own and runs a target per round rather than a round per volley, so they have no meaning there.
   */
  get paysKillBonuses(): boolean {
    return this.mode !== 'challenge';
  }
  protected abstract roundTitle(survivor: number | null): RoundTitle;

  /**
   * The texts of the banner that opens a round's end on the field, in place of the game's own where a match gives one: `title` (the big
   * line: "Treffer", "Niemand übrig"), `line` (under it: who won the round and what it paid, or that nobody survived) and `detail` (the small
   * line: the last kill). A part left out is the game's own text, so the default, `{}`, changes nothing, and a match with other rules
   * says only what differs (a mode in which "nobody survived" does not mean what it means in Classic gives its own `line`). The texts are
   * shown as they are, so give them in the language in force (`t`, `pick`). Asked for every frame the banner is on: keep it cheap and a function of the summary and
   * the match. The scorecard under the banner, the pause page and the game-over page have their own texts and do not ask this.
   * (`heading()` of a run does the same for a single-player run's title and line.)
   */
  roundText(_summary: RoundSummary): { title?: string; line?: string; detail?: string } {
    return {};
  }

  on(listener: (e: GameEvent) => void): void {
    this.listeners.push(listener);
  }

  /**
   * Whether the renderer draws this player's ship for this viewer: the ship itself and what is drawn round it (the selection ring, the shot clock, the
   * aim marks, a ping). The default is yes for every ship; a match that keeps a ship from the person at the screen overrides this, as `aimVisible`
   * does for the aim. It is a question of the picture only: the ship is still in the world, the simulation, the snapshot and the scores,
   * and a shot in the air is still drawn. The scoreboard, the aim readout and the other text of the HUD read the players and do not ask this.
   */
  shipVisible(_id: number): boolean {
    return true;
  }

  /**
   * Whether this viewer may be shown the event: the effect, the sound and what an observer's overlay draws for it. A match that keeps
   * something from the person at the screen (what only another player was meant to see) overrides this to say no for those events;
   * the default is yes for everything, so a match that does not override it behaves as it always did. It is asked per event, on the
   * display side only (`onShown`): `emit` still tells every listener, so the host still reports the event to the relay, the statistics
   * and a replay in full. It must be a cheap pure function of the event and the match, since it is asked for every event on every frame it fires.
   */
  mayShow(_event: GameEvent): boolean {
    return true;
  }

  /**
   * `on` for what goes on the screen: the listener hears an event only while `mayShow` says yes. The game's own display and the observers
   * of extensions listen this way; the net, the statistics and the replay listen with `on` and hear everything. A `mayShow` that throws is named
   * once on the console and counts as yes.
   */
  onShown(listener: (e: GameEvent) => void): void {
    this.on((event) => {
      let show = true;
      try {
        show = this.mayShow(event);
      } catch (error) {
        if (!this.mayShowFailed) console.error('Match.mayShow failed:', error);
        this.mayShowFailed = true;
      }
      if (show) listener(event);
    });
  }

  private mayShowFailed = false;

  /**
   * Secret state, online (a mode registered with `secret: true`; `docs/extensions.md`, "Secret state"). The host's match has everything and
   * snapshots only what every client may see. What one seat alone may know is kept out of `snapshot()` and handed over here, one part per seat:
   * the host asks for it each frame, the relay gives it to that seat's connection and nobody else's, and that seat's `restoreSeatState` puts it back.
   * The default has none, so a mode that overrides nothing sends nothing extra.
   *
   * Host: what `seat` alone may have, as something JSON can carry, or `null` for nothing. A pure function of the match, asked for every seat that
   * is a person at the table about 30 times a second: only a change is sent. When the mode makes the part public (a reveal) it moves into
   * `snapshot()` and this answers `null` from then on. Never put it in the players, the world or an event: those go to everybody.
   */
  seatState(_seat: number): unknown {
    return null;
  }

  /**
   * Guest: this seat's part from the host, `null` when it has none (yet, or any more). Called with every change and once at the start of a
   * game or after a reconnect, so a mode keeps it in a field of its own and reads it from there; the host's `snapshot()` may arrive with or
   * without it, so `restoreSnapshot` must not need it.
   */
  restoreSeatState(_state: unknown): void {}

  /**
   * Host, in a mode that keeps secrets: whether `seat` is sent the shots of `owner`, those in `trails` and those in the volley in the air.
   * Every shot starts at its owner's ship, so a mode that keeps a ship's place from the other seats keeps the shot from them too. The net
   * layer sends each seat a snapshot with only the shots it may have; a shot withheld from some seat is left out of the frame the stands get.
   * The default is `true` for everybody, which sends exactly what `snapshot()` holds. Asked about 30 times a second for each person at the
   * table and each owner of a shot, after `seatState`: a pure function of the match. A throw counts as no. The host's own screen has
   * every shot, a recording of the game too, and the killcam and the shot log are not sent per seat (a mode that keeps shots secret turns them off).
   */
  mayHaveShot(_seat: number, _owner: number): boolean {
    return true;
  }

  /**
   * Host: the secret answer of `seat`, a person at the table (the host's own comes here too, straight from `sendSecret`). Nobody else was
   * told it was sent. The value is whatever the seat's screen gave `sendSecret`: check its shape, and whether this seat may answer now.
   * The host decides the order simultaneous answers take effect in, by the order they arrive here; keep the answers, then act on them
   * at a turn boundary the match decides (no clock of its own), so the match stays a function of the seed, the rules and what was sent: a replay
   * calls this again with the recorded answers (`hearSecret` notes them), and the game must come out the same.
   */
  receiveSecret(_seat: number, _value: unknown): void {}

  /** Host: the answers heard since the last round was reported, with the moment each came at (see `takeSecrets`). */
  private secretLog: SecretAnswer[] = [];
  /** More answers came than a report carries: the recording is missing some, so none is reported and the game is not offered as a replay. */
  private secretsLost = false;

  /**
   * Host: a seat's answer has arrived. It goes to the mode (`receiveSecret`) and into the recording, with the moment it came at: a replay has
   * no seat to hear it from. Nothing leaves the host here; `takeSecrets` hands the answers of a round over when the round is over.
   */
  hearSecret(seat: number, value: unknown): void {
    this.noteSecret(seat, value);
    this.receiveSecret(seat, value);
  }

  private noteSecret(player: number, value: unknown): void {
    const at = this.momentNow();
    if (!at || this.replaying) return;
    if (this.secretLog.length >= MAX_SECRET_ANSWERS) this.secretsLost = true;
    else this.secretLog.push({ ...at, player, value });
  }

  /**
   * Host, at a round's end: the answers of the seats up to this round for the round report, which the relay writes down for the replay, and the
   * log is emptied. By then the mode has shown what it means to show; the relay never has an answer before. Answers heard between two rounds belong
   * to the next. `undefined` when the log overran (the game is then not offered as a replay). The net layer asks only for a mode that keeps secrets.
   */
  takeSecrets(round: number): SecretAnswer[] | undefined {
    const taken = this.secretLog.filter((a) => a.round <= round);
    this.secretLog = this.secretLog.filter((a) => a.round > round);
    return this.secretsLost ? undefined : taken;
  }

  /** Online: where this screen's secret goes (set by the net layer: to the host, or, on the host, to `receiveSecret`). */
  secretOut: ((value: unknown) => void) | null = null;

  /**
   * This screen's seat answers in secret: the host alone hears it. False when there is nobody to tell (a local game, the stands, a replay).
   * `value` is JSON, at most about 2 KB.
   */
  sendSecret(value: unknown): boolean {
    if (!this.secretOut || this.viewer === null || this.replaying) return false;
    // What the relay would turn away, and what JSON cannot carry, is refused here, where the mode can hear it.
    const json = value === undefined || value === null ? undefined : JSON.stringify(value);
    if (json === undefined || json.length > MAX_SECRET_BYTES) return false;
    this.secretOut(value);
    return true;
  }

  /** Told when a CPU has something to say about how a shot went. Kept off the wire: the host is the one who speaks for the CPUs. */
  onBanter(listener: (cue: BanterCue) => void): void {
    this.banterListeners.push(listener);
  }

  private cue(kind: BanterCue['kind'], player: number, other: number | null): void {
    if (!this.players[player]?.cpu) return;
    for (const l of this.banterListeners) l({ kind, player, other });
  }

  /** Told of every change at the table as it happens (host): a recording keeps them, as a replay has no room to hear them from. */
  onSeatChange(listener: (change: SeatChange) => void): void {
    this.seatListeners.push(listener);
  }

  /** Called when a turn's shots have all landed and the scores are settled, before the next phase begins. */
  onTurnEnd(listener: () => void): void {
    this.turnListeners.push(listener);
  }

  /** Told once when this match is stopped for good, whatever the way out: for whatever was set up around it. */
  onDispose(listener: () => void): void {
    if (this.disposed) listener();
    else this.disposeListeners.push(listener);
  }

  /** Stop this match for good when it leaves the application. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resetFlight();
    for (const listener of this.disposeListeners.splice(0)) listener();
    this.listeners.length = 0;
    this.turnListeners.length = 0;
    this.seatListeners.length = 0;
  }

  private resetFlight(): void {
    this.flightDoneAt = null;
    this.cpu.clear();
  }

  /** Dispatch authoritative events on clients that do not run the simulation. */
  applyRemoteEvent(event: GameEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  get attract(): boolean {
    return !!this.options.attract;
  }

  /** Whether this match plays by the experiment: asked for, and in a game that nobody else shares or watches back. */
  protected trying(name: Experiment): boolean {
    return !!this.options.experiments?.includes(name) && !this.online && !this.attract && !this.replaying;
  }

  /** The experiments this match plays by, for the dev panel's chip. */
  get experiments(): readonly Experiment[] {
    return (this.options.experiments ?? []).filter((name) => this.trying(name));
  }

  /** The tutorial's field: its coach says what matters, so the HUD leaves out the round and the score block. */
  get practice(): boolean {
    return false;
  }

  /** A subclass or mode that draws its own overview (round, clock, scores) returns true: the HUD then leaves out its top block and the kill feed. */
  get ownHud(): boolean {
    return false;
  }

  get isHumanTurn(): boolean {
    if (this.replaying || this.phase !== 'aiming' || this.current < 0 || this.revealing) return false;
    const p = this.players[this.current];
    return !p.cpu && !p.locked;
  }

  /** Whether all shots of a round of aiming fly at once (Event Horizon, or Classic with simultaneous shots), not one per turn. */
  get salvo(): boolean {
    return false;
  }

  /** Whether every human aims at once (online salvos) rather than in turns. */
  get simultaneous(): boolean {
    return !!this.options.simultaneous;
  }

  /** Whether a human may change this player's aim right now. */
  canAim(id: number): boolean {
    const p = this.players[id];
    // Nobody aims in a replay: the recording does.
    if (this.replaying) return false;
    return this.phase === 'aiming' && !this.revealing && this.current === id && !!p && !p.cpu && !p.locked;
  }

  get spectating(): boolean {
    return this.spectatorId !== null;
  }

  /** The bets this screen plays in: the stands' for a spectator, else the shot-down players'. */
  get betBook(): BetBook {
    return this.spectating ? this.stands : this.bets;
  }

  /** Who this screen bets as: its place in the stands, or its ship; null in hot-seat. */
  get bettor(): number | null {
    return this.spectating ? this.spectatorId : this.viewer;
  }

  /** What a bettor has to stake: a player's score in the match, or a spectator's bankroll. */
  purse(id: number, crowd = this.spectating): number {
    return (crowd ? this.crowd.seat(id)?.balance : this.players[id]?.score) ?? 0;
  }

  private payInto(id: number, amount: number, crowd: boolean): void {
    const seat = crowd ? this.crowd.seat(id) : undefined;
    if (seat) seat.balance += amount;
    else if (!crowd && this.players[id]) this.players[id].score += amount;
  }

  /** A seat's place in the match: its team's in a team match, its own otherwise (1 is the lead; ties share a place). */
  placeOf(id: number): number {
    const p = this.players[id];
    if (!p) return 0;
    if (this.teamMode && p.team !== null) {
      const teams = this.teamRanking();
      const own = teams.find((entry) => entry.team === p.team)?.score ?? 0;
      return 1 + teams.filter((entry) => entry.score > own).length;
    }
    return 1 + this.players.filter((other) => !other.left && other.id !== id && other.score > p.score).length;
  }

  /** Who a bet came from, as a name and a colour: a ship, or somebody in the stands. */
  tipster(id: number): { name: string; color: string } | undefined {
    if (!this.spectating) return this.players[id];
    const seat = this.crowd.seat(id);
    return seat && { name: seat.name, color: seatColor(id) };
  }

  /** Which side a ship is on: its team, or itself. Teammates win and lose together. */
  sideOf(id: number): number {
    return this.players[id]?.team ?? id;
  }

  /** Whether the shot-down (and the stands) may bet on who wins the round: online, with the room's rule „Wetten“ on. */
  get bettingOn(): boolean {
    return !!this.options.online && this.settings.betting;
  }

  /** Whether the shot-down fly escape pods and may root for a ship: online, always (a bet only adds points to it). */
  get fansOn(): boolean {
    return !!this.options.online && !this.attract;
  }

  /** Whether the person at this screen is shot down and in a pod, rooting for a ship of their choice. */
  get inPod(): boolean {
    if (!this.fansOn || this.spectating || this.viewer === null) return false;
    const me = this.players[this.viewer];
    return !!me && shotDown(me);
  }

  /** Whether the person at this screen may root for a ship: shot down (a pod), or watching from the stands (a UFO). */
  get rooting(): boolean {
    if (this.inPod) return true;
    return this.fansOn && this.spectating && !!this.crowd.seat(this.spectatorId)?.present;
  }

  /** The fans this screen belongs with: the stands' when it watches, the shot-down players' otherwise. */
  get fanBook(): FanClub {
    return this.spectating ? this.standsFans : this.fans;
  }

  /** The ships a fan may root for right now: the ones still in the round. */
  get fanChoices(): number[] {
    return this.phase === 'aiming' || this.phase === 'flying' ? this.alive.map((p) => p.id) : [];
  }

  /**
   * `id`, shot down, roots for `pick` from now on: their pod flies over to it. Not once they have bet on the round:
   * a bet keeps its bettor with the ship bet on (and a lost one has taken the pod with it).
   */
  follow(id: number, pick: number, crowd = this.spectating): boolean {
    if (!this.fansOn || !this.fanChoices.includes(pick)) return false;
    if (crowd) {
      if (!this.crowd.seat(id)?.present || this.stands.betOf(id) || this.podLost(id, true)) return false;
      this.standsFans.follow(id, pick);
      return true;
    }
    const p = this.players[id];
    if (!p || !shotDown(p)) return false;
    if (this.bets.betOf(id) || this.podLost(id, false)) return false;
    this.fans.follow(id, pick);
    return true;
  }

  /** `id` cheers on the side they root for, while it is in the round. Whether it counted (a fan cheers once in a while). */
  cheerOn(id: number, crowd = this.spectating): boolean {
    const club = crowd ? this.standsFans : this.fans;
    const fan = club.of(id);
    if (!this.fansOn || !fan || this.podLost(id, crowd)) return false;
    return club.cheer(id, this.clock);
  }

  /** Whether the side `id` rooted for is out of the round: their pod went up with its last ship, and they are done rooting for this round. */
  podLost(id: number, crowd = this.spectating): boolean {
    const fan = (crowd ? this.standsFans : this.fans).of(id);
    return !!fan && !this.players.some((p) => p.alive && this.sideOf(p.id) === this.sideOf(fan.pick));
  }

  /**
   * Whether `id` may call the next shot of the ship they root for: it is aiming that shot right now (its turn, or a
   * salvo being aimed), and their pod is still about. A call may be changed until the shot flies.
   */
  canCall(id: number): boolean {
    const fan = this.fans.of(id);
    // The stands root and cheer, but do not call: their places are not seats (and a screen in the stands asks for none).
    if (!this.fansOn || this.spectating || !fan || this.phase !== 'aiming' || this.podLost(id, false)) return false;
    const p = this.players[id];
    // The ship's next shot is the one being aimed: in a salvo every ship's, otherwise the ship whose turn it is —
    // a person's or a CPU's alike (not `canAim`, which is only for the person at the controls).
    const aimingIt = this.salvo || this.current === fan.pick;
    return !!p && shotDown(p) && !!this.players[fan.pick]?.alive && !this.revealing && !this.replaying && aimingIt;
  }

  /** `id` calls the next shot of their ship: it hits an enemy, hits nobody, or is hit itself. Whether it was taken. */
  callShot(id: number, kind: CallKind): boolean {
    if (!this.canCall(id) || !['hit', 'miss', 'hitBy'].includes(kind)) return false;
    this.fans.call(id, kind);
    return true;
  }

  /**
   * The flight is over: the calls on its shots come out. A ship that fired and destroyed an enemy hit; one whose
   * shots destroyed nothing missed; one that was destroyed was hit. A right call on a ship bet on changes the bet's
   * odds (or insures it), a wrong one takes a little off them; without a bet a right call pays a few points. Before
   * the bets on fallen sides are settled, so an insured one is lost only in part. Each call that came out goes to the
   * statistics as a tip on a shot (`TipReport`, kind `shot`), with or without bets in the room.
   */
  private settleCalls(owners: readonly number[]): void {
    const fired = new Set(owners);
    const kills = this.killFeed.filter((k) => k.at >= this.flightLaunchedAt);
    for (const [player, fan] of this.fans.all) {
      const call = fan.call;
      if (!call || call.state !== 'open') continue;
      if (!fired.has(fan.pick)) {
        fan.call = undefined;
        continue;
      }
      const right =
        call.kind === 'hit' ? kills.some((k) => k.killer === fan.pick && !k.self && !k.friendly)
        : call.kind === 'miss' ? !kills.some((k) => k.killer === fan.pick)
        : kills.some((k) => k.victim === fan.pick);
      call.state = right ? 'right' : 'wrong';
      call.at = this.clock;
      if (right) this.callsRight[player] = (this.callsRight[player] ?? 0) + 1;
      // For the statistics, a call is a tip on a shot: only whether it was right (its points are no bet's winnings).
      this.bets.judged.push({ kind: 'shot', right, stake: 0, payout: 0, underdog: false, stands: false });
      if (this.bets.placed.has(player)) {
        const bonus = !right ? FANS.CALL_WRONG : call.kind === 'hit' ? FANS.CALL_HIT : call.kind === 'miss' ? FANS.CALL_MISS : 0;
        this.bets.adjust(player, bonus, right && call.kind === 'hitBy');
      } else if (right) this.payInto(player, FANS.CALL_POINTS[call.kind], false);
    }
  }

  /** How epic `player`'s cheer is: one step for every call they got right this match, up to `FANS.EPIC_MAX` (the stands make no calls). */
  cheerLevel(player: number): number {
    return Math.min(FANS.EPIC_MAX, this.callsRight[player] ?? 0);
  }

  /** How many fans root for a side (a ship, or its team) right now: the shot-down and the stands. */
  fansOf(side: number): number {
    let n = 0;
    for (const club of [this.fans, this.standsFans]) for (const fan of club.all.values()) if (fan.pick >= 0 && this.sideOf(fan.pick) === side) n++;
    return n;
  }

  /** Whether the person at this screen plays the bets: shot down, or in the stands. */
  get ghost(): boolean {
    if (!this.bettingOn) return false;
    if (this.spectating) return !!this.crowd.seat(this.spectatorId)?.present;
    const me = this.viewer === null ? undefined : this.players[this.viewer];
    return !!me && shotDown(me);
  }

  /** Whether this screen may see the bets while the round goes on. The living only see them when it is over. */
  get canSeeBets(): boolean {
    return this.ghost || this.phase === 'roundOver';
  }

  /** Whether `id` is somebody who may bet: present in the stands, or shot down with a person behind the ship. */
  private isBettor(id: number, crowd: boolean): boolean {
    if (crowd) return !!this.crowd.seat(id)?.present;
    const p = this.players[id];
    return !!p && shotDown(p);
  }

  /**
   * Whether the minimum window of this aiming phase has passed: open `BETS.MIN_BET_TIME` while a bet can be placed,
   * or a shot-down fan can call the shot about to be aimed (with bets off too, and when only CPUs are left to aim).
   */
  protected get betWindowDone(): boolean {
    if (this.phaseTime >= BETS.MIN_BET_TIME) return true;
    if (this.bets.question || this.stands.question) return false;
    for (const id of this.fans.all.keys()) if (this.canCall(id)) return false;
    return true;
  }

  /** The ships a bet on who wins the round may name right now: the ones still in. */
  get roundChoices(): number[] {
    return (this.betBook.question?.choices ?? []).filter((id) => this.alive.some((p) => p.id === id));
  }

  /** Whether this bettor may bet right now: the question is open, they have not bet yet, and the next shots have not flown. */
  canBet(id: number, crowd = this.spectating): boolean {
    if (!this.bettingOn || this.phase !== 'aiming') return false;
    return (crowd ? this.stands : this.bets).canBet(id) && this.isBettor(id, crowd);
  }

  /** The stakes this bettor may put on the round right now: a quarter, half or all of their points. Empty when there is no bet to make. */
  stakeChoices(id: number, crowd = this.spectating): StakeOption[] {
    return this.canBet(id, crowd) ? stakeOptions(this.purse(id, crowd)) : [];
  }

  /**
   * A bet of `stake` of the bettor's own points on `pick` winning the round. `crowd` says it comes from the stands,
   * not from a shot-down player; a screen in the stands means that by itself.
   */
  placeBet(id: number, pick: number, stake: number, crowd = this.spectating): boolean {
    const book = crowd ? this.stands : this.bets;
    if (!this.canBet(id, crowd) || stake > this.purse(id, crowd)) return false;
    if (!book.place(id, pick, stake, this.alive.map((p) => p.id), this.sidesIn)) return false;
    if (id === this.bettor && crowd === this.spectating) book.pending = null;
    // The bettor's pod (or a spectator's UFO) goes to the ship bet on, and stays.
    if (pick >= 0) (crowd ? this.standsFans : this.fans).follow(id, pick);
    return true;
  }

  /** Pays out what settled bets came to: into the score (and the place) of a seat, or the bankroll of somebody in the stands. */
  private payBets(bets: readonly SettledBet[], crowd: boolean): void {
    for (const bet of bets) {
      const before = crowd ? 0 : this.placeOf(bet.player);
      this.payInto(bet.player, bet.delta, crowd);
      if (!crowd && this.players[bet.player]) bet.places = [before, this.placeOf(bet.player)];
    }
  }

  /** A bet on a side that is out of the round is lost at once: the shots that took the last of its ships settle it. */
  private settleFallenBets(): void {
    const out = (pick: number) => !this.players.some((p) => p.alive && this.sideOf(p.id) === this.sideOf(pick));
    this.payBets(this.bets.fallen(out, this.clock), false);
    this.payBets(this.stands.fallen(out, this.clock), true);
  }

  /**
   * Once somebody is out and two or more ships are still in a contested round, the shot-down may bet on who wins it.
   * Called whenever the aiming begins; a round has one such question. The stands may bet from the start of the
   * round, once somebody is watching, since they have no ship to lose.
   */
  private openBets(): void {
    if (!this.bettingOn || this.attract || this.decided) return;
    if (!this.bets.question && this.players.some(shotDown)) this.bets.openRound(this.alive.map((p) => p.id), this.simultaneous);
    if (!this.stands.question && this.crowd.watching) this.stands.openRound(this.alive.map((p) => p.id), this.simultaneous);
  }

  /** The people in the stands changed (host): keep the list, and let a newcomer bet on the round already under way. */
  crowdChanged(people: readonly { id: number; name: string }[]): void {
    this.crowd.sync(people);
    if (this.phase === 'aiming') this.openBets();
  }

  /** Whether the person at this screen may aim right now. */
  get localCanAim(): boolean {
    if (this.spectating) return false;
    return this.viewer === null ? this.isHumanTurn : this.canAim(this.viewer);
  }

  /** Whose aim the screen shows: whoever is on turn — or, while everyone aims at once, the local player. */
  get focus(): number {
    return this.simultaneous && this.viewer !== null && this.canAim(this.viewer) ? this.viewer : this.current;
  }

  /**
   * Whether this player's aim (arrow, angle, ship heading) may be drawn. With hidden aim only the
   * person at the screen sees it: their own seat online, whoever is on turn at a shared keyboard.
   */
  aimVisible(id: number): boolean {
    if (!this.settings.hiddenAim || this.attract) return true;
    // Nobody in the stands has a ship, so nobody has an aim of their own to see.
    if (this.spectating) return false;
    if (this.viewer !== null) return id === this.viewer;
    return id === this.focus && !this.players[id]?.cpu;
  }

  /** How visible a finished shot's trail still is (1 → 0). Always 1 unless trails fade. */
  trailAlpha(trail: Trail): number {
    const life = this.settings.fadingTrails;
    if (!life) return 1;
    const hold = life * TRAIL_FADE.HOLD;
    return Math.max(0, Math.min(1, (life - (this.clock - trail.at)) / (life - hold)));
  }

  get humanCount(): number {
    return this.players.filter((p) => !p.cpu).length;
  }

  get planetsVisible(): boolean {
    return !this.hiddenPlanets || this.phase === 'roundOver' || this.phase === 'gameOver';
  }

  get isLastRound(): boolean {
    return this.totalRounds > 0 && this.round >= this.totalRounds;
  }

  /** The ships in the round: not shot down, and not off the field while their person is away. */
  get alive(): PlayerState[] {
    return this.players.filter((p) => p.alive && !p.away);
  }

  /** Players by score, best first; whoever left the game comes after those who played it out, score or not. */
  ranking(): PlayerState[] {
    return [...this.players].sort((a, b) => Number(a.left) - Number(b.left) || b.score - a.score || a.seat - b.seat);
  }

  /** The single leader among those still in the game, or null on a tie at the top. */
  get leader(): number | null {
    const [a, b] = this.ranking().filter((p) => !p.left);
    if (!a) return null;
    return !b || a.score > b.score ? a.id : null;
  }

  /** Team totals, best first (empty in free for all). */
  teamRanking(): { team: number; score: number; members: PlayerState[] }[] {
    const teams = [...new Set(this.players.flatMap((p) => (p.team === null ? [] : [p.team])))];
    return teams
      .map((team) => {
        const members = this.players.filter((p) => p.team === team);
        return { team, members, score: members.reduce((sum, p) => sum + p.score, 0) };
      })
      .sort((a, b) => b.score - a.score || a.team - b.team);
  }

  /** Who is ahead in the match — a team in team mode, a player otherwise; null on a tie. */
  winner(): { name: string; color: string } | null {
    if (this.teamMode) {
      const [a, b] = this.teamRanking();
      return !b || a.score > b.score ? { name: teamName(a.team), color: teamColor(a.team) } : null;
    }
    const leader = this.leader;
    return leader === null ? null : { name: this.players[leader].name, color: this.players[leader].color };
  }

  /**
   * Neighbour grace period: the ships this player's next shot flies through. While a round is young
   * (each ship's first `neighborGrace` shots) that is the nearest enemy, so nobody can just snipe their neighbour.
   */
  sparedFor(id: number): number[] {
    const me = this.players[id];
    if (!this.settings.neighborGrace || !me || this.players.length < GRACE.MIN_SHIPS || me.shots >= this.settings.neighborGrace) return [];
    const from = this.world.ships[id];
    const friends = this.friendsOf(id);
    let nearest = -1;
    let best = Infinity;
    for (const p of this.players) {
      const ship = this.world.ships[p.id];
      // A ship off the field while its person is away is nobody's neighbour.
      if (p.id === id || !p.alive || p.away || friends.includes(p.id)) continue;
      const d = Math.hypot(ship.x - from.x, ship.y - from.y);
      if (d < best) {
        best = d;
        nearest = p.id;
      }
    }
    return nearest < 0 ? [] : [nearest];
  }

  /** Teammates of a player (empty in free for all). */
  friendsOf(id: number): number[] {
    const team = this.players[id].team;
    return team === null ? [] : this.players.filter((p) => p.id !== id && p.team === team).map((p) => p.id);
  }

  /**
   * The round is settled by the ships of those at the table: one whose person is away does not keep it open, so a
   * round left with one side at the table is over, and it never goes to the away ship. Only with nobody at the table
   * in the round, and nobody there shot down either, does it wait for those away.
   */
  get decided(): boolean {
    const alive = this.players.filter((p) => p.alive);
    const present = alive.filter(atTable);
    if (present.length) return sidesOf(present) <= 1;
    // Away ships cannot win by default once nobody still at the table has survived.
    if (this.players.some((p) => atTable(p) && !p.alive)) return true;
    return sidesOf(alive) <= 1;
  }

  /** How many sides still have ships in the round: lone players in a free for all, whole teams in a team match. */
  get sidesIn(): number {
    return sidesOf(this.alive);
  }

  /** The round is only still on because those away have ships in it, and nobody at the table has: it waits for them. */
  get waitingForAway(): boolean {
    return this.sidesIn <= 1 && !this.decided;
  }

  scene(): Scene {
    return this.killcam.scene() ?? { world: this.world, trails: this.trails, volley: this.volley, camera: null, ...this.power.scene() };
  }

  // ————————————————————————————— Power-ups —————————————————————————————

  /** Power-ups are an offline experiment: Classic and Event Horizon, never on the attract screen, never online. */
  /** Whether pickups lie on the field: a match that hands out its power-ups itself says no. */
  protected get laysPickups(): boolean {
    return true;
  }

  get powerUps(): boolean {
    return this.settings.powerUps && this.mode !== 'challenge' && !this.attract;
  }

  /** Volleys that make up one pass: the shot of every ship still in, or one salvo at a time. */
  protected get volleysPerPass(): number {
    return this.salvo ? 1 : Math.max(1, this.alive.length);
  }

  get pickups(): Pickup[] {
    return this.power.pickups;
  }

  set pickups(pickups: Pickup[]) {
    this.power.pickups = pickups;
  }

  /** The power-up key: opens a teleport's aim, or arms a preview. */
  usePowerUp(id: number = this.viewer ?? this.current): void {
    this.power.use(id);
  }

  /** Whether the ship on turn is aiming a teleport or a black hole. */
  get placing(): boolean {
    return this.power.placing;
  }

  /** Whether a given ship is aiming a placement. */
  placingFor(id: number): boolean {
    return this.power.placingFor(id);
  }

  /** Fire, while aiming: the jump happens, or the black hole is planted. False when there is no aim, or it lands nowhere the ship may rest. */
  confirmPlacement(by?: number): boolean {
    // In a salvo the others are still aiming against the field as it is: the placement waits for the volley.
    return this.power.confirmPlacement(by, this.salvo);
  }

  cancelPlacement(by?: number): boolean {
    return this.power.cancelPlacement(by);
  }

  /** The power-up state a snapshot carries besides the pickups, and its restoring. */
  protected get powerState() {
    return this.power.state();
  }

  /** Fire while the shot is flying: an armed splitter forks it into three. */
  protected splitInFlight(id = -1): boolean {
    return this.power.splitInFlight(id);
  }

  /** A salvo takes off: the placements it held back are made first, so the shots fly over the field they were laid on. */
  protected makeHeldPlacements(): void {
    this.power.makeHeld();
  }

  protected aimsFor(p: PlayerState): VolleyAim[] {
    this.shotLog.carry(p.id, p.powerUp, p.armed);
    return this.power.aimsFor(p);
  }

  // Event Horizon hooks the renderer asks about; classic answers "nothing".
  /** What is falling into a black hole right now. */
  falling(): Falling[] {
    return [];
  }
  devourProgress(_planetSeed: number): number {
    return 0;
  }
  swallowProgress(_ship: number): number {
    return 0;
  }
  /** How far the wormhole with this id has fallen into the hole (0 to 1). */
  devourWormhole(_id: number): number {
    return 0;
  }
  get nextHoleRadius(): number | null {
    return null;
  }
  get shotClock(): number | null {
    return null;
  }

  /** What the modes share of a snapshot: every mode puts its own turn state on top of this (see `MatchSnapshot`). */
  protected baseSnapshot(): MatchSnapshot {
    return {
      phase: this.phase,
      phaseTime: this.phaseTime,
      clock: this.clock,
      round: this.round,
      worldSeed: this.worldSeed,
      totalRounds: this.totalRounds,
      hiddenPlanets: this.hiddenPlanets,
      teamMode: this.teamMode,
      players: this.players.map((player) => ({ ...player })),
      current: this.current,
      world: this.world,
      trails: this.trails,
      volley: this.volley?.snapshot() ?? null,
      pickups: this.pickups,
      power: this.powerState,
      killFeed: this.killFeed,
      lastKill: this.lastKill,
      summary: this.summary,
      notice: this.notice,
      settings: this.settings,
      mayhem: this.mayhem,
      revealEnd: this.revealEnd,
      revealHeld: this.revealHeld,
      anomalyAlert: this.anomalyAlert,
      mayhemHistory: this.mayhemHistory,
      roundStats: this.roundStats,
      matchStats: this.matchStats,
      scoreHistory: this.scoreHistory,
      skipVote: this.skipVote,
      pause: this.pause,
      flightDoneAt: this.flightDoneAt,
      ...this.killcam.snapshot(),
      bets: this.bets.snapshot(),
      stands: this.stands.snapshot(),
      fans: this.fans.snapshot(),
      standsFans: this.standsFans.snapshot(),
      callsRight: [...this.callsRight],
      crowd: this.crowd.snapshot(),
      marks: this.ledger.state(),
    };
  }

  /**
   * Puts a host's snapshot back (guests): the part the modes share. False when it does not fit this match (a different number of
   * ships than players), which a mode answers by leaving its own fields as they are. Fields an older host does not send keep their defaults.
   */
  protected restoreBase(s: MatchSnapshot): boolean {
    if (s.world.ships.length !== s.players.length) return false;
    this.settings = s.settings;
    this.mayhem = s.mayhem ?? null;
    this.revealEnd = s.revealEnd ?? 0;
    this.revealHeld = s.revealHeld ?? false;
    this.anomalyAlert = s.anomalyAlert ?? false;
    this.mayhemHistory = s.mayhemHistory ?? [];
    this.phase = s.phase;
    this.phaseTime = s.phaseTime;
    this.clock = s.clock;
    this.round = s.round;
    this.worldSeed = s.worldSeed ?? 0;
    this.fieldSize = { width: s.world.width, height: s.world.height };
    this.totalRounds = s.totalRounds;
    this.hiddenPlanets = s.hiddenPlanets;
    this.teamMode = s.teamMode;
    this.players = s.players.map((player) => ({ ...player }));
    this.current = s.current;
    this.world = s.world;
    this.trails = s.trails;
    this.pickups = s.pickups ?? [];
    this.power.restoreState(s.power);
    this.killFeed = s.killFeed;
    this.lastKill = s.lastKill;
    this.summary = s.summary;
    this.notice = s.notice;
    this.roundStats = s.roundStats;
    this.matchStats = s.matchStats;
    this.scoreHistory = s.scoreHistory;
    this.skipVote = s.skipVote ?? null;
    this.pause = s.pause ?? null;
    if (s.bets) this.bets.restore(s.bets);
    if (s.stands) this.stands.restore(s.stands);
    this.fans.restore(s.fans ?? []);
    this.standsFans.restore(s.standsFans ?? []);
    this.callsRight = s.callsRight ?? [];
    this.crowd.restore(s.crowd);
    this.ledger.restore(s.marks);
    this.volley = null;
    if (s.volley) {
      const volley = new Volley(s.world, s.volley.aims, this.rules, true);
      volley.restore(s.volley);
      this.volley = volley;
    }
    this.killcam.restore(s, this.rules);
    this.restarted();
    this.flightDoneAt = s.flightDoneAt ?? null;
    return true;
  }

  /**
   * The field this game is played on: a replay keeps the recording's, a guest of an online game the one the host's state says
   * (`restoreBase`), a game asks the build (`setFieldSize`). The title screen, training and the daily keep `FIELD`.
   */
  private askFieldSize(ships: number): FieldSize {
    const { script, follower } = this.options;
    if (script) return fitFieldSize(script.field);
    if (follower) return this.fieldSize;
    if (this.attract || this.practice || this.mode === 'challenge') return FIELD;
    return fieldSizeFor(this.gameModeId ?? this.mode, ships);
  }

  /** A match from `seed`: the first one grows from the seed it was made with, a rematch from a fresh one (see `rematch`). */
  newMatch(seed = this.options.seed ?? randomSeed()): void {
    this.matchSeed = seed;
    this.worldRng = createRng(seed);
    this.rng = createRng(seed ^ 0x4f1bbcdc);
    this.cpu.newMatch();
    this.ledger.newMatch();
    this.secretLog = [];
    this.secretsLost = false;
    const seats = this.options.seats ?? this.settings.seats;
    const taken = seats.flatMap((seat, i) => (seat === 'off' ? [] : [{ seat: i, kind: seat }]));
    const teams = this.attract ? null : (this.options.teams ?? seatTeamsFor(this.settings, taken.map((s) => s.seat)));
    this.teamMode = teams ? this.settings.teamMode : 0;
    // Whoever left the game stays out of the rematch, and whoever dropped out is still away: the room says so.
    const before = this.players;
    this.fieldSize = this.askFieldSize(taken.length);
    this.players = taken.map(({ seat, kind }, id) => newPlayer(id, seat, kind, teams?.[id] ?? null, false, this.options.names?.[id], this.options.avatars?.[id] ?? null, this.options.badges?.[id] ?? null));
    for (const p of this.players) {
      p.left = !!before[p.id]?.left;
      p.away = !!before[p.id]?.away;
    }
    if (teams) {
      // Each team member gets its own shade of the team colour.
      const seen = new Map<number, number>();
      for (const p of this.players) {
        const n = seen.get(p.team!) ?? 0;
        seen.set(p.team!, n + 1);
        p.shade = n;
      }
    }
    this.round = 0;
    this.clock = 0;
    this.killFeed = [];
    this.matchStats = newStatBook();
    this.scoreHistory = [this.players.map(() => 0)];
    this.mayhemHistory = [];
    this.bets.reset(this.players.length);
    this.stands.reset(0);
    this.callsRight = this.players.map(() => 0);
    this.crowd.reset();
    this.totalRounds = this.attract ? 0 : this.settings.rounds;
    this.settings = this.baseSettings;
    // The deck gets its seed from the world's stream only when there are twists, so a match without any plays as ever.
    this.deck = this.mayhemOn ? new MayhemDeck(Math.floor(this.worldRng() * 2 ** 32)) : null;
    this.startRound();
  }

  startRound(): void {
    this.killcam.reset();
    this.resetFlight();
    this.ledger.startRound();
    this.skipVoting.clear();
    this.forfeited = false;
    this.round++;
    this.fiveChains.clear();
    this.fivesThisFlight.clear();
    // Bets that were never settled (a round cut short) are simply void: nothing was taken for them yet.
    this.bets.startRound();
    this.stands.startRound();
    this.fans.reset();
    this.standsFans.reset();
    this.callsRightAtStart = [...this.callsRight];
    this.crowd.relief();
    this.roundStats = newStatBook();
    this.shotLog.reset();
    this.roundStartedAt = this.clock;
    this.worldSeed = Math.floor(this.worldRng() * 2 ** 32);
    this.rollTwists();
    this.raiseAnomalyAlert();
    this.world = generateWorld(this.worldSeed, {
      maxPlanets: this.settings.maxPlanets,
      players: this.players.length,
      blackHole: this.mode === 'horizon',
      solar: this.mode === 'solar',
      exactPlanets: this.mayhem !== null && setsPlanets(this.mayhem),
      teams: this.teamMode ? this.players.map((p) => p.team!) : null,
      worldStyles: this.options.worldStyles,
      objects: this.worldObjects(),
      field: this.fieldSize,
    });
    this.hiddenPlanets = (this.mode === 'classic' || this.mode === 'solar') && this.settings.invisiblePlanets;
    this.trails = [];
    this.volley = null;
    this.summary = null;
    this.lastKill = null;
    this.cpu.startRound();
    const duel = this.mode === 'classic' && this.players.length === 2;
    for (const p of this.players) {
      const ship = this.world.ships[p.id];
      p.shots = 0;
      p.alive = !p.left;
      if (p.left || p.away) ship.alive = false;
      p.locked = false;
      p.passed = false;
      p.powerUp = null;
      p.armed = false;
      // Face the middle of the field; the classic duel keeps the original's straight 0° / 180°.
      p.angle = duel ? (p.id === 0 ? 0 : 180) : normalizeAngle(Math.round((Math.atan2(ship.y - this.world.height / 2, this.world.width / 2 - ship.x) * 180) / Math.PI));
      p.power = startPower(this.settings);
    }
    this.ledger.scoresAtStart(this.players.map((p) => p.score));
    this.freeFireAnnounced = false;
    this.checkFreeFire();
    this.power.startRound();
    this.emit({ type: 'round' });
    this.beginRound();
  }

  /** Whether this match plays by twists: Mayhem is on, in a game against other ships and not on the title screen. */
  private get mayhemOn(): boolean {
    return this.baseSettings.mayhem > 0 && !this.attract && this.mode !== 'challenge';
  }

  /** Draws the twists of the round about to start and lays them over the room's rules, or puts the room's rules back. */
  private rollTwists(): void {
    if (!this.deck) {
      this.mayhem = null;
      this.settings = this.baseSettings;
      return;
    }
    this.mayhem = this.deck.draw({ base: this.baseSettings, mode: this.mode === 'challenge' ? 'classic' : this.mode, round: this.round, rounds: this.totalRounds });
    this.settings = applyTwists(this.baseSettings, this.mayhem);
    this.revealEnd = this.clock + MAYHEM.REVEAL_TIME;
    // A match nobody is flying in (CPUs only) has no one to wait for.
    this.revealHeld = this.players.some((p) => !p.cpu);
  }

  /** Whether this match plays in Dark Matter: on, in a game against other ships, not on the title screen and not watched back. */
  get darkMatterOn(): boolean {
    return this.baseSettings.anomalies.includes('darkMatter') && !this.attract && this.mode !== 'challenge' && !this.replaying;
  }

  /**
   * Anomaly Dark Matter: the matter over this round's field, null when the match does not play in it. It is read from the
   * trails every screen has (the live shots and the finished ones), not from the flight, so a guest online sees it the
   * same way as the host: each shot clears its owner's field, and a ship a rival's shot passes close to is marked found.
   */
  get dark(): DarkMatter | null {
    if (!this.darkMatterOn) return (this.darkState = null);
    const key = `${this.round}:${this.worldSeed}`;
    if (this.darkState?.key !== key) this.darkState = { key, dark: new DarkMatter(this.players.length, this.world), read: new Map(), spotting: new Set() };
    const { dark, read, spotting } = this.darkState;
    const feed = (id: string, owner: number, points: readonly number[], live: boolean): void => {
      let from = read.get(id) ?? 0;
      if (from > points.length) from = 0;
      for (let i = from; i + 1 < points.length; i += 2) {
        const x = points[i];
        const y = points[i + 1];
        dark.clear(owner, x, y);
        // Only what flies now finds anyone: a trail read for the first time is history.
        if (!live || from === 0) continue;
        this.world.ships.forEach((ship, s) => {
          const friend = s === owner || (ship.team != null && ship.team === this.world.ships[owner]?.team);
          if (friend || !ship.alive) return;
          const tag = `${id}:${s}`;
          const d = Math.hypot(ship.x - x, ship.y - y);
          // Edge-trigger per pass through `DARK_FOUND_RADIUS` so the warning doesn't keep resetting `age` to 0 mid-pass.
          if (d <= DARK_FOUND_RADIUS) {
            if (!spotting.has(tag)) {
              spotting.add(tag);
              dark.found[s] = this.clock;
            }
          } else if (d > DARK_FOUND_RADIUS + 8) {
            spotting.delete(tag);
          }
        });
      }
      read.set(id, points.length - (points.length % 2));
    };
    this.trails.forEach((trail, i) => feed(`t${trail.volley}:${i}`, trail.owner, trail.points, false));
    this.volley?.shots.forEach((vs, i) => feed(`v${this.volley!.id}:${i}`, vs.owner, vs.trail, true));
    return dark;
  }

  /** Whether this match plays by anomalies: some are on, in a game against other ships and not on the title screen. */
  private get anomaliesOn(): boolean {
    return this.baseSettings.anomalies.length > 0 && !this.attract && this.mode !== 'challenge';
  }

  /** Anomalies: the first round sounds the alarm (and in Mayhem every round), for as long as an announcement of Mayhem's lasts (sharing it when there is one). */
  private raiseAnomalyAlert(): void {
    this.anomalyAlert = (this.round === 1 || this.mayhemOn) && this.anomaliesOn;
    if (!this.anomalyAlert) return;
    this.revealEnd = this.clock + MAYHEM.REVEAL_TIME;
    // A match nobody is flying in (CPUs only) has no one to wait for.
    this.revealHeld = this.players.some((p) => !p.cpu);
  }

  /** Trick Shots Only: when the battlefield has no trick-shot sources left, direct fire is armed and announced. */
  checkFreeFire(): void {
    if (this.freeFireAnnounced || this.decided || !this.settings.anomalies?.includes('trickShots') || !this.world) return;
    if (!hasTrickShotSources(this.world, { edges: this.settings.edges, timeLimit: this.settings.shotTime })) {
      this.freeFireAnnounced = true;
      this.notice = { text: t('notice.freeFire'), color: COLORS.danger, at: this.clock };
      this.emit({ type: 'freeFire' });
    }
  }

  /** Mayhem: the announcement is waiting for somebody to dismiss it (and gives up after `HELD_MAX`). */
  get held(): boolean {
    return this.revealHeld && this.clock < this.revealEnd + MAYHEM.HELD_MAX;
  }

  /** Mayhem: seconds since the round was announced. */
  get revealAge(): number {
    return this.clock - (this.revealEnd - MAYHEM.REVEAL_TIME);
  }

  /** Mayhem or the anomalies' alarm: the round has been announced, but the ships are still held back. */
  get revealing(): boolean {
    return (this.mayhem !== null || this.anomalyAlert) && (this.clock < this.revealEnd || this.held);
  }

  /** The fire key during the announcement ends it instead of firing. True when it did. */
  skipReveal(): boolean {
    if (!this.revealing) return false;
    this.revealEnd = this.clock;
    this.revealHeld = false;
    return true;
  }

  /** The fire key while a replay holds a finished shot on the field ends the hold. True when it did. */
  skipHold(): boolean {
    return false;
  }

  /** Mayhem: what every point of this round is worth — a jackpot round pays and costs double. */
  protected get payFactor(): number {
    return this.mayhem?.jackpot ? MAYHEM.JACKPOT_FACTOR : 1;
  }

  /** Nudge the current player's aim (human input). */
  adjust(dAngle: number, dPower: number): void {
    if (!this.isHumanTurn) return;
    const p = this.players[this.current];
    this.setAim(p.angle + dAngle, p.power + dPower);
  }

  setAim(angle: number, power: number): void {
    if (!this.isHumanTurn) return;
    const p = this.players[this.current];
    p.angle = normalizeAngle(angle);
    if (!this.settings.fixedPower) p.power = Math.min(this.settings.maxPower, Math.max(AIM.MIN_POWER, power));
  }

  /** Called when settings change mid-match: only display options follow along, the rules stay as the game started. */
  applySettings(settings: Settings): void {
    this.settings.contours = settings.contours;
    this.baseSettings.contours = settings.contours;
  }

  private get killcamMode(): KillcamPlayback {
    if (this.mode === 'challenge') return 'off';
    const choice = this.settings.killcam ?? 'auto';
    const mode = choice === 'auto' ? (this.salvo ? 'every' : 'off') : choice;
    // Dark Matter: a replay in the middle of a round would show the whole field to the player who is still in it. Only the one that decides the round plays, when the matter has lifted anyway.
    return this.darkMatterOn && mode === 'every' ? 'round' : mode;
  }

  /** Round-end playback returns to the completed summary, so scores and mode transitions run once. */
  private showRoundKillcam(): void {
    if (this.killcamMode === 'round' && this.lastClip) this.startKillcam(this.lastClip, 'roundOver', false);
  }

  get lastClip() {
    return this.killcam.lastClip;
  }

  get canReplay(): boolean {
    return this.mode !== 'challenge' && !!this.lastClip && (this.phase === 'roundOver' || (this.phase === 'killcam' && !this.killcam.active?.recording));
  }

  /** Saving is offered while the killcam is on screen, not again on its result screen. */
  get canSaveClip(): boolean {
    return this.phase === 'killcam' && this.canReplay;
  }

  get killcamInfo() {
    return this.killcam.info(this.skipsNeeded);
  }

  /** At least half of the human players must want to skip; target drones, CPUs and whoever is not at the table do not vote. */
  private get skipsNeeded(): number {
    return Math.ceil(this.players.filter((p) => !p.cpu && !p.target && atTable(p)).length / 2);
  }

  voteSkip(player: number): void {
    const k = this.killcam.active;
    const p = this.players[player];
    if (!p || p.cpu || p.target || !atTable(p) || !k || k.recording || this.phaseTime <= 0.3 || k.skipVotes.includes(player)) return;
    k.skipVotes.push(player);
    if (k.skipVotes.length >= this.skipsNeeded) this.endKillcam();
  }

  /** Replay the last kill, keeping the pending mode transition or the round summary to return to. */
  replayLastKill(recording: boolean): boolean {
    if (!this.lastClip || !this.canReplay) return false;
    const returnTo = this.phase === 'killcam' ? this.killcam.active!.returnTo : this.phase;
    this.startKillcam(this.lastClip, returnTo, recording);
    return true;
  }

  private startKillcam(clip: NonNullable<Match['lastClip']>, returnTo: Phase | null, recording: boolean): void {
    this.killcam.start(clip, returnTo, recording, this.rules);
    this.setPhase('killcam');
    this.emit({ type: 'killcam', active: true, recording });
  }

  private endKillcam(): void {
    const k = this.killcam.active!;
    this.killcam.active = null;
    this.emit({ type: 'killcam', active: false, recording: k.recording });
    if (k.returnTo) this.setPhase(k.returnTo);
    else this.nextVolley();
  }

  /**
   * The volley is over: the next turn is given out. In a replay, what came at the table between the two turns comes first, as on
   * the host, where it came before the turn was handed out (in a killcam the replay may not show, or that showed it already).
   */
  private nextVolley(): void {
    this.replay.seatChanges(this.nextTurnKey(), 'between');
    this.afterVolley();
  }

  // ————————————————————————————— Leaving —————————————————————————————

  /**
   * Online (host): the person in this seat left the game. Their ship is gone at once and in every round
   * after, their score stays as it was, and nobody waits for them: a round left with one side in it is over.
   */
  removePlayer(id: number): void {
    const p = this.players[id];
    if (!p || p.left) return;
    this.noteSeatChange(id, 'left');
    const open = !this.decided;
    p.left = true;
    p.alive = false;
    p.locked = false;
    if (this.world.ships[id]) this.world.ships[id].alive = false;
    // Their going is what settled the round, whenever it then ends: it is a walkover.
    if (open && this.decided) this.forfeited = true;
    // Fewer at the table may already carry a vote (which can end the round here).
    this.tableChanged();
    if (this.phase !== 'aiming') return;
    if (this.decided) this.endRound();
    else this.passTurnOf(id);
  }

  /** The round was settled by somebody leaving it, not by a shot: it ends as a walkover. */
  private forfeited = false;

  /** The room's news about a seat goes into the recording, with the moment it came at: a replay has no room to hear it from. */
  private noteSeatChange(player: number, change: SeatChangeKind): void {
    const at = this.momentNow();
    if (!at || this.replaying) return;
    for (const listener of this.seatListeners) listener({ ...at, player, change });
  }

  /**
   * The moment news from the room (a seat's change, a secret answer) comes at, as a recording numbers it: the turn it belongs to (the one in the
   * air, the one being aimed, or the next one to go off; it need not ever go off) and where in it. Null once the game is over: there is no turn
   * left for it to change.
   */
  private momentNow(): { round: number; turn: number; when: SeatChangeWhen; at?: number } | null {
    if (this.phase === 'gameOver' || (this.phase === 'killcam' && this.killcam.active?.returnTo === 'gameOver')) return null;
    const when: SeatChangeWhen = this.phase === 'flying' ? 'flight' : this.phase === 'aiming' ? 'aiming' : 'between';
    const key = when === 'flight' ? { round: this.round, turn: this.shotLog.turn } : when === 'aiming' ? { round: this.round, turn: this.shotLog.turn + 1 } : this.nextTurnKey();
    return when === 'flight' ? { ...key, when, at: this.volley?.steps ?? 0 } : { ...key, when };
  }

  /**
   * The turn the next volley will be, as the recording numbers it: the first of the next round once this one is over. A killcam
   * counts as the phase it goes back to, so one shown at a round's end is already past that round.
   */
  private nextTurnKey(): { round: number; turn: number } {
    const phase = this.phase === 'killcam' ? this.killcam.active?.returnTo : this.phase;
    return phase === 'roundOver' || phase === 'gameOver' ? { round: this.round + 1, turn: 1 } : { round: this.round, turn: this.shotLog.turn + 1 };
  }

  /**
   * Online (host): the person in this seat dropped out (`away`), or is back. Meanwhile their ship is off the field,
   * where nothing can hit it, and the round goes on as if they were not there: their turns are passed over, a volley
   * does not wait for them, and a round that ends without them leaves them as they were. Back in the same round, the
   * ship is where it was and they play on — at once in a volley still being aimed, else from their next turn.
   */
  setAway(id: number, away: boolean): void {
    const p = this.players[id];
    if (!p || p.left || p.away === away) return;
    this.noteSeatChange(id, away ? 'away' : 'back');
    p.away = away;
    this.tableChanged();
    if (!p.alive) return;
    // Keep the ship hittable until the next volley launches; a disconnect during aim cannot dodge the shot.
    if (this.world.ships[id] && !away) this.world.ships[id].alive = true;
    p.locked = false;
    p.passed = false;
    if (this.phase !== 'aiming') return;
    // Their dropping out may leave one side at the table: that round is over.
    if (away && this.decided) this.endRound();
    else if (away) this.passTurnOf(id);
    else this.giveTurnBackTo(id);
  }

  /** The ships of those away that were left on the field while shots were in the air go off it now. */
  private parkAway(): void {
    for (const p of this.players) if (p.alive && p.away && this.world.ships[p.id]) this.world.ships[p.id].alive = false;
  }

  /**
   * Somebody left the table or came back to it: the votes are counted again for the people at it now. A vote that
   * already has enough of them carries at once; a leaver's answer no longer counts.
   */
  private tableChanged(): void {
    const k = this.killcam.active;
    if (k) {
      k.skipVotes = k.skipVotes.filter((id) => atTable(this.players[id]));
      if (!k.recording && k.skipVotes.length && k.skipVotes.length >= this.skipsNeeded) this.endKillcam();
    }
    this.skipVoting.tableChanged();
  }

  /**
   * A seat that just left (or dropped out) is passed over: in a volley aimed one after another it leaves the
   * queue, and the next in it aims when it was on turn. Modes with turns of their own override this.
   */
  protected passTurnOf(id: number): void {
    const queue = this.volleyQueue();
    if (!queue) return;
    const at = queue.indexOf(id);
    if (at >= 0) queue.splice(at, 1);
    if (this.current === id) this.nextInQueue();
  }

  /**
   * A seat is back while aiming goes on: its turn in the volley was passed over, so it aims after those still
   * waiting, or at once when nobody is. Modes with turns of their own override this.
   */
  protected giveTurnBackTo(id: number): void {
    const queue = this.volleyQueue();
    if (!queue || this.current === id || queue.includes(id)) return;
    queue.push(id);
    if (this.current < 0) this.nextInQueue();
  }

  /** Who is still to aim in a volley aimed one after another, null when the volley is not aimed that way. */
  protected volleyQueue(): number[] | null {
    return null;
  }

  /** The next in `volleyQueue` takes the turn. */
  protected nextInQueue(): void {}

  // ————————————————————————————— Skipping a round —————————————————————————————

  /** The host's pause (see `HostPause`): null while the game runs. */
  get pause(): PauseState {
    return this.hostPause.state;
  }

  set pause(state: PauseState) {
    this.hostPause.state = state;
  }

  /** Host only: stop the game for everybody until it is resumed. */
  pauseGame(): void {
    this.hostPause.stop(this.canAdvance && this.online && !this.replaying);
  }

  /** Host only: start the countdown that ends the pause. */
  resumeGame(): void {
    this.hostPause.resume();
  }

  /** The vote to skip the round that is open, if any. Online only: offline the player simply skips. */
  get skipVote(): SkipVote | null {
    return this.skipVoting.vote;
  }

  set skipVote(vote: SkipVote | null) {
    this.skipVoting.vote = vote;
  }

  /** Whether this match is played online, against the people of a room. */
  protected get online(): boolean {
    return !!this.options.online;
  }

  /** Whether a round is on that could be skipped right now. */
  get canSkipRound(): boolean {
    if (this.attract || this.replaying || this.mode === 'challenge' || this.revealing) return false;
    // Only a killcam in the middle of a round returns to nothing; one that returns to a phase replays a round already decided.
    if (this.phase === 'killcam') return this.killcam.active?.returnTo === null;
    return this.phase === 'aiming' || this.phase === 'flying' || this.phase === 'collapse';
  }

  /** The people at the table: they are the ones who vote. */
  private get voters(): number[] {
    return this.players.filter((p) => !p.cpu && atTable(p)).map((p) => p.id);
  }

  /** Yes votes it takes to skip: more than half of the people at the table. */
  get skipVotesNeeded(): number {
    return this.skipVoting.needed;
  }

  /** Offline the player skips on their own; online only the host may ask, which opens a vote (see `SkipVoting`). */
  requestSkipRound(player: number): void {
    this.skipVoting.request(player);
  }

  /** One person's answer to the open vote; it counts once. */
  voteSkipRound(player: number, yes: boolean): void {
    this.skipVoting.answer(player, yes);
  }

  /** How this person has answered the open vote, null while they have not (or when they have no say). */
  skipAnswer(player: number): 'yes' | 'no' | null {
    return this.skipVoting.answerOf(player);
  }

  /** Whether this person may still answer the open vote. */
  canAnswerSkip(player: number | null): boolean {
    return this.skipVoting.canAnswer(player);
  }

  /** Mode-specific loose ends of a round cut short: a killcam in the making, a collapse under way. */
  protected abandonRound(): void {}

  /** Ends the round where it stands: whatever was scored in it is taken back, and the match goes on as after any round. */
  protected skipRound(): void {
    this.skipVoting.clear();
    // A volley still in the air is no turn of the round: its report would never come, and the round's own would not add up.
    if (this.volley) this.shotLog.abandonTurn();
    this.volley = null;
    this.flightDoneAt = null;
    this.cpu.clear();
    this.killcam.reset();
    this.abandonRound();
    // Back to what everybody had when the round began (the seats' bets went into their scores; the stands' are taken back by hand).
    const before = this.scoreHistory[this.scoreHistory.length - 1];
    for (const p of this.players) p.score = before[p.id] ?? 0;
    for (const seat of this.crowd.seats) seat.balance -= this.stands.roundDelta(seat.id);
    this.bets.rollbackRound();
    this.stands.rollbackRound();
    // The calls got right in it count no more than its points did.
    this.callsRight = [...this.callsRightAtStart];
    this.bets.startRound();
    this.stands.startRound();
    this.fans.reset();
    this.standsFans.reset();
    // The extras went back with the points, and the round's kills are no grudge: revenge and domination read the rounds as if this one was never played.
    this.matchStats.bonuses.splice(this.matchStats.bonuses.length - this.roundStats.bonuses.length);
    this.roundStats.bonuses = [];
    this.ledger.rollbackRound();
    this.summary = { title: 'skipped', survivor: null, team: null, bonus: 0, lastKill: null };
    this.scoreHistory.push(before.slice());
    if (this.mayhem) this.mayhemHistory.push(this.mayhem);
    this.current = -1;
    this.setPhase('roundOver');
    this.emit({ type: 'roundEnd' });
  }

  /** Space / "continue": next round, final screen, or a new match. */
  advance(): void {
    if (this.pause) return;
    if (this.phase === 'killcam') {
      if (!this.killcam.active!.recording && this.phaseTime > 0.3) this.endKillcam();
      return;
    }
    if (this.phaseTime < 0.6) return;
    if (this.phase === 'roundOver') {
      if (this.isLastRound) {
        this.setPhase('gameOver');
        this.emit({ type: 'gameOver' });
      } else {
        this.startRound();
      }
    } else if (this.phase === 'gameOver') {
      const seed = randomSeed();
      if (this.askRematch) this.askRematch(seed);
      else this.rematch(seed);
    }
  }

  /** Another game at the same table, not the last one again: new worlds, grown from `seed`. */
  rematch(seed = randomSeed()): void {
    this.newMatch(seed);
  }

  update(dt: number): void {
    if (this.disposed) return;
    if (this.pause) return this.hostPause.tick(dt);
    this.clock += dt;
    this.phaseTime += dt;
    if (this.notice && this.clock - this.notice.at > 1.4) this.notice = null;
    this.skipVoting.tick();
    // A replay has no one to press a key: it lets the announcement be read, then goes on.
    if (this.replaying && this.revealing && this.revealAge > 2.5) this.skipReveal();
    // The round's announcement holds everything still: no aiming, no CPU thinking, no shot clock.
    if (this.revealing) return;
    if (this.phase === 'killcam') {
      // A replay's killcam is a phase between two turns like any other: what came at the table during it comes now.
      this.replay.seatChanges(this.nextTurnKey(), 'between');
      if (this.killcam.update(dt, (volley, event) => this.onVolleyEvent(volley, event, false))) this.endKillcam();
    } else if (this.phase === 'flying') this.updateFlight(dt);
    else if (this.replaying) this.replay.update(dt);
    else this.updatePhase(dt);
    if (this.phase === 'roundOver' && this.attract && this.phaseTime > 3) this.advance();
  }

  // ————————————————————————————— Flight —————————————————————————————

  protected launch(flown: VolleyAim[], trackStyle: boolean): void {
    const aims = this.withThrough(flown);
    this.killcam.capture(this.world, aims);
    this.volley = new Volley(this.world, aims, this.rules, trackStyle);
    this.flightLaunchedAt = this.clock;
    this.shotLog.launched(this.volley.shots, aims);
    this.ledger.launched(this.players.map((p) => p.score));
    this.simClock = 0;
    this.flightDoneAt = null;
    this.cpu.clear();
    this.setPhase('flying');
    this.volley.shots.forEach((vs, i) => {
      const aim = aims[i];
      this.emit({ type: 'fire', player: vs.owner, x: vs.shot.x, y: vs.shot.y, angle: aim.angle, power: aim.power });
    });
  }

  /** Flies a turn of the recording, the way the mode flies its own. */
  protected playTurn(_turn: ReplayTurn): void {
    this.replayState = 'drifted';
  }

  /** Long flights speed up so nobody waits for an orbit to decay. */
  private get flightSpeed(): number {
    const t = this.phaseTime;
    return t < 3 ? 1 : Math.min(4, 1 + (t - 3) * 0.75);
  }

  private updateFlight(dt: number): void {
    if (!this.volley) return;
    const volley = this.volley;
    this.simClock += dt * this.flightSpeed;
    while (this.simClock >= PHYSICS.DT && !volley.done) {
      this.replay.makeSplits(volley);
      this.replay.flightSeatChanges(volley, false);
      this.simClock -= PHYSICS.DT;
      for (const e of volley.step()) this.onVolleyEvent(volley, e, true);
      this.power.onStep(volley);
    }
    if (!volley.done) return;
    // Those that came after the last step (while the finished flight was on screen): before anything the flight's end does.
    this.replay.flightSeatChanges(volley, true);
    this.flightDoneAt ??= this.phaseTime;
    if (this.phaseTime - this.flightDoneAt < this.afterVolleyDelay) return;
    this.recordFlights(volley);
    this.shotLog.splits(volley.script);
    this.trails.push(...volley.shots.map((vs) => ({ owner: vs.owner, fan: vs.fan, points: vs.trail, volley: this.volleyNumber, at: this.clock })));
    this.pruneTrails();
    this.volley = null;
    this.endFiveFlight();
    this.power.onVolleyEnd();
    this.settleCalls(volley.shots.map((vs) => vs.owner));
    this.settleFallenBets();
    for (const listener of this.turnListeners) listener();
    const clip = this.killcam.finish(volley.script, this.killcamMode === 'round');
    if (clip && this.killcamMode === 'every') this.startKillcam(clip, null, false);
    else this.nextVolley();
  }

  /**
   * Guests carry a flight on between the host's snapshots, so it moves smoothly instead of in 30 Hz
   * steps. The physics is deterministic, so this is exactly what the host is about to send; it is
   * purely visual — hits, events and scores only ever come from the host.
   */
  extrapolate(dt: number): void {
    const volley = this.volley;
    if (this.pause || this.phase !== 'flying' || !volley) return;
    this.phaseTime += dt;
    this.simClock += dt * this.flightSpeed;
    while (this.simClock >= PHYSICS.DT && !volley.done) {
      this.simClock -= PHYSICS.DT;
      volley.step();
    }
  }

  /** A fresh snapshot replaced the state: the extrapolation starts over from it. */
  protected restarted(): void {
    this.resetFlight();
    this.simClock = 0;
  }

  /** Seconds to keep a finished volley on screen before moving on (e.g. before a killcam). */
  protected get afterVolleyDelay(): number {
    return this.killcam.hasKills && (this.killcamMode === 'every' || (this.killcamMode === 'round' && this.decided)) ? KILLCAM.DELAY : 0;
  }

  protected get volleyNumber(): number {
    return 0;
  }

  /** A long round piles up finished trails; each player keeps only their newest ones. */
  private pruneTrails(): void {
    const kept = new Map<number, number>();
    const drop = new Set<Trail>();
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      const n = (kept.get(t.owner) ?? 0) + 1;
      kept.set(t.owner, n);
      if (n > MAX_TRAILS_PER_PLAYER) drop.add(t);
    }
    if (drop.size) this.trails = this.trails.filter((t) => !drop.has(t));
  }

  /** Turn a simulation event into game events. `live` = the real volley, not a killcam replay. */
  protected onVolleyEvent(volley: Volley, e: VolleyEvent, live: boolean): void {
    const vs = volley.shots[e.index];
    const player = vs.owner;
    if (e.type === 'style') {
      if (live && (e.event.kind === 'swingby' || e.event.kind === 'graze')) this.record((book) => bump(e.event.kind === 'swingby' ? book.swingbys : book.grazes, player));
      // The call-out promises a multiplier, so it only shows where trick shots pay.
      if (this.stylePays) this.emit({ type: 'style', player, kind: e.event.kind, x: e.event.x, y: e.event.y });
      return;
    }
    if (e.type === 'intercept') {
      const d = volley.world.defenses[e.defense];
      if (d) this.emit({ type: 'defenseFire', player: d.owner, x: d.x, y: d.y, toX: e.x, toY: e.y });
      if (d && live) this.record((book) => bump(book.missiles, d.owner));
      return;
    }
    if (e.type === 'interceptMiss') {
      const d = volley.world.defenses[e.defense];
      if (d) this.emit({ type: 'defenseMiss', player: d.owner, x: e.x, y: e.y });
      return;
    }
    if (e.type === 'wreck') {
      this.emit({ type: 'defenseWrecked', player: volley.world.defenses[e.defense].owner, by: player, x: e.x, y: e.y });
      return;
    }
    if (e.type === 'reflect') {
      // The shield bounced the shot off: it is spent, and so is the power-up it came from.
      this.emit({ type: 'shield', ship: e.ship, x: e.x, y: e.y });
      if (live) {
        const holder = this.players[e.ship];
        holder.powerUp = null;
        holder.armed = false;
        this.record((book) => bump(book.saves, e.ship));
      }
      return;
    }
    if (e.type === 'pierce') {
      // Armor piercing went through the hull (or a blast took it): the ship is out, and the shot flies on.
      this.emit({ type: 'explode', x: e.x, y: e.y, ship: e.ship, vx: e.vx, vy: e.vy });
      if (live) this.creditKill(vs, e.ship, volley);
      return;
    }
    if (e.type === 'arm') {
      this.emit({ type: 'armed', player, x: e.x, y: e.y });
      // A fork, a stray missile or a melted shot is armed on its own: only the shots a player fired count, a share of `shots`.
      if (live && this.shotLog.fired(vs)) this.record((book) => bump(book.arms, player));
      return;
    }
    if (e.type === 'warn') {
      this.emit({ type: 'warning', player, ship: e.ship, x: e.x, y: e.y });
      return;
    }
    if (e.type === 'planetShatter') {
      this.emit({ type: 'planetShatter', x: e.x, y: e.y, radius: e.radius, color: e.color });
      if (live) this.record((book) => bump(book.shatters, player));
      this.checkFreeFire();
      return;
    }
    if (e.type === 'bump') {
      this.emit({ type: 'impact', player, x: e.x, y: e.y, vx: e.vx, vy: e.vy });
      if (live) this.record((book) => bump(book.bumps, player));
      return;
    }
    if (e.type === 'loop' || e.type === 'whiteHole') {
      if (live) this.record((book) => bump(e.type === 'loop' ? book.loops : book.returns, player, e.count));
      return;
    }
    if (e.type === 'fusion') {
      this.emit({ type: 'fusion', players: [volley.shots[e.from[0]].owner, volley.shots[e.from[1]].owner], x: e.x, y: e.y });
      return;
    }
    const end = e.end;
    if (live) this.shotLog.ended(vs, end.kind);
    switch (end.kind) {
      case 'ship': {
        const ship = volley.world.ships[end.ship];
        this.emit({ type: 'explode', x: ship.x, y: ship.y, ship: end.ship, vx: e.vx, vy: e.vy });
        if (live) this.creditKill(vs, end.ship, volley);
        break;
      }
      case 'blast':
        // Its victims were taken a moment before, as the blast's own events.
        this.emit({ type: 'blast', player, x: e.x, y: e.y });
        break;
      case 'fused':
        // The melting was shown by the shot it made.
        break;
      case 'planet': {
        const planet = end.surface ?? volley.world.planets[end.planet];
        const dx = e.x - planet.x;
        const dy = e.y - planet.y;
        const distance = Math.hypot(dx, dy) || 1;
        const x = planet.x + (dx / distance) * (planet.radius + 2);
        const y = planet.y + (dy / distance) * (planet.radius + 2);
        this.emit({ type: 'impact', player, x, y, vx: e.vx, vy: e.vy });
        break;
      }
      case 'hole': {
        const hole = volley.world.holes[end.hole];
        this.emit({ type: 'devour', x: e.x, y: e.y, toX: hole.x, toY: hole.y, color: seatColor(this.players[player].seat), vx: e.vx, vy: e.vy });
        break;
      }
      case 'shotdown': {
        const d = volley.world.defenses[end.defense];
        // The daily's flak belongs to a target: its shoot-downs are no points for anyone, and none to show the pilot.
        const points = d && this.mode !== 'challenge' ? interceptPoints(end.chance) * this.payFactor : 0;
        this.emit({ type: 'shotdown', player, x: e.x, y: e.y, vx: e.vx, vy: e.vy, points });
        if (d && live) {
          this.record((book) => bump(book.intercepts, d.owner));
          this.players[d.owner].score += points;
        }
        break;
      }
      case 'clash': {
        if (e.index >= end.other) break;
        const otherOwner = volley.shots[end.other].owner;
        const other = volley.shots[end.other].shot;
        const team = this.players[player].team;
        const friendly = team !== null && team === this.players[otherOwner].team;
        // A high-five pays both shooters whose shots cancelled each other — and only where trick shots pay.
        const points = this.stylePays ? (friendly ? SCORING.HIGH_FIVE_TEAMMATE : SCORING.HIGH_FIVE_ENEMY) * this.payFactor : 0;
        if (live) this.countFive(player, otherOwner);
        if (live && points > 0) {
          this.players[player].score += points;
          this.players[otherOwner].score += points;
          this.shotLog.bonus(vs, points);
          this.shotLog.bonus(volley.shots[end.other], points);
        }
        this.emit({
          type: 'clash',
          x: e.x,
          y: e.y,
          players: [player, otherOwner],
          velocities: [{ x: e.vx, y: e.vy }, { x: other.vx, y: other.vy }],
          points,
        });
        break;
      }
      default:
        this.emit({ type: 'fizzle', player, x: e.x, y: e.y, vx: e.vx, vy: e.vy, lost: end.kind === 'lost' });
    }
  }

  /** Notes that a pair had a high-five in this flight. */
  private countFive(a: number, b: number): void {
    this.fivesThisFlight.add(a < b ? `${a}:${b}` : `${b}:${a}`);
  }

  /** The flight is over: a pair's chain goes on by one if it had a high-five in it, and ends if it had none. Other pairs count for themselves. */
  private endFiveFlight(): void {
    const next = new Map<string, number>();
    for (const key of this.fivesThisFlight) next.set(key, (this.fiveChains.get(key) ?? 0) + 1);
    this.fiveChains = next;
    this.fivesThisFlight.clear();
  }

  /**
   * After two high-fives in a row a pair's shots fly through each other in the next flight, so two players cannot stand off
   * against each other (in a duel above all) and the round has to be decided. They have no high-five in that flight, which ends the chain.
   */
  private withThrough(aims: VolleyAim[]): VolleyAim[] {
    const pairs = [...this.fiveChains].filter(([, count]) => count >= 2).map(([key]) => key.split(':').map(Number));
    if (pairs.length === 0) return aims;
    return aims.map((aim) => {
      const through = pairs.filter((pair) => pair.includes(aim.player)).map((pair) => pair.find((id) => id !== aim.player)!);
      return through.length > 0 ? { ...aim, through } : aim;
    });
  }

  /**
   * A shot took a ship: its owner's kill, or (Fusion) one the two owners of a melted shot share, each at half. A melted
   * shot that takes one of its own owners is no own goal for them: the other owner has the kill, still at half.
   */
  private creditKill(vs: VolleyShot, victim: number, volley: Volley): void {
    if (vs.partner === undefined) return this.registerKill(vs, victim, volley);
    const owners = [vs.owner, vs.partner];
    const killers = owners.includes(victim) ? owners.filter((owner) => owner !== victim) : owners;
    killers.forEach((killer, i) => this.registerKill(vs, victim, volley, killer, ANOMALY.FUSION_SHARE, i > 0));
  }

  /**
   * Notes a kill and pays for it. `killer` is the shot's owner, unless a melted shot is shared out (`share` of every
   * point to each owner); the second of those is an `echo`, which the killcam has already seen.
   */
  private registerKill(vs: VolleyShot, victim: number, volley: Volley, killer = vs.owner, share = 1, echo = false): void {
    const self = killer === victim;
    const friendly = !self && this.players[killer].team !== null && this.players[killer].team === this.players[victim].team;
    const hit = self || friendly ? { points: -SCORING.SELF_HIT, combo: [], multiplier: 1 } : vs.stray ? { points: SCORING.COLLATERAL, combo: [], multiplier: 1 } : this.killPoints(vs);
    // Taking the ship alone in last place pays less, where kills pay extras.
    const lastPlace = !self && !friendly && this.paysKillBonuses ? this.ledger.hitFactor(victim) : 1;
    const score = { ...hit, points: Math.round(hit.points * this.payFactor * share * lastPlace) };
    this.players[victim].alive = false;
    this.players[killer].score += score.points;
    this.shotLog.hit(vs, victim, self ? 'self' : friendly ? 'friendly' : 'enemy', score.points);
    if (self) this.cue('ownGoal', killer, null);
    else if (!friendly) {
      this.cue('kill', killer, victim);
      this.cue('died', victim, killer);
    }
    const enemyKill = !self && !friendly;
    const paysExtras = enemyKill && this.paysKillBonuses;
    const own: Bonus[] = paysExtras ? this.ledger.killBonuses(killer, victim, !!vs.stray).map((b) => ({ ...b, points: Math.round(b.points * share) })) : [];
    // The extras of extensions come after the game's own, asked before the kill is noted, as those are.
    const bonuses: Bonus[] = paysExtras && hasExtraBonuses() ? [...own, ...this.extensionBonuses(vs, killer, victim, volley, share, own)] : own;
    if (enemyKill) this.ledger.noteKill(killer, victim);
    const record: KillRecord = {
      killer,
      victim,
      self,
      friendly,
      ...(vs.stray ? { collateral: true } : {}),
      points: score.points,
      combo: score.combo,
      multiplier: score.multiplier,
      shots: this.players[killer].shots,
      power: vs.shot.power,
      at: this.clock,
    };
    if (self) this.record((book) => bump(book.ownGoals, killer));
    if (enemyKill) {
      const seconds = this.clock - this.roundStartedAt;
      const from = volley.world.ships[killer];
      const target = volley.world.ships[victim];
      const shot = { trail: vs.trail, at: { x: target.x, y: target.y } };
      this.record((book) => {
        bump(book.kills, killer);
        if (vs.stray) bump(book.strayKills, killer);
        book.fastestKill = improve(book.fastestKill, killer, seconds, false, shot);
        book.bestHit = improve(book.bestHit, killer, score.points, true, shot);
        book.sniper = improve(book.sniper, killer, Math.hypot(target.x - from.x, target.y - from.y), true, shot);
      });
    }
    this.recordKill(record);
    // The kill chain: a second enemy in the round pays extra, whether it came in this turn or an earlier one.
    if (paysExtras) {
      const { kills, points: bonus } = this.ledger.extendChain(killer, share);
      if (bonus > 0) {
        this.players[killer].score += bonus;
        this.shotLog.bonus(vs, bonus);
        this.emit({ type: 'multiKill', player: killer, kills, points: bonus, x: volley.world.ships[victim].x, y: volley.world.ships[victim].y });
      }
    }
    if (bonuses.length) this.shotLog.bonus(vs, this.payBonuses(killer, bonuses, volley.world.ships[victim]));
    if (!echo) this.killcam.record(record, volley.shots.indexOf(vs), volley.steps);
  }

  /**
   * The extras the extensions' bonuses find in an enemy kill (`game/bonuses.ts`): what each says of a plain, frozen record of the kill. Only
   * called while some extension has registered one; `own` are the game's extras this kill pays already.
   */
  private extensionBonuses(vs: VolleyShot, killer: number, victim: number, volley: Volley, share: number, own: Bonus[]): Bonus[] {
    const seat = (id: number, kills: number): BonusSeat => {
      const p = this.players[id];
      return { id, team: p.team, score: facts.launchScores[id] ?? p.score, shots: p.shots, kills, cpu: p.cpu !== null };
    };
    const facts = this.ledger.roundFacts();
    const from = volley.world.ships[killer];
    const target = volley.world.ships[victim];
    const style = (vs.shot.style ?? []).map((e) => e.kind);
    const context: BonusContext = {
      mode: this.mode,
      round: this.round,
      rounds: this.totalRounds,
      turn: this.shotLog.turn,
      seconds: this.clock - this.roundStartedAt,
      killer: seat(killer, facts.chain.get(killer) ?? 0),
      victim: seat(victim, facts.chain.get(victim) ?? 0),
      shot: {
        power: vs.shot.power,
        angle: vs.shot.angle,
        rider: vs.shot.rider,
        plasma: !!vs.plasma,
        piercing: !!vs.pierce,
        stray: !!vs.stray,
        fused: !!vs.fused,
        style,
        swingbys: vs.shot.swingbys,
        time: vs.shot.time,
        length: pathLength(vs.trail),
        distance: Math.hypot(target.x - from.x, target.y - from.y),
      },
      firstKill: facts.firstKill,
      kills: facts.kills,
      scores: this.players.map((p, i) => facts.launchScores[i] ?? p.score),
      payFactor: this.payFactor,
      paid: own.map((b) => b.kind).filter(isOwnBonus),
      field: { width: this.world.width, height: this.world.height },
    };
    return extensionBonuses(context, share, this.options.bonuses);
  }

  /** Pays a player extras, notes them for the round's report and shows them at `at`; returns what they paid. */
  private payBonuses(player: number, bonuses: Bonus[], at: { x: number; y: number }): number {
    const points = bonuses.reduce((sum, b) => sum + b.points, 0);
    this.players[player].score += points;
    this.record((book) => book.bonuses.push(...bonuses.map((b) => ({ player, ...b }))));
    this.emit({ type: 'bonus', player, bonuses, x: at.x, y: at.y });
    return points;
  }

  /** The extra the end of a round pays: the survivor won it from alone in last place at its start. */
  private roundBonuses(survivor: number | null): void {
    if (!this.paysKillBonuses || this.forfeited || survivor === null) return;
    if (this.ledger.comebackCandidate() === survivor) {
      this.payBonuses(survivor, [{ kind: 'comeback', points: SCORING.COMEBACK * this.payFactor }], this.world.ships[survivor]);
    }
  }

  // ————————————————————————————— Marks on the cards —————————————————————————————

  /**
   * Whose point of view the cards take: the seat at this screen, the one person at a table of CPUs,
   * whoever is on turn at a shared keyboard — and nobody's for the stands.
   */
  get markViewer(): number | null {
    if (this.spectating) return null;
    if (this.viewer !== null) return this.viewer;
    const humans = this.players.filter((p) => !p.cpu && !p.left);
    if (humans.length === 1) return humans[0].id;
    const focus = this.focus;
    return focus >= 0 && !this.players[focus].cpu ? focus : null;
  }

  /**
   * The marks on every card (by ship) for the person at this screen, while the aim is being set: what a kill of that ship would pay them
   * beyond its points, a comeback it is in line for, and on their own card what any kill of theirs would pay now. Worked out on each call:
   * read it once a frame.
   */
  get cardMarks(): Mark[][] {
    return this.ledger.marksFor(this.markViewer);
  }

  /** What the finished shots tell the scorecard: how far they flew and whom they narrowly missed. */
  private recordFlights(volley: Volley): void {
    for (const vs of volley.shots) {
      if (vs.stray) continue;
      const trail = vs.trail;
      const end = { x: trail[trail.length - 2], y: trail[trail.length - 1] };
      this.record((book) => (book.longestShot = improve(book.longestShot, vs.owner, pathLength(trail), true, { trail, at: end })));
      // Enemy ships still flying after the volley — the ones this shot missed.
      const friends = this.friendsOf(vs.owner);
      let nearest: { id: number; gap: number } | null = null;
      volley.world.ships.forEach((ship, id) => {
        if (id === vs.owner || friends.includes(id) || !ship.alive) return;
        const { distance, at } = closestApproach(trail, ship);
        const gap = distance - PHYSICS.SHIP_RADIUS;
        if (gap > 0) this.record((book) => (book.closeCall = improve(book.closeCall, vs.owner, gap, false, { trail, at })));
        if (gap > 0 && gap < NEAR_MISS_GAP && (!nearest || gap < nearest.gap)) nearest = { id, gap };
      });
      if (nearest) this.cue('nearMiss', vs.owner, (nearest as { id: number }).id);
    }
  }

  /** Note something for the scorecard, in both the round's and the match's books. */
  private record(update: (book: StatBook) => void): void {
    update(this.roundStats);
    update(this.matchStats);
  }

  protected recordKill(record: KillRecord): void {
    this.killFeed.push(record);
    if (this.killFeed.length > 8) this.killFeed.shift();
    this.lastKill = record;
    this.emit({ type: 'kill', record });
  }

  /** Whether the round ends without a winner even though somebody is still in it (sudden death decided it, not a player). */
  protected get noWinner(): boolean {
    return false;
  }

  protected endRound(): void {
    // A pending vote cannot change a round after its normal result has been recorded.
    this.skipVoting.clear();
    // Away ships keep a round open, but do not win it if everybody present is eliminated.
    const alive = this.noWinner ? [] : this.players.filter((p) => p.alive && !p.away && !p.left);
    const survivor = alive.length === 1 ? alive[0].id : null;
    // In team mode the whole winning team shares the bonus — fallen members included.
    const team = this.teamMode && alive.length > 0 && this.decided ? alive[0].team : null;
    const bonus = team !== null || survivor !== null ? this.survivorBonus * this.payFactor : 0;
    if (team !== null) {
      for (const p of this.players) if (p.team === team) p.score += bonus;
    } else if (survivor !== null) {
      this.players[survivor].score += bonus;
    }
    this.roundBonuses(survivor);
    const title = team !== null ? 'teamWin' : this.forfeited ? 'forfeit' : this.roundTitle(survivor);
    this.summary = { title, survivor, team, bonus, lastKill: this.lastKill };
    // The bets on the round: a lone survivor or a whole team won it, or nobody did.
    const winners = team !== null ? this.players.filter((p) => p.team === team).map((p) => p.id) : survivor !== null ? [survivor] : [];
    // The bets still open are settled now: a right one pays its stake times its multiplier, a wrong one costs the stake.
    this.payBets(this.bets.resolve(winners, this.round, this.clock), false);
    this.payBets(this.stands.resolve(winners, this.round, this.clock), true);
    this.scoreHistory.push(this.players.map((p) => p.score));
    if (this.mayhem) this.mayhemHistory.push(this.mayhem);
    this.current = -1;
    this.setPhase('roundOver');
    this.emit({ type: 'roundEnd' });
    this.showRoundKillcam();
  }

  // ————————————————————————————— CPU —————————————————————————————

  /** A CPU lays the placement it holds, at the spot its aim points at. False when it cannot lay it now. */
  protected placeForCpu(id: number): boolean {
    return this.power.placeForCpu(id, this.salvo);
  }

  protected setPhase(phase: Phase): void {
    this.phase = phase;
    this.phaseTime = 0;
    if (phase === 'aiming') {
      this.parkAway();
      this.openBets();
    }
  }

  protected emit(e: GameEvent): void {
    for (const l of this.listeners) l(e);
  }
}
