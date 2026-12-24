import { afterEach, describe, expect, it } from 'vitest';
import { createChallenge, createMatch, registerGameMode, unregisterGameMode, ClassicMatch, type GameModeDefinition, type HorizonMatch, type Match, type MatchOptions } from '../../src/game';
import { Training } from '../../src/game/training';
import { turnReport, roundReport } from '../../src/game/roundReport';
import { orbitLimits } from '../../src/sim/world';
import { dailyChallenge } from '../../src/sim/challenge';
import { FIELD, FIELD_MAX, HORIZON, SOLAR, fieldSizeFor, fitFieldSize, setFieldSize, setSeatLimit, DEFAULT_SEATS } from '../../src/sim/config';
import { packWireMessage, unpackWireMessage } from '../../src/net/messagepack';
import { netMatch, type NetGame } from '../../src/net/netMatch';
import { SnapshotDecoder, SnapshotEncoder } from '../../src/net/netsync';
import { cloneSettings, DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';

const BIG = { width: 1600, height: 1000 };
const seats: Seat[] = Array.from({ length: 10 }, () => 'medium' as const);
const settings = { ...cloneSettings(DEFAULT_SETTINGS), seats, rounds: 1, maxPlanets: 6 };
const options: MatchOptions = { seats, seed: 11, deterministicCpu: true };

const big = (): void => {
  setSeatLimit(10);
  setFieldSize(({ ships }) => (ships > 8 ? BIG : null));
};
afterEach(() => {
  setFieldSize(null);
  setSeatLimit(DEFAULT_SEATS);
});

const size = (match: Match) => ({ width: match.world.width, height: match.world.height });

function play(match: Match): ReturnType<typeof turnReport>[] {
  const reports: ReturnType<typeof turnReport>[] = [];
  match.onTurnEnd(() => reports.push(turnReport(match)));
  for (let step = 0; step < 200_000 && match.phase !== 'gameOver' && !(match.replaying && match.replayState !== 'playing'); step++) {
    match.update(1 / 30);
    if (match.phase === 'roundOver' && match.phaseTime > 1 && !match.replaying) match.advance();
  }
  return JSON.parse(JSON.stringify(reports));
}

describe('the size a build asks for', () => {
  it('is the usual one without a call', () => {
    expect(fieldSizeFor('classic', 10)).toEqual(FIELD);
  });

  it('is brought to a size a match can be played on', () => {
    expect(fitFieldSize({ width: 1440, height: 900 })).toEqual({ width: 1440, height: 900 });
    expect(fitFieldSize({ width: 100, height: 100 })).toEqual(FIELD);
    expect(fitFieldSize({ width: 5000, height: 5000 })).toEqual(FIELD_MAX);
    expect(fitFieldSize({ width: 1290, height: 800 })).toEqual({ width: 1360, height: 850 });
    expect(fitFieldSize({ width: 1280, height: 1000 })).toEqual(BIG);
    expect(fitFieldSize({ width: NaN, height: 900 })).toEqual(FIELD);
  });

  it('is asked with the mode, an extension mode by its own id, and the number of ships', () => {
    const asked: unknown[] = [];
    setFieldSize((match) => (asked.push(match), null));
    createMatch('classic', settings, options);
    registerGameMode({ id: 'my-ext:big', family: 'classic', name: { de: 'Groß', en: 'Big' }, create: (s: Settings, o: MatchOptions) => new ClassicMatch(s, o) } as unknown as GameModeDefinition);
    createMatch('my-ext:big' as never, settings, options);
    unregisterGameMode('my-ext:big');
    expect(asked).toEqual([{ mode: 'classic', ships: seats.length }, { mode: 'my-ext:big', ships: seats.length }]);
  });

  it('is not asked for the daily, training or the title screen', () => {
    setFieldSize(() => BIG);
    expect(size(createChallenge(cloneSettings(DEFAULT_SETTINGS), dailyChallenge('2026-12-24')))).toEqual(FIELD);
    expect(size(createMatch('classic', settings, { ...options, attract: true }))).toEqual(FIELD);
    expect(size(new Training(cloneSettings(DEFAULT_SETTINGS)).match)).toEqual(FIELD);
  });
});

describe('a match on a bigger field', () => {
  it.each(['classic', 'horizon', 'solar'] as const)('%s: uses it, is played to the end and flies the same again', (mode) => {
    big();
    const opts = { ...options, simultaneous: mode === 'horizon' };
    const match = createMatch(mode, settings, opts);
    expect(size(match)).toEqual(BIG);
    // Out beyond where the usual field would have its ships: round the rim, and in a Solar System on the wider orbits.
    const far = mode === 'solar' ? SOLAR.OUTER_ORBIT : FIELD.height / 2;
    const centre = { x: BIG.width / 2, y: BIG.height / 2 };
    expect(Math.max(...match.world.ships.map((s) => Math.hypot((s.x - centre.x) / SOLAR.STRETCH, s.y - centre.y)))).toBeGreaterThan(far);
    const reports = play(match);
    expect(match.phase).toBe('gameOver');
    expect(roundReport(match).field).toEqual(BIG);

    // The recording keeps its size, whatever the build asks for by now.
    setFieldSize(null);
    const script = {
      field: roundReport(match).field,
      turns: reports.map((r) => ({ round: r.round, turn: r.turn, placements: r.placements, shots: r.shots.filter((s) => !s.fork) })),
    };
    const again = createMatch(mode, settings, { ...opts, script });
    expect(size(again)).toEqual(BIG);
    const replayed = play(again);
    expect(again.replayState).not.toBe('drifted');
    expect(replayed.map((r) => r.players)).toEqual(reports.map((r) => r.players));
  }, 60_000);

  it('scales the orbits of a Solar System and the hole of Event Horizon with it', () => {
    expect(orbitLimits(BIG)).toEqual({ inner: SOLAR.INNER_ORBIT * 1.25, outer: SOLAR.OUTER_ORBIT * 1.25 });
    expect(orbitLimits(FIELD)).toEqual({ inner: SOLAR.INNER_ORBIT, outer: SOLAR.OUTER_ORBIT });
    big();
    const match = createMatch('horizon', settings, options) as HorizonMatch;
    expect(match.world.holes[0].radius).toBe(HORIZON.START_RADIUS * 1.25);
    expect(match.nextHoleRadius).toBe((HORIZON.START_RADIUS + HORIZON.GROWTH + HORIZON.GROWTH_ACCEL) * 1.25);
  });

  it('is shown by a guest whose build asks for no size, and by one whose build asks for another', () => {
    big();
    const host = createMatch('classic', settings, options) as ClassicMatch;
    const state = new SnapshotDecoder().apply(new SnapshotEncoder().encode(host.snapshot()))!;
    const game: NetGame = { gameMode: 'classic', mode: 'ffa', seed: options.seed!, players: seats.map(() => ({ cpu: 'medium', team: null })) };
    for (const own of [null, () => ({ width: 1920, height: 1200 })]) {
      setFieldSize(own);
      const guest = netMatch(game, settings, { online: true, follower: true }) as ClassicMatch;
      expect(size(guest)).toEqual(FIELD);
      guest.restoreSnapshot(structuredClone(state) as never);
      expect(size(guest)).toEqual(BIG);
    }
  });

  it('crosses the wire, and a size no match can be played on does not', () => {
    const state = (width: number, height: number) => ({ type: 'state', seq: 1, patch: { world: { width, height } }, events: [] });
    expect(unpackWireMessage(packWireMessage(state(1920, 1200)))).toEqual(state(1920, 1200));
    for (const [width, height] of [[2000, 1250], [640, 400], [1600, 900]]) {
      expect(() => unpackWireMessage(packWireMessage(state(width, height))), `${width} x ${height}`).toThrow();
    }
  });

  it('is left out of the report of a game on the usual one', () => {
    const match = createMatch('classic', settings, options);
    expect(roundReport(match)).not.toHaveProperty('field');
  });
});
