import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatch, type ClassicMatch } from '../../src/game';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import type { CpuDesk } from '../../src/game/cpu-desk';
import * as ai from '../../src/sim/ai';

afterEach(() => vi.restoreAllMocks());

function desk(ships: number, deterministicCpu = false): { cpu: CpuDesk; ids: number[] } {
  const seats: Seat[] = Array.from({ length: ships }, () => 'medium');
  const settings = { ...DEFAULT_SETTINGS, seats: DEFAULT_SETTINGS.seats.map((_, i): Seat => (i < ships ? 'medium' : 'off')), powerUps: false, menuBackground: false };
  const match = createMatch('classic', settings, { seats, seed: 11, deterministicCpu }) as ClassicMatch;
  return { cpu: (match as unknown as { cpu: CpuDesk }).cpu, ids: match.players.map((p) => p.id) };
}

/** Planners that never finish (or do after `ends` steps), each step costing `cost` ms of a clock that only they move. */
function fakePlanners(cost: number, ends: Record<number, number> = {}) {
  let now = 0;
  const steps: number[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(ai, 'planShot').mockImplementation(function* (_world, id) {
    for (let n = 0; n < (ends[id] ?? Infinity); n++) {
      now += cost;
      steps.push(id);
      yield;
    }
    return { angle: id, power: 50 };
  });
  return { steps, at: () => now };
}

const counts = (steps: number[], ids: number[]): number[] => ids.map((id) => steps.filter((s) => s === id).length);

describe('the time budget of the CPUs', () => {
  const nine = [0, 1, 2, 3, 4, 5, 6, 7, 8];

  it('ends a call within one step of its budget, however many CPUs there are', () => {
    const clock = fakePlanners(3);
    const { cpu } = desk(6);
    cpu.run([0, 1, 2, 3, 4, 5], 8, 1);
    expect(clock.at()).toBe(9);
    expect(clock.steps).toEqual([0, 1, 2]);
  });

  it('gives the steps out in turn over the calls', () => {
    const clock = fakePlanners(3);
    const { cpu } = desk(6);
    const ids = nine.slice(0, 6);
    for (let call = 0; call < 25; call++) {
      cpu.run(ids, 8, 1);
      const n = counts(clock.steps, ids);
      expect(Math.max(...n) - Math.min(...n)).toBeLessThanOrEqual(1);
    }
    expect(clock.steps).toHaveLength(75);
  });

  it('passes over a CPU that has finished or locked in, and goes on with the next one', () => {
    const clock = fakePlanners(3, { 1: 1 });
    const { cpu } = desk(6);
    cpu.run([0, 1, 2, 3, 4, 5], 6, 1); // 0, 1
    cpu.run([0, 1, 2, 3, 4, 5], 6, 1); // 2, 3
    // 3 locks in and leaves the list: 4 is next all the same. 1 is asked once more and ends there, without a cost.
    cpu.run([0, 1, 2, 4, 5], 6, 1);
    cpu.run([0, 1, 2, 4, 5], 9, 1);
    expect(clock.steps).toEqual([0, 1, 2, 3, 4, 5, 0, 2, 4]);
    expect(cpu.job(1)?.target).toEqual({ angle: 1, power: 50 });
  });

  it('takes one step even when the budget is smaller than it', () => {
    const clock = fakePlanners(30);
    const { cpu } = desk(6);
    cpu.run([0, 1, 2], 8, 1);
    cpu.run([0, 1, 2], 0, 1);
    expect(clock.steps).toEqual([0, 1]);
  });

  it('returns when there is nothing left to plan', () => {
    fakePlanners(1, { 0: 2, 1: 2 });
    const { cpu } = desk(2);
    cpu.run([0, 1], 1000, 1);
    cpu.run([0, 1], 1000, 1);
    expect(cpu.job(0)?.target).toBeTruthy();
    expect(cpu.job(1)?.target).toBeTruthy();
  });

  it('settles on the same aim whether the planning took one call or many', () => {
    const whole = desk(3, true);
    whole.cpu.run(whole.ids, 8, 0.8);
    const sliced = desk(3);
    let calls = 0;
    do {
      sliced.cpu.run(sliced.ids, 0, 0.8);
      calls++;
    } while (sliced.ids.some((id) => !sliced.cpu.job(id)!.target));
    expect(calls).toBeGreaterThan(sliced.ids.length);
    for (const id of sliced.ids) expect(sliced.cpu.job(id)!.target).toEqual(whole.cpu.job(id)!.target);
  }, 30_000);
});
