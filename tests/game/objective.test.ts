import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { ChallengeMatch, type Match } from '../../src/game';
import { CLEAR_TARGETS, type Objective } from '../../src/game/objective';
import { buildSector, dailyChallenge, type Sector } from '../../src/sim/challenge';
import { CHALLENGE } from '../../src/sim/config';

const DT = 1 / 60;
const challenge = dailyChallenge('2026-10-19');

function runUntil(match: Match, done: () => boolean): void {
  for (let i = 0; i < 60 * 120 && !done(); i++) match.update(DT);
  expect(done()).toBe(true);
}

function fire(match: ChallengeMatch, angle: number, power: number): void {
  if (match.revealing) match.skipReveal();
  match.pilot.angle = angle;
  match.pilot.power = power;
  match.commit();
  runUntil(match, () => match.phase !== 'flying');
}

function started<T extends ChallengeMatch>(make: () => T): T {
  const match = make();
  match.newMatch();
  return match;
}

describe('the objective of clearing the targets', () => {
  it('ends a sector when the last target is down, the shots are gone or the pilot hit themselves, and not before', () => {
    expect(CLEAR_TARGETS.verdict({ targetsLeft: 2, shotsLeft: 3, selfHit: false })).toBeNull();
    expect(CLEAR_TARGETS.verdict({ targetsLeft: 0, shotsLeft: 3, selfHit: false })).toBe('cleared');
    expect(CLEAR_TARGETS.verdict({ targetsLeft: 0, shotsLeft: 0, selfHit: false })).toBe('cleared');
    expect(CLEAR_TARGETS.verdict({ targetsLeft: 2, shotsLeft: 0, selfHit: false })).toBe('outOfShots');
    expect(CLEAR_TARGETS.verdict({ targetsLeft: 0, shotsLeft: 3, selfHit: true })).toBe('selfHit');
  });

  it('pays a hit as the daily challenge does, and never ends the run by itself', () => {
    const hit = { attempt: 1, power: 60, fixedPower: false, kinds: [] };
    expect(CLEAR_TARGETS.points(hit).points).toBeGreaterThan(0);
    expect(CLEAR_TARGETS.points({ ...hit, attempt: 3 }).points).toBeLessThan(CLEAR_TARGETS.points(hit).points);
    for (const title of ['cleared', 'outOfShots', 'selfHit'] as const) expect(CLEAR_TARGETS.endsRun(title)).toBe(false);
  });

  it('pays the clear bonus for a cleared sector only', () => {
    expect(CLEAR_TARGETS.bonus('cleared')).toBe(CHALLENGE.CLEAR_BONUS);
    expect(CLEAR_TARGETS.bonus('outOfShots')).toBe(0);
    expect(CLEAR_TARGETS.bonus('selfHit')).toBe(0);
  });

  it('is what a match of the daily challenge plays by default', () => {
    const match = started(() => new ChallengeMatch(structuredClone(DEFAULT_SETTINGS), challenge));
    const { solutions } = buildSector(challenge.sectors[0]);
    for (const { angle, power } of solutions) fire(match, angle, power);
    expect(match.phase).toBe('roundOver');
    expect(match.results[0]).toMatchObject({ cleared: true, bonus: CHALLENGE.CLEAR_BONUS });
  });
});

describe('a run that sets its own objective', () => {
  class OneShot extends ChallengeMatch {
    protected objective: Objective = {
      ...CLEAR_TARGETS,
      verdict: ({ targetsLeft }) => (targetsLeft === 0 ? 'cleared' : 'outOfShots'),
      bonus: (title) => (title === 'cleared' ? 1000 : 0),
    };
  }

  it('is asked after each volley: a miss ends the sector here, where the default would go on', () => {
    const { solutions } = buildSector(challenge.sectors[0]);
    const plain = started(() => new ChallengeMatch(structuredClone(DEFAULT_SETTINGS), challenge));
    fire(plain, solutions[0].angle + 180, 5);
    expect(plain.phase).not.toBe('roundOver');

    const match = started(() => new OneShot(structuredClone(DEFAULT_SETTINGS), challenge));
    fire(match, solutions[0].angle + 180, 5);
    expect(match.phase).toBe('roundOver');
    expect(match.results[0]).toMatchObject({ cleared: false, bonus: 0 });
  });
});

