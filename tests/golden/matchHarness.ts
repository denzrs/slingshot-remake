import { describe, it } from 'vitest';
import { cloneSettings, DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { createMatch } from '../../src/game';
import type { Anomaly } from '../../src/sim/config';
import type { GameMode } from '../../src/sim/modes';
import { checkGoldenSlice, hash, num } from './golden';

/**
 * Whole matches played by CPUs from a fixed seed, with the power-ups on: every flight, every kill, every placement and
 * every score of them goes into one hash. It catches what the single flights do not: the CPU's planning (which flies the
 * same physics a few thousand times before it fires), power-ups in use and the rounds that follow.
 */

const seats: Seat[] = ['hard', 'medium', 'medium', 'off', 'off', 'off'];
const MODES: GameMode[] = ['classic', 'horizon', 'solar'];
const SETS: { name: string; anomalies: Anomaly[] }[] = [
  { name: 'none', anomalies: [] },
  { name: 'pinball-fusion', anomalies: ['pinball', 'fusion'] },
  { name: 'white-unstable', anomalies: ['whiteHole', 'unstable'] },
  { name: 'trick-fuse', anomalies: ['trickShots', 'fuse'] },
];
const SEEDS = [11];
const DT = 1 / 60;

interface MatchCase {
  key: string;
  mode: GameMode;
  anomalies: Anomaly[];
  seed: number;
}

const CASES: MatchCase[] = [];
for (const mode of MODES) {
  for (const set of SETS) {
    // Pinball bounces in a world that turns under its sun amplify the last bits of a float until the CPUs' choices differ: the same match
    // ends in the same score on another Node version or CPU, with another list of events. The other eleven records hold across them.
    if (mode === 'solar' && set.name === 'pinball-fusion') continue;
    for (const seed of SEEDS) CASES.push({ key: `${mode}/${set.name}/${seed}`, mode, anomalies: set.anomalies, seed });
  }
}

const ALL_KEYS = CASES.map((c) => c.key);

/** Spread across worker files so the 11 full matches run in parallel instead of serially in one worker. */
export const GOLDEN_MATCH_FILES = 4;

/**
 * Balanced slice assignment (by recorded update count) so the two longest matches
 * (`solar/trick-fuse` and `horizon/white-unstable`) never share a worker.
 */
const SLICE_OF: Record<string, number> = {
  'solar/trick-fuse/11': 0,
  'classic/trick-fuse/11': 0,
  'horizon/white-unstable/11': 1,
  'solar/none/11': 1,
  'classic/pinball-fusion/11': 2,
  'horizon/none/11': 2,
  'solar/white-unstable/11': 2,
  'horizon/pinball-fusion/11': 3,
  'classic/white-unstable/11': 3,
  'horizon/trick-fuse/11': 3,
  'classic/none/11': 0,
};

function settings(mode: GameMode, anomalies: Anomaly[]): Settings {
  return { ...cloneSettings(DEFAULT_SETTINGS), rounds: 2, seats, powerUps: true, maxPlanets: 5, simultaneousShots: mode === 'classic', anomalies: [...anomalies] };
}

function play(mode: GameMode, anomalies: Anomaly[], seed: number): string {
  const rules = settings(mode, anomalies);
  const match = createMatch(mode, rules, { seats, seed, deterministicCpu: true, simultaneous: mode === 'horizon' || rules.simultaneousShots });
  const events: string[] = [];
  match.on((event) => events.push(JSON.stringify(event, (_, v: unknown) => (typeof v === 'number' ? Number(num(v, 2)) : v))));
  let updates = 0;
  while (match.phase !== 'gameOver' && updates < 400_000) {
    match.update(DT);
    updates++;
    // A round's end waits for somebody to move on: here nobody does, but the clock.
    if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
  }
  const scores = match.players.map((p) => p.score).join(',');
  return `${match.phase}:${updates}:${scores}:${hash(events.join('|'))}`;
}

export function defineGoldenMatchTests(slice: number): void {
  const own = CASES.filter((item, i) => (SLICE_OF[item.key] ?? (i % GOLDEN_MATCH_FILES)) === slice);
  describe(`golden matches (${slice + 1} of ${GOLDEN_MATCH_FILES})`, () => {
    it('play out as they played out when they were recorded', () => {
      const actual: Record<string, string> = {};
      for (const item of own) actual[item.key] = play(item.mode, item.anomalies, item.seed);
      checkGoldenSlice('matches', actual, ALL_KEYS);
    }, 120_000);
  });
}
