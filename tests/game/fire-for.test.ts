import { describe, expect, it } from 'vitest';
import { ClassicMatch, type GameEvent } from '../../src/game';
import { startSession, testSettings } from '../../src/extensions/testing';

/**
 * A mode that plans a CPU's shot by itself: the core's planner is held back on a CPU's turn, and the test (standing for the mode's own
 * search) sets the aim and asks the match to fire it.
 */
class Planner extends ClassicMatch {
  protected updatePhase(dt: number): void {
    if (this.phase === 'aiming' && this.players[this.current]?.cpu) return;
    super.updatePhase(dt);
  }

  fireSeat(id: number): void {
    this.fireFor(id);
  }
}

/** The match at the start of the CPU's first turn: the human (seat 0) has shot, the CPU (seat 1) is on turn and aiming. */
function atCpuTurn() {
  const session = startSession((settings) => new Planner(settings, { seed: 5 }), testSettings({ rounds: 2 }));
  const { match } = session;
  expect(session.until((m) => m.isHumanTurn)).toBe(true);
  expect(session.shoot(0, 40)).toBe(true);
  expect(session.until((m) => m.phase === 'aiming' && m.current === 1 && !m.revealing)).toBe(true);
  expect(match.players[1].cpu).not.toBeNull();
  return { session, match };
}

describe('fireFor: a subclass fires the aim set on a CPU seat', () => {
  it('fires the set aim on its turn and leaves the seat a CPU before, during and after', () => {
    const { session, match } = atCpuTurn();
    const cpu = match.players[1];
    const level = cpu.cpu;
    const seen: unknown[] = [];
    match.on((event: GameEvent) => {
      if (event.type === 'fire') seen.push(match.players[event.player].cpu);
    });
    const fired = session.events.filter((event) => event.type === 'fire').length;
    const shots = cpu.shots;

    cpu.angle = 180;
    cpu.power = 55;
    match.fireSeat(1);

    expect(cpu.cpu).toBe(level);
    expect(seen).toEqual([level]);
    expect(match.phase).toBe('flying');
    expect(cpu.shots).toBe(shots + 1);
    expect(session.events.filter((event) => event.type === 'fire')).toHaveLength(fired + 1);
    expect([cpu.angle, cpu.power]).toEqual([180, 55]);
    session.until((m) => m.phase !== 'flying');
    expect(cpu.cpu).toBe(level);
  });

  it('does nothing for a seat that is not on turn', () => {
    const { session, match } = atCpuTurn();
    const fired = session.events.filter((event) => event.type === 'fire').length;
    const shots = match.players.map((p) => p.shots);

    match.fireSeat(0);

    expect(match.phase).toBe('aiming');
    expect(match.current).toBe(1);
    expect(session.events.filter((event) => event.type === 'fire')).toHaveLength(fired);
    expect(match.players.map((p) => p.shots)).toEqual(shots);
    expect(match.players[1].cpu).not.toBeNull();
  });

  it('does nothing for a CPU seat while a person is on turn', () => {
    const session = startSession((settings) => new Planner(settings, { seed: 5 }), testSettings({ rounds: 2 }));
    expect(session.until((m) => m.isHumanTurn)).toBe(true);
    const { match } = session;

    match.fireSeat(1);

    expect(match.phase).toBe('aiming');
    expect(match.current).toBe(0);
    expect(session.events.some((event) => event.type === 'fire')).toBe(false);
  });

  it('starts no second shot while one is in the air', () => {
    const { session, match } = atCpuTurn();
    match.fireSeat(1);
    expect(match.phase).toBe('flying');
    const fired = session.events.filter((event) => event.type === 'fire').length;

    match.fireSeat(1);

    expect(session.events.filter((event) => event.type === 'fire')).toHaveLength(fired);
  });

  it('leaves commitPlayer and canAim as they were: a CPU seat is still not a person to steer', () => {
    const { session, match } = atCpuTurn();
    const cpu = match.players[1];
    const aim = [cpu.angle, cpu.power];
    const fired = session.events.filter((event) => event.type === 'fire').length;

    expect(match.canAim(1)).toBe(false);
    match.commitPlayer(1);
    match.adjustPlayer(1, 10, 5);
    match.setPlayerAim(1, 90, 90);

    expect(match.phase).toBe('aiming');
    expect([cpu.angle, cpu.power]).toEqual(aim);
    expect(session.events.filter((event) => event.type === 'fire')).toHaveLength(fired);
  });
});
