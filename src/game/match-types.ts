import type { MayhemRound } from './mayhem';
import type { KillcamSnapshot } from './killcam';
import type { BetSnapshot } from './bets';
import type { FanSnapshot } from './fans';
import type { CrowdSeat } from './crowd';
import type { PowerUpState } from './powerup-field';
import { type Aim, type CpuDecision, type CpuLevel } from '../sim/ai';
import type { Avatar } from '../data/avatars';
import { AIM, HORIZON, type BonusKind, type KillSource, type SuddenDeathKind } from '../sim/config';
import { dangerColor, seatColor, teamColor } from '../data/palette';
import { t } from '../platform/i18n';
import { type StyleKind, type World } from '../sim/physics';
import { type BonusRecord, type StatBook } from '../data/stats';
import { type Seat, type Settings } from '../data/settings';
import { Volley, type VolleySnapshot } from '../sim/volley';
import { type AnyPowerUp, type Pickup } from '../sim/powerups';
import { type ReplayScript } from './replay';
import { type PlacementAim } from './powerup-field';
import type { GameMode } from '../sim/modes';
import type { Experiment } from './experiments';
import type { WorldStyles } from '../sim/planet-styles';

/** A game mode, or the daily challenge. */
export type Mode = GameMode | 'challenge';
export type Phase = 'aiming' | 'flying' | 'killcam' | 'collapse' | 'orbit' | 'roundOver' | 'gameOver';

export interface PlayerState {
  /** Index into `players` and `world.ships`. */
  id: number;
  /** Seat (0-based) — fixes name and colour for the whole match. */
  seat: number;
  name: string;
  /** The symbol the player picked for an online game; null offline. */
  avatar: Avatar | null;
  /** The badge the player's client claims (`extension:name`), for decoration only; null for none, and in every game that is not online. */
  badge: string | null;
  cpu: CpuLevel | null;
  /** Follows from the seat, the team and its shade, so a different palette shows at once. */
  readonly color: string;
  /** Which shade of the team colour this member has (team mode only). */
  shade: number;
  /** Team index in team mode, null in free for all. */
  team: number | null;
  /** Daily challenge: a stationary target drone rather than a ship that shoots. */
  target: boolean;
  score: number;
  angle: number;
  power: number;
  /** Shots fired this round. */
  shots: number;
  alive: boolean;
  /** Event Horizon: aim is locked in for the coming volley. */
  locked: boolean;
  /** The ship spent its shot on a teleport: it fires nothing this turn or volley. */
  passed: boolean;
  /** Power-up held (one at a time), null for none. */
  powerUp: AnyPowerUp | null;
  /** The held preview or splitter is set to go off with the next shot. */
  armed: boolean;
  /** Online: the person left the game. The ship is gone for the rest of the match; the score stays. */
  left: boolean;
  /**
   * Online: the person's connection dropped and the seat is held for them. Until they are back the ship is off the
   * field (nothing can hit it) and the round goes on as if they were not there; `alive` says whether it is still in the round.
   */
  away: boolean;
}

export interface Trail {
  owner: number;
  /** The splitter fan the shot belonged to: its shots share one look. */
  fan?: number;
  /** Flat [x0, y0, x1, y1, …] polyline in field units. */
  points: number[];
  /** Volley the shot belonged to (Event Horizon), so old ones can be dropped. */
  volley: number;
  /** Match clock when the shot ended, for fading trails. */
  at: number;
}

export interface KillRecord {
  /** null = swallowed by the black hole. */
  killer: number | null;
  victim: number;
  /** Points the killer got (negative for a self-hit or friendly fire). */
  points: number;
  self: boolean;
  /** Shot down a teammate. */
  friendly: boolean;
  /** A planetary defense's stray missile did it, not a shot. */
  collateral?: boolean;
  /** No player did it (`killer` is null): what took the ship instead. */
  source?: KillSource;
  combo: StyleKind[];
  multiplier: number;
  shots: number;
  power: number;
  /** Match clock when it happened — the kill feed fades entries by age. */
  at: number;
}

