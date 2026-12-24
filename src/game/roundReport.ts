/**
 * What the host tells the relay as the game goes — each turn, and each round that ends — for the relay's statistics. Only numbers and the
 * seat they belong to: no names, nothing that says who is who. The relay takes it at face value, like
 * the daily board does, and keeps it for a week.
 */
import { FIELD, type FieldSize } from '../sim/config';
import type { RoundTitle } from './match';
import type { TipReport } from './bets';
import type { ReplayPlacement, SecretAnswer } from './replay';
import type { ShotRecord } from './shotLog';
import type { Best, BonusRecord, StatBook } from '../data/stats';

/** One seat's round. Indexed like the players of the match. */
export interface SeatReport {
  score: number;
  /** Shots fired this round. */
  shots: number;
  kills: number;
  swingbys: number;
  grazes: number;
  ownGoals: number;
  pickups: number;
  saves: number;
  /** The seat's planetary defenses: missiles fired, enemy shots brought down, and ships hit by a missile that lost its shot. */
  missiles: number;
  intercepts: number;
  strayKills: number;
  /** The anomalies' and the loop's counts: planets the seat's shots broke apart (Unstable), times they came off a planet
   * (Pinball), shots armed (Trick Shots Only), times carried across the field (Loop) and sent back by a black hole (White Hole). */
  shatters: number;
  bumps: number;
  arms: number;
  loops: number;
  returns: number;
  alive: boolean;
}

/** A round's record and the seat that set it; the shot behind it stays at home. */
export interface RecordReport {
  player: number;
  value: number;
}

export interface RoundReport {
  /** 1 for the first round of the match. */
  round: number;
  title: RoundTitle;
  /** The last ship standing, if there was exactly one. */
  survivor: number | null;
  /** The winning team in a team game. */
  team: number | null;
  /** Seconds of match clock the round took. */
  seconds: number;
  planets: number;
  /** How many turns (volleys) the round took: the relay checks the turn reports it kept against it. */
  turns: number;
  players: SeatReport[];
  /** The tips and bets of the shot-down players and of the stands that were judged in this round; left out when there were none. */
  tips?: TipReport[];
  /** The extras paid in the round (first blood, a bounty …), in the order they were paid: always sent, empty when there were none. */
  bonuses: BonusRecord[];
  /** The field the match is played on, for a replay; left out for `FIELD`. */
  field?: FieldSize;
  /** A game that keeps secrets: what the seats answered in secret up to this round, for a replay. Left out for any other game. */
  secrets?: SecretAnswer[];
  records: {
    longestShot?: RecordReport;
    fastestKill?: RecordReport;
    bestHit?: RecordReport;
    closeCall?: RecordReport;
    sniper?: RecordReport;
  };
}

/** One turn: the shots just flown, and where the scores stand after them. */
export interface TurnReport {
  round: number;
  /** 1 for the first turn of the round. */
  turn: number;
  players: { score: number; alive: boolean }[];
  /** The line of each shot: its aim exactly as aimed. */
  shots: ShotRecord[];
  /** The power-ups laid on the field before the turn's shots, in the order they were made. */
  placements: ReplayPlacement[];
}

/** A ship whose person is away (`away`) is off the field: it is not reported as still in. */
const stillIn = (p: { alive: boolean; away?: boolean }): boolean => p.alive && !p.away;

export interface TurnSource {
  round: number;
  players: readonly { score: number; alive: boolean; away?: boolean }[];
  shotLog: { turn: number; ofTurn(): ShotRecord[]; placementsOfTurn(): ReplayPlacement[] };
}

export function turnReport(match: TurnSource): TurnReport {
  return {
    round: match.round,
    turn: match.shotLog.turn,
    players: match.players.map((p) => ({ score: Math.round(p.score), alive: stillIn(p) })),
    // The aim goes as it was aimed, to the last decimal: a replay has to fly the same flight.
    shots: match.shotLog.ofTurn().map((s) => ({ ...s, points: Math.round(s.points) })),
    placements: match.shotLog.placementsOfTurn(),
  };
}

/** The slice of a match a report is read from. */
export interface ReportSource {
  round: number;
  roundSeconds: number;
  roundStats: StatBook;
  summary: { title: RoundTitle; survivor: number | null; team: number | null } | null;
  players: readonly { score: number; shots: number; alive: boolean; away?: boolean }[];
  world: { planets: readonly unknown[]; width?: number; height?: number };
  shotLog: { turn: number };
  /** The shot-down players' tipping game and the stands'. */
  bets?: { judged: readonly TipReport[] };
  stands?: { judged: readonly TipReport[] };
}

const RECORDS = ['longestShot', 'fastestKill', 'bestHit', 'closeCall', 'sniper'] as const;

const round1 = (n: number): number => Math.round(n * 10) / 10;

const record = (best: Best | null): RecordReport | undefined => (best && Number.isFinite(best.value) ? { player: best.player, value: round1(best.value) } : undefined);

export function roundReport(match: ReportSource): RoundReport {
  const book = match.roundStats;
  const records: RoundReport['records'] = {};
  for (const kind of RECORDS) {
    const found = record(book[kind]);
    if (found) records[kind] = found;
  }
  const tips = [...(match.bets?.judged ?? []), ...(match.stands?.judged ?? [])];
  return {
    round: match.round,
    title: match.summary?.title ?? 'noneLeft',
    survivor: match.summary?.survivor ?? null,
    team: match.summary?.team ?? null,
    seconds: round1(match.roundSeconds),
    planets: match.world.planets.length,
    turns: match.shotLog.turn,
    players: match.players.map((p, i) => ({
      score: Math.round(p.score),
      shots: p.shots,
      kills: book.kills[i] ?? 0,
      swingbys: book.swingbys[i] ?? 0,
      grazes: book.grazes[i] ?? 0,
      ownGoals: book.ownGoals[i] ?? 0,
      pickups: book.pickups?.[i] ?? 0,
      saves: book.saves?.[i] ?? 0,
      missiles: book.missiles?.[i] ?? 0,
      intercepts: book.intercepts?.[i] ?? 0,
      strayKills: book.strayKills?.[i] ?? 0,
      shatters: book.shatters?.[i] ?? 0,
      bumps: book.bumps?.[i] ?? 0,
      arms: book.arms?.[i] ?? 0,
      loops: book.loops?.[i] ?? 0,
      returns: book.returns?.[i] ?? 0,
      alive: stillIn(p),
    })),
    ...(tips.length ? { tips } : {}),
    ...(match.world.width && match.world.width !== FIELD.width ? { field: { width: match.world.width, height: match.world.height! } } : {}),
    bonuses: (book.bonuses ?? []).map((b) => ({ ...b, points: Math.round(b.points) })),
    records,
  };
}
