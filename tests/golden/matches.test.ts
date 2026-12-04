import { describe, it } from 'vitest';
import { cloneSettings, DEFAULT_SETTINGS, type Seat, type Settings } from '../../src/data/settings';
import { createMatch } from '../../src/game';
import type { Anomaly } from '../../src/sim/config';
import type { GameMode } from '../../src/sim/modes';
import { checkGolden, hash, num } from './golden';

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

describe('golden matches', () => {
  it('play out as they played out when they were recorded', () => {
    const actual: Record<string, string> = {};
    for (const mode of MODES) {
      for (const set of SETS) {
        // Pinball bounces in a world that turns under its sun amplify the last bits of a float until the CPUs' choices differ: the same match
        // ends in the same score on another Node version or CPU, with another list of events. The other eleven records hold across them.
        if (mode === 'solar' && set.name === 'pinball-fusion') continue;
        for (const seed of SEEDS) actual[`${mode}/${set.name}/${seed}`] = play(mode, set.anomalies, seed);
      }
    }
    checkGolden('matches', actual);
  }, 300_000);
});