/** Something on its way into a black hole, as the picture needs it. */
export interface Falling {
  /** Stays the same for as long as it falls. */
  key: string;
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  radius: number;
  color: string;
  /** How far through its fall (0 → 1). */
  t: number;
  /** The ship it is, when it is one. */
  ship?: number;
}

/** Where a fall from one point to the middle of a hole has got to at `t` (0 → 1): it swings round first, the way the disk turns, then sinks. */
export function infallAt(fromX: number, fromY: number, toX: number, toY: number, t: number): { x: number; y: number } {
  const left = 1 - t ** 2.5;
  const turn = HORIZON.INFALL_TURN * t * t;
  const dx = (fromX - toX) * left;
  const dy = (fromY - toY) * left;
  return { x: toX + dx * Math.cos(turn) - dy * Math.sin(turn), y: toY + dx * Math.sin(turn) + dy * Math.cos(turn) };
}

export type RoundTitle = 'hit' | 'selfHit' | 'swallowed' | 'lastInOrbit' | 'noneLeft' | 'teamWin' | 'cleared' | 'outOfShots' | 'skipped' | 'forfeit' | 'supernova';

/** How long the people at the table have to answer a vote to skip the round, in seconds of match clock. */
export const SKIP_VOTE_TIME = 20;
/** Seconds of 3-2-1 between the host resuming a paused game and play going on. */
export const PAUSE_COUNTDOWN = 3;

/** An open vote to skip the round: who called it, who has answered how, and when it lapses. */
export interface SkipVote {
  by: number;
  yes: number[];
  no: number[];
  until: number;
}

export interface RoundSummary {
  title: RoundTitle;
  survivor: number | null;
  /** Winning team in team mode. */
  team: number | null;
  /** Bonus for the survivor — or for every member of the winning team. */
  bonus: number;
  lastKill: KillRecord | null;
}

/** A tournament match's teams' own names, side 0 first; null outside one. */
let ownTeamNames: readonly string[] | null = null;

/** A tournament match plays under its teams' own names; null goes back to the game's. */
export function setTeamNames(names: readonly string[] | null): void {
  ownTeamNames = names;
}

/** The names the players gave the teams of the match on screen (`Settings.teamNames`); empty in an online one. */
let localTeamNames: readonly string[] = [];

/** The match on screen plays under these names; an empty or missing one is the game's. */
export function setLocalTeamNames(names: readonly string[]): void {
  localTeamNames = names;
}

/** The game's own name of a team, e.g. "Orion". */
export function gameTeamName(team: number): string {
  return t(`team.${team as 0 | 1 | 2 | 3 | 4}`);
}

/** Display name of a team in a room: the tournament team's own, or the game's. A name given for local games never shows here. */
export function roomTeamName(team: number): string {
  return ownTeamNames?.[team] ?? gameTeamName(team);
}

/** Display name of a team of the match on screen: the tournament team's own, the one the players gave it, or the game's. */
export function teamName(team: number): string {
  return ownTeamNames?.[team] ?? (localTeamNames[team] || gameTeamName(team));
}

