import { afterEach, describe, expect, it } from 'vitest';
import { ReplayDriver, type ReplayDeps } from '../../src/game/replay-driver';
import type { PlayerState } from '../../src/game/match-types';
import { ShotLog } from '../../src/game/shotLog';
import { registerPowerUp, unregisterPowerUp } from '../../src/sim/powerups';
import type { VolleyShot } from '../../src/sim/volley';

const GHOST = 'mine:ghost';
const shot = (owner: number) => ({ owner, stray: false }) as unknown as VolleyShot;
const aim = { angle: 40, power: 60 } as never;

afterEach(() => void unregisterPowerUp(GHOST));

describe('the rider a shot log reports', () => {
  it('names the power-up of an extension that was armed when the shot was fired, as it does the game\'s own', () => {
    registerPowerUp({ id: GHOST, weight: 1 });
    const log = new ShotLog();
    log.carry(0, GHOST, true);
    log.carry(1, 'plasma', true);
    log.carry(2, GHOST, false);
    log.launched([shot(0), shot(1), shot(2)], [aim, aim, aim]);
    expect(log.shots.map((s) => [s.rider, s.powerUp])).toEqual([
      [GHOST, GHOST],
      ['plasma', 'plasma'],
      [null, null],
    ]);
  });

  it('leaves out a power-up that is not registered here, and the ones that ride on nothing', () => {
    const log = new ShotLog();
    log.carry(0, GHOST, true);
    log.carry(1, 'splitter', true);
    log.launched([shot(0), shot(1)], [aim, aim]);
    expect(log.shots.map((s) => s.rider)).toEqual([null, null]);
  });
});

describe('a replay that carries the rider of an extension', () => {
  const deps = {} as ReplayDeps;
  const player = (powerUp: PlayerState['powerUp']) => ({ id: 0, powerUp, armed: false, passed: false, angle: 0, power: 0 }) as PlayerState;
  const turn = (rider: string | null) => ({ round: 1, turn: 1, placements: [], shots: [{ player: 0, angle: 10, power: 50, rider: rider as 'plasma' | null, splitAt: null }] });

  it('arms the held power-up, and drifts when the match does not hold the one the recording says', () => {
    registerPowerUp({ id: GHOST, weight: 1 });
    const driver = new ReplayDriver({ turns: [turn(GHOST)] }, deps);
    const holder = player(GHOST);
    expect(driver.stage(turn(GHOST), [holder])).toBe(true);
    expect(holder.armed).toBe(true);
    // The same shot without it was fired plain.
    const plain = player(GHOST);
    expect(new ReplayDriver({ turns: [turn(null)] }, deps).stage(turn(null), [plain])).toBe(true);
    expect(plain.armed).toBe(false);
    // Holding nothing the recording rode with is a game that has drifted.
    const empty = player(null);
    const drifting = new ReplayDriver({ turns: [turn(GHOST)] }, deps);
    expect(drifting.stage(turn(GHOST), [empty])).toBe(false);
    expect(drifting.state).toBe('drifted');
  });
});