describe('a run that brings its own worlds', () => {
  it('takes each sector from `makeSector` instead of building it from the challenge', () => {
    const asked: number[] = [];
    class Backwards extends ChallengeMatch {
      protected makeSector(index: number): Sector {
        asked.push(index);
        // The last sector's world where the first is asked for.
        return buildSector(this.challenge.sectors[this.challenge.sectors.length - 1 - index]);
      }
    }
    const match = started(() => new Backwards(structuredClone(DEFAULT_SETTINGS), challenge));
    expect(asked).toContain(0);
    expect(match.spec.seed).toBe(challenge.sectors[challenge.sectors.length - 1].seed);
    expect(match.targetsTotal).toBe(challenge.sectors[challenge.sectors.length - 1].targets);
  });
});

describe('a run of its own kind', () => {
  class Endless extends ChallengeMatch {
    reportsAsDaily = false;
    built = 0;
    protected objective: Objective = {
      ...CLEAR_TARGETS,
      points: () => ({ points: 7, multiplier: 1 }),
      endsRun: (title) => title !== 'cleared',
    };

    protected sectorCount(): number {
      return 0;
    }

    protected makeSector(index: number): Sector {
      this.built++;
      return buildSector(this.challenge.sectors[index % this.challenge.sectors.length]);
    }
  }

  it('does not report as the daily challenge, and has a heading of its own to override', () => {
    expect(new ChallengeMatch(structuredClone(DEFAULT_SETTINGS), challenge).reportsAsDaily).toBe(true);
    const run = started(() => new Endless(structuredClone(DEFAULT_SETTINGS), challenge));
    expect(run.reportsAsDaily).toBe(false);
    expect(run.heading().title).toContain(String(challenge.number));
  });

  it('has no number of sectors when it goes on until the objective ends it', () => {
    const run = started(() => new Endless(structuredClone(DEFAULT_SETTINGS), challenge));
    expect(run.totalRounds).toBe(0);
    expect(run.isLastRound).toBe(false);
  });

  it('ends the run at the first sector the objective ends it on, and scores a hit as the objective says', () => {
    const run = started(() => new Endless(structuredClone(DEFAULT_SETTINGS), challenge));
    const { solutions } = buildSector(challenge.sectors[0]);
    for (const { angle, power } of solutions) fire(run, angle, power);
    // Cleared: the run goes on, and each hit paid what the objective says.
    expect(run.phase).toBe('roundOver');
    expect(run.isLastRound).toBe(false);
    expect(run.results[0].shots.every((shot) => shot.points === 7)).toBe(true);
    expect(run.total).toBe(solutions.length * 7 + CHALLENGE.CLEAR_BONUS);
  });

  it('is over when a sector is failed', () => {
    const run = started(() => new Endless(structuredClone(DEFAULT_SETTINGS), challenge));
    const { solutions } = buildSector(challenge.sectors[0]);
    for (let i = 0; i < challenge.sectors[0].shots; i++) {
      if (run.phase === 'roundOver') break;
      fire(run, solutions[0].angle + 180, 5);
    }
    expect(run.phase).toBe('roundOver');
    expect(run.isLastRound).toBe(true);
  });

  it('asks for its worlds anew on a retry, where the daily keeps its own', () => {
    const run = started(() => new Endless(structuredClone(DEFAULT_SETTINGS), challenge));
    const built = run.built;
    run.rematch();
    expect(run.built).toBeGreaterThan(built);
    const daily = started(() => new ChallengeMatch(structuredClone(DEFAULT_SETTINGS), challenge));
    expect(daily.spec.seed).toBe(challenge.sectors[0].seed);
  });
});