/** A team as a heading: "Team Orion", or a name of its own as it is. */
export function teamTitle(team: number): string {
  return ownTeamNames?.[team] ?? (localTeamNames[team] || t('team.name', { team: gameTeamName(team) }));
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** What the renderer should show: normally the live match, during a killcam the replay. */
export interface Scene {
  world: World;
  trails: Trail[];
  volley: Volley | null;
  camera: Camera | null;
  /** Power-ups on the field, and the armed preview's path while aiming. */
  pickups?: readonly Pickup[];
  /** The pass the round is in, so the renderer can tell which pickups are about to fade. */
  pass?: number;
  preview?: number[] | null;
  /** Where the aiming ship's teleport or black hole would go. */
  placement?: PlacementAim | null;
}

export type GameEvent =
  | { type: 'round' }
  | { type: 'turn'; player: number }
  | { type: 'lock'; player: number }
  | { type: 'volley' }
  | { type: 'fire'; player: number; x: number; y: number; angle: number; power: number }
  | { type: 'impact'; player: number; x: number; y: number; vx: number; vy: number }
  | { type: 'fizzle'; player: number; x: number; y: number; vx: number; vy: number; lost: boolean }
  | { type: 'clash'; x: number; y: number; players: [number, number]; velocities: [{ x: number; y: number }, { x: number; y: number }]; points: number }
  /** A planet or a ship starts to fall into the hole. */
  | { type: 'fall' }
  | { type: 'devour'; x: number; y: number; toX: number; toY: number; color: string; vx: number; vy: number }
  | { type: 'style'; player: number; kind: StyleKind; x: number; y: number }
  | { type: 'explode'; x: number; y: number; ship: number; vx: number; vy: number }
  | { type: 'pickup'; player: number; kind: AnyPowerUp; x: number; y: number; dropped: AnyPowerUp | null }
  | { type: 'pickupSpawn'; kind: AnyPowerUp; x: number; y: number }
  | { type: 'pickupFade'; kind: AnyPowerUp; x: number; y: number }
  | { type: 'teleport'; player: number; fromX: number; fromY: number; toX: number; toY: number }
  | { type: 'blackhole'; player: number; x: number; y: number }
  | { type: 'planetShatter'; x: number; y: number; radius: number; color: string }
  | { type: 'planetKiller'; player: number; x: number; y: number; radius: number }
  | { type: 'nebula'; player: number; x: number; y: number }
  | { type: 'wormhole'; player: number; x: number; y: number; toX: number; toY: number }
  | { type: 'defense'; player: number; x: number; y: number }
  /** A planet's gravity was turned round (`reversed`) or back. */
  | { type: 'antigravity'; player: number; x: number; y: number; radius: number; reversed: boolean }
  /** A planetary defense fired a missile at a shot: from its turret to where the shot is. */
  | { type: 'defenseFire'; player: number; x: number; y: number; toX: number; toY: number }
  /** A defense's missile lost its shot at (x, y). */
  | { type: 'defenseMiss'; player: number; x: number; y: number }
  /** An armor-piercing shot wrecked a planetary defense (`player` set it, `by` fired the shot). */
  | { type: 'defenseWrecked'; player: number; by: number; x: number; y: number }
  /** A planetary defense shot a flying shot down, and what that paid its owner. */
  | { type: 'shotdown'; player: number; x: number; y: number; vx: number; vy: number; points: number }
  | { type: 'split'; player: number; x: number; y: number }
  | { type: 'shield'; ship: number; x: number; y: number }
  /** Trick Shots Only: a shot was armed at (x, y) and can kill from now on. */
  | { type: 'armed'; player: number; x: number; y: number }
  /** Trick Shots Only: an unarmed shot flew through a ship and only warned it. */
  | { type: 'warning'; player: number; ship: number; x: number; y: number }
  /** Zeitzünder: a shot's fuse burnt down at (x, y). */
  | { type: 'blast'; player: number; x: number; y: number }
  /** Fusion: the shots of two players melted into one at (x, y). */
  | { type: 'fusion'; players: [number, number]; x: number; y: number }
  | { type: 'kill'; record: KillRecord }
  /** One shot took more than one ship in this volley: the chain number and what it paid. */
  | { type: 'multiKill'; player: number; kills: number; points: number; x: number; y: number }
  /** Extras paid to a player — for a kill (first blood, a bounty on the leader, revenge …) or at the end of the round (a comeback) — each with what it paid, shown at (x, y). */
  | { type: 'bonus'; player: number; bonuses: Bonus[]; x: number; y: number }
  | { type: 'collapse'; x: number; y: number }
  /** Sudden death has set in, as this round's kind of it. */
  | { type: 'suddenDeath'; kind: SuddenDeathKind }
  /** Sudden death: the red giant went supernova and took every ship with it. */
  | { type: 'supernova'; x: number; y: number; ships: { ship: number; x: number; y: number; angle: number }[]; planets: { x: number; y: number; radius: number; color: string }[] }
  | { type: 'killcam'; active: boolean; recording: boolean }
  | { type: 'freeFire' }
  | { type: 'roundEnd' }
  | { type: 'gameOver' };

/** Selected launch and simulated outcome for one normal CPU decision. */
export interface CpuDecisionReport extends CpuDecision {
  mode: Mode;
  round: number;
  player: number;
  shot: number;
}


/** An extra paid on top of the points, and what it paid. */
export type Bonus = Omit<BonusRecord, 'player'>;

/**
 * What a ship's card says before the shot: an extra a kill would pay, or the next step of the kill chain (which is not a logged kind).
 * A posthumous kill has no mark: the ship that would make it is gone, and its card is dimmed.
 */
/** `lastPlace` is no extra: it warns that a hit on the ship pays less (`SCORING.LAST_PLACE_HIT`), with no points of its own. */
export type MarkKind = Exclude<BonusKind, 'posthumous'> | 'chain' | 'lastPlace';
export interface Mark {
  kind: MarkKind;
  points: number;
}

/**
 * What the marks are read from, for a guest to read them as the host does: the round's kills so far, who shot whom in it and the rounds
 * before, and the scores it began with. All of it is on the screen already (kill feed, scoreboard), so it is sent to everybody; what
 * stays private is only which marks each person is shown.
 */
export interface MarkState {
  chain: [number, number][];
  firstBlood: boolean;
  killedBy: [number, number][];
  before: [number, number][][];
  roundScores: number[];
}

export interface MatchOptions {
  /** Attract mode (title screen): rounds continue on their own, forever. */
  attract?: boolean;
  /** Override the seats from the settings (used by attract mode). */
  seats?: Seat[];
  /** Fixed player names by player index (online matches) — they survive a rematch. */
  names?: string[];
  /** The symbol each player picked, by player index (online matches). */
  avatars?: Avatar[];
  /** Each seat's badge in an online game, in the same order. */
  badges?: (string | null)[];
  /** Fixed team per player index (online matches); `settings.teamMode` is the team count. */
  teams?: number[];
  /** Event Horizon online: every human aims at once instead of one after another at a shared keyboard. */
  simultaneous?: boolean;
  /** Played online, against the people of a room: the shot-down may bet on the round (with the room's rule on). */
  online?: boolean;
  /** A guest or somebody in the stands of an online game: the host's state says how big the field is, so this build is not asked (`setFieldSize`). */
  follower?: boolean;
  /**
   * The extras of extensions this match pays (`game/bonuses.ts`), by name. Without it every registered one is paid, as on this device.
   * An online game plays by the table's smallest set that the relay names in `game_start`; a replay by none.
   */
  bonuses?: readonly string[];
  /** Reproducible multi-round worlds, independent of planner random consumption. */
  seed?: number;
  /** Fly a recorded match again: the seats do what the script says and nothing else (see `replay`). */
  script?: ReplayScript;
  /** Finish CPU generators without a wall-clock budget, for deterministic simulation. */
  deterministicCpu?: boolean;
  /** Receives normal CPU planner decisions; console logging can also enable this path. */
  onCpuDecision?: (report: CpuDecisionReport) => void;
  /** Dev build, offline: rule ideas being tried before they are rules (see `experiments`). Online, in attract mode and in a replay they are ignored. */
  experiments?: readonly Experiment[];
  /**
   * Kinds of world and sun that extensions added, by name, which the worlds of this match may hold (`registerPlanetStyle`, `registerSunKind`). Left
   * out, the worlds are the game's own, for every seed. Online it is what every client at the table has and the relay's operator named.
   */
  worldStyles?: WorldStyles;
}

export interface CpuJob {
  planner: Generator<void, Aim> | null;
  target: Aim | null;
  settle: number;
  /** Power-ups: the planner found no hitting shot. Only known while the CPU holds a teleport, a plasma shot or a power-up of an extension that decides for itself (for that one it means the finished plan hits nobody, not just the first sweep). */
  blind?: boolean;
  /** The best shot the search found, before the aim error: what a power-up of an extension is asked about. Known when `blind` is. */
  searched?: Aim;
  rescueTried?: boolean;
  /** A placement could not be laid at its spot: the CPU shoots instead, rather than swinging back to the spot every frame. */
  placeFailed?: boolean;
}

/** How many sides these ships are on: lone players in a free for all, whole teams in a team match. */
export function sidesOf(ships: PlayerState[]): number {
  return new Set(ships.map((p) => (p.team === null ? `p${p.id}` : `t${p.team}`))).size;
}

/** Whether the person of this seat is there to take part: not gone, and not dropped out for now. */
export function atTable(p: PlayerState): boolean {
  return !p.left && !p.away;
}

/** Shot down this round with a person behind the ship: who may bet on the round. */
export function shotDown(p: PlayerState): boolean {
  return !p.alive && !p.cpu && atTable(p);
}

export function newPlayer(id: number, seat: number, kind: Exclude<Seat, 'off'>, team: number | null, target = false, fixedName?: string, avatar: Avatar | null = null, badge: string | null = null): PlayerState {
  const cpu = kind === 'human' ? null : kind;
  return {
    id,
    seat,
    avatar,
    badge,
    // A getter, so the name follows the UI language when it is switched mid-match.
    get name() {
      if (fixedName) return fixedName;
      if (target) return t('daily.target', { n: id });
      return cpu ? `CPU ${seat + 1}` : t('players.player', { n: seat + 1 });
    },
    cpu,
    shade: 0,
    get color() {
      if (target) return dangerColor();
      return this.team === null ? seatColor(seat) : teamColor(this.team, this.shade);
    },
    team,
    target,
    score: 0,
    angle: 0,
    power: AIM.DEFAULT_POWER,
    shots: 0,
    alive: true,
    locked: false,
    passed: false,
    powerUp: null,
    armed: false,
    left: false,
    away: false,
  };
}

/**
 * What a guest rebuilds a match from: everything the modes share (see `Match.baseSnapshot`). Each mode adds the fields of its own
 * turns on top, and is sent whole: the same keys the guests have always read.
 */
export interface MatchSnapshot extends Partial<KillcamSnapshot> {
  phase: Phase;
  phaseTime: number;
  clock: number;
  round: number;
  worldSeed?: number;
  totalRounds: number;
  hiddenPlanets: boolean;
  teamMode: number;
  players: PlayerState[];
  current: number;
  world: World;
  trails: Trail[];
  volley: VolleySnapshot | null;
  pickups?: Pickup[];
  power?: PowerUpState;
  killFeed: KillRecord[];
  lastKill: KillRecord | null;
  summary: RoundSummary | null;
  notice: { text: string; color: string; at: number } | null;
  settings: Settings;
  mayhem?: MayhemRound | null;
  revealEnd?: number;
  revealHeld?: boolean;
  anomalyAlert?: boolean;
  mayhemHistory?: MayhemRound[];
  roundStats: StatBook;
  matchStats: StatBook;
  scoreHistory: number[][];
  skipVote?: SkipVote | null;
  pause?: { resumeIn: number | null } | null;
  /** Phase time when a finished volley began waiting for its post-flight delay. */
  flightDoneAt?: number | null;
  bets: BetSnapshot;
  stands?: BetSnapshot;
  fans?: FanSnapshot;
  standsFans?: FanSnapshot;
  /** How many calls on the next shot each player got right this match (their cheers grow with it). */
  callsRight?: number[];
  crowd?: CrowdSeat[];
  /** What the marks on the cards are read from. */
  marks?: MarkState;
}
