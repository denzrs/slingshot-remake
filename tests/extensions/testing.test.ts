import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicMatch } from '../../src/game';
import { FRAME, startSession, testSettings } from '../../src/extensions/testing';

/** A match of an extension's own kind: Classic whose planets are all gone, so a shot flies straight. */
class Open extends ClassicMatch {
  startRound(): void {
    super.startRound();
    this.world.planets = [];
  }
}

const open = (patch = {}) => startSession((settings) => new Open(settings, { seed: 5 }), testSettings({ rounds: 2, ...patch }));

describe('the test session of a match of your own', () => {
  it('starts the match the game\'s way, with two seats and the sounds off', () => {
    const { match } = open();
    expect(match).toBeInstanceOf(Open);
    expect(match.players).toHaveLength(2);
    expect(match.round).toBe(1);
    expect(match.world.planets).toHaveLength(0);
    expect(testSettings().menuSounds).toBe(false);
    expect(testSettings({ seats: ['human', 'human', 'off', 'off', 'off', 'off'] }).seats[1]).toBe('human');
  });

  it('runs frames, and notes every event the match told', () => {
    const session = open();
    const before = session.match.clock;
    session.run(1);
    expect(session.match.clock - before).toBeCloseTo(1, 1);
    session.shoot(0, 40);
    expect(session.events.some((event) => event.type === 'fire')).toBe(true);
  });

  it('aims and fires a shot, runs until its flight is over, and says so when it is not a human\'s turn to aim', () => {
    const session = open();
    // The human is on turn at the start of a round, once the announcement is over.
    expect(session.until((m) => m.isHumanTurn)).toBe(true);
    expect(session.shoot(0, 40)).toBe(true);
    expect(session.match.phase).not.toBe('flying');
    expect(session.events.filter((event) => event.type === 'fire')).toHaveLength(1);
    // While the CPU shoots it is nobody's turn to aim.
    session.until((m) => !m.isHumanTurn);
    expect(session.shoot(0, 40)).toBe(false);
  });

  it('presses the keys the page presses: the arrows aim, Enter fires', () => {
    const session = open();
    session.until((m) => m.isHumanTurn);
    const player = session.match.players[session.match.current];
    session.aim(90, 50);
    expect([player.angle, player.power]).toEqual([90, 50]);
    expect(session.press('ArrowLeft')).toBe(true);
    expect(player.angle).toBe(91);
    expect(session.press('ArrowRight', { shift: true })).toBe(true);
    expect(player.angle).toBe(81);
    session.press('ArrowUp');
    session.press('ArrowDown');
    session.press('ArrowDown');
    expect(player.power).toBe(49);
    expect(session.press('Enter')).toBe(true);
    expect(session.match.phase).toBe('flying');
    expect(session.press('KeyZ')).toBe(false);
  });

  it('plays a round out by itself, and a key goes on from its end to the next round', () => {
    const session = open();
    expect(session.playRound()).toBe(true);
    expect(session.match.phase).toBe('roundOver');
    expect(session.press('Space')).toBe(false); // too soon: the end of the round holds its pause
    session.run(1);
    expect(session.press('Space')).toBe(true);
    expect(session.match.round).toBe(2);
    expect(session.match.phase).not.toBe('roundOver');
  });

  it('goes on to the next round by command, and on to the end of the game', () => {
    const session = open();
    session.playRound();
    expect(session.nextRound()).toBe(true);
    expect(session.match.round).toBe(2);
    expect(session.nextRound()).toBe(false); // not at a round's end
    expect(session.finish()).toBe(true);
    expect(session.match.phase).toBe('gameOver');
    expect(session.events.some((event) => event.type === 'gameOver')).toBe(true);
  });

  it('gives up when a limit is reached, instead of running for ever', () => {
    const session = open();
    expect(session.until(() => false, 2)).toBe(false);
    expect(session.match.clock).toBeGreaterThanOrEqual(2 - FRAME);
  });
});

describe('the test module', () => {
  const src = new URL('../../src/', import.meta.url).pathname;
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : name.endsWith('.ts') ? [path] : [];
  });

  it('is imported by no file of the game, and is not on the api, so it reaches no bundle', () => {
    const importers = files(src).filter((file) => !file.endsWith('/extensions/testing.ts') && /from '[^']*\/testing'/.test(readFileSync(file, 'utf8')));
    expect(importers).toEqual([]);
    expect(readFileSync(join(src, 'extensions/api.ts'), 'utf8')).not.toMatch(/testing/);
  });
});
