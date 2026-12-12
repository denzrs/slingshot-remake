import { describe, expect, it } from 'vitest';
import { ClassicMatch } from '../../src/game/classic';
import { MAX_SECRET_ANSWERS, type ReplayScript, type SecretAnswer } from '../../src/game/replay';
import { roundReport, turnReport } from '../../src/game/roundReport';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';

const seats: Seat[] = ['hard', 'medium', 'medium', 'off', 'off', 'off'];
const settings = { ...DEFAULT_SETTINGS, rounds: 3, seats };
const options = { seats, seed: 5, deterministicCpu: true };
const DT = 1 / 30;

/** A game whose score depends on what the seats answered, so a replay that does not give the answers back comes out differently. */
class Wager extends ClassicMatch {
  private wagers = new Map<number, number>();

  constructor(options2: ConstructorParameters<typeof ClassicMatch>[1]) {
    super(settings, options2);
    // At a turn's end the wagers are paid, as the mode's own rule: a pure function of what was answered and the turn.
    this.onTurnEnd(() => {
      for (const [seat, wager] of this.wagers) this.players[seat].score += wager * 10;
      this.wagers.clear();
    });
  }

  receiveSecret(seat: number, value: unknown): void {
    if (typeof value === 'number' && this.players[seat]) this.wagers.set(seat, value);
  }
}

interface Game {
  match: Wager;
  reports: ReturnType<typeof turnReport>[];
  answers: SecretAnswer[];
  rounds: ReturnType<typeof roundReport>[];
}

/** Plays a match through, with seats answering at the moments `act` picks, as the host would hear them. */
function host(act: (match: Wager, n: number) => void): Game {
  const match = new Wager(options);
  match.newMatch();
  const game: Game = { match, reports: [], answers: [], rounds: [] };
  match.onTurnEnd(() => game.reports.push(turnReport(match)));
  match.on((event) => {
    if (event.type !== 'roundEnd') return;
    game.rounds.push(roundReport(match));
    game.answers.push(...(match.takeSecrets(match.round) ?? []));
  });
  for (let i = 0, n = 0; i < 200_000 && match.phase !== 'gameOver'; i++) {
    act(match, n++);
    match.update(DT);
    if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
  }
  expect(match.phase).toBe('gameOver');
  return game;
}

function replay(game: Game, secrets: SecretAnswer[] | undefined): Wager {
  const script: ReplayScript = {
    ...(secrets ? { secrets: JSON.parse(JSON.stringify(secrets)) } : {}),
    turns: game.reports.map((t) => ({
      round: t.round,
      turn: t.turn,
      placements: t.placements,
      shots: t.shots.filter((s) => !s.fork).map((s) => ({ player: s.player, angle: s.angle, power: s.power, rider: s.rider, splitAt: s.splitAt })),
    })),
  };
  const again = new Wager({ ...options, script });
  again.newMatch();
  for (let i = 0; i < 200_000 && again.phase !== 'gameOver' && again.replayState === 'playing'; i++) {
    again.update(DT);
    if (again.phase === 'roundOver' && again.phaseTime > 1 && !again.replaying) again.advance();
  }
  return again;
}

/** Seat 1 answers while a turn is being aimed, seat 2 while it is in the air, seat 0 between two rounds: all three moments, once each. */
function answering(): (match: Wager, n: number) => void {
  const done = new Set<string>();
  const once = (key: string, then: () => void): void => {
    if (done.has(key)) return;
    done.add(key);
    then();
  };
  return (match, n) => {
    const at = `${match.round}:${match.shotLog.turn}`;
    if (match.phase === 'aiming') once(`aim ${at}`, () => match.hearSecret(1, (n % 4) + 1));
    if (match.phase === 'flying' && match.phaseTime > 0.1) once(`fly ${at}`, () => match.hearSecret(2, 7));
    if (match.phase === 'roundOver') once(`over ${at}`, () => match.hearSecret(0, 2));
  };
}

describe('what the seats answered in secret goes into the recording and comes back in a replay', () => {
  it('flies the game again the way it was played, answers given at the same moments', () => {
    const game = host(answering());
    expect(game.answers.length).toBeGreaterThan(6);
    // The three moments of a turn were all there.
    expect(new Set(game.answers.map((a) => a.when))).toEqual(new Set(['aiming', 'flight', 'between']));
    expect(game.answers.filter((a) => a.when === 'flight').every((a) => typeof a.at === 'number')).toBe(true);
    // Each answer came with the round it was reported in, in the order it was heard.
    for (const [i, report] of game.rounds.entries()) expect(report.round).toBe(i + 1);
    const again = replay(game, game.answers);
    expect(again.replayState).not.toBe('drifted');
    expect(again.phase).toBe('gameOver');
    expect(again.players.map((p) => p.score)).toEqual(game.match.players.map((p) => p.score));
  });

  it('would come out differently without them, so the replay above proves the answers were given', () => {
    const game = host(answering());
    const without = replay(game, undefined);
    expect(without.players.map((p) => p.score)).not.toEqual(game.match.players.map((p) => p.score));
  });

  it('hands a round\'s answers over once: the next report holds the next round\'s', () => {
    const match = new Wager(options);
    match.newMatch();
    match.hearSecret(1, 3);
    match.hearSecret(2, 4);
    const first = match.takeSecrets(1);
    expect(first?.map((a) => [a.round, a.turn, a.player, a.value, a.when])).toEqual([
      [1, 1, 1, 3, 'aiming'],
      [1, 1, 2, 4, 'aiming'],
    ]);
    expect(match.takeSecrets(1)).toEqual([]);
  });

  it('keeps what it heard in a replay out of its recording: a replay has nothing to report', () => {
    const game = host(answering());
    const again = replay(game, game.answers);
    again.hearSecret(1, 5);
    expect(again.takeSecrets(99)).toEqual([]);
  });

  it('reports none when more came than a round report carries, so the relay marks the game as no replay', () => {
    const match = new Wager(options);
    match.newMatch();
    for (let i = 0; i <= MAX_SECRET_ANSWERS; i++) match.hearSecret(1, 3);
    expect(match.takeSecrets(1)).toBeUndefined();
    // A rematch starts afresh.
    match.newMatch();
    match.hearSecret(1, 3);
    expect(match.takeSecrets(1)).toHaveLength(1);
  });
});
