import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { createMatch, type Match } from '../../src/game';
import { registerMechanic, unregisterMechanic } from '../../src/sim/mechanics';

const seats: Seat[] = ['human', 'easy', 'off', 'off', 'off', 'off'];

/** The shot of the player on turn, flown to its end from a fixed aim on a fixed field: where its trail stops. */
function endOfShot(extra: boolean): string {
  const match: Match = createMatch('classic', { ...DEFAULT_SETTINGS, seats, maxPlanets: 4 }, { seats, seed: 9, deterministicCpu: true });
  match.extraMechanics = extra;
  match.players[0].angle = 30;
  match.players[0].power = 70;
  match.commit();
  for (let i = 0; i < 60 * 30 && match.phase === 'flying'; i++) match.update(1 / 60);
  const points = match.trails.find((t) => t.owner === 0)?.points ?? [];
  return points.slice(-2).map((v) => v.toFixed(2)).join(',');
}

afterEach(() => {
  unregisterMechanic('push-test');
});

describe('mechanics from outside the game in a match', () => {
  it('act only in a match that was set to stay on this device', () => {
    const plain = endOfShot(false);
    registerMechanic({ id: 'push-test', applies: () => true, force: (_shot, pull) => { pull.ay += 150; } });
    expect(endOfShot(false)).toBe(plain);
    expect(endOfShot(true)).not.toBe(plain);
  });

  it('are off by default', () => {
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats, maxPlanets: 4 }, { seats, seed: 9 });
    expect(match.extraMechanics).toBe(false);
    expect(match.rules.extra).toBeUndefined();
    match.extraMechanics = true;
    expect(match.rules.extra).toBe(true);
  });
});
