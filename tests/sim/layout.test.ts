import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { ChallengeMatch, type Match } from '../../src/game';
import { layoutProblems, layoutSector, type Challenge, type Sector, type SectorLayout } from '../../src/sim/challenge';

const layout: SectorLayout = {
  planets: [{ x: 640, y: 200, radius: 40, density: 1, style: 'rocky', seed: 5 }],
  pilot: { x: 200, y: 500 },
  targets: [{ x: 1000, y: 500 }],
  shots: 3,
};

describe('a sector laid out by hand', () => {
  it('puts everything where it was put, the pilot first and then the targets', () => {
    const { world, spec, solutions } = layoutSector({ ...layout, targets: [{ x: 1000, y: 500 }, { x: 900, y: 300 }] });
    expect(world.ships.map((s) => [s.x, s.y])).toEqual([[200, 500], [1000, 500], [900, 300]]);
    expect(world.planets).toHaveLength(1);
    expect(world.planets[0]).toMatchObject({ x: 640, y: 200, radius: 40, style: 'rocky', mass: 40 ** 3 });
    expect(spec).toMatchObject({ targets: 2, shots: 3, bounce: false, ammo: null, gravity: 1 });
    expect(solutions).toEqual([]);
  });

  it('is the same sector every time, looks included', () => {
    const noSeed: SectorLayout = { ...layout, planets: [{ x: 640, y: 200, radius: 40 }] };
    expect(layoutSector(noSeed).world.planets[0]).toEqual(layoutSector(noSeed).world.planets[0]);
  });

  it('takes the rules it is given, and a gravity that makes every planet heavier', () => {
    const { spec, world } = layoutSector({ ...layout, rules: { bounce: true, gravity: 2, ammo: 'plasma' } });
    expect(spec).toMatchObject({ bounce: true, gravity: 2, ammo: 'plasma' });
    expect(world.planets[0].mass).toBe(2 * 40 ** 3);
  });

  it('says what is wrong with a layout that makes no sense, and refuses to build it', () => {
    expect(layoutProblems(layout)).toEqual([]);
    expect(layoutProblems({ ...layout, targets: [] })).toContain('There is no target.');
    expect(layoutProblems({ ...layout, shots: 0 })).toContain('The sector needs at least one shot.');
    expect(layoutProblems({ ...layout, targets: [{ x: 640, y: 210 }] })).toContain('Target 1 is inside a planet.');
    expect(layoutProblems({ ...layout, pilot: { x: -5, y: 500 } })).toContain('The pilot is outside the field.');
    expect(layoutProblems({ ...layout, planets: [{ x: 2000, y: 200, radius: 40 }] })).toContain('A planet is outside the field.');
    expect(() => layoutSector({ ...layout, targets: [] })).toThrow(/no target/);
  });
});

describe('a run on laid-out sectors', () => {
  const empty: Challenge = { dateKey: '', number: 0, theme: 'classic', sectors: [] };

  class ByHand extends ChallengeMatch {
    reportsAsDaily = false;
    protected sectorCount(): number {
      return 2;
    }
    protected makeSector(index: number): Sector {
      return layoutSector({ ...layout, index, planets: [], shots: 2 });
    }
  }

  function run(match: Match, done: () => boolean): void {
    for (let i = 0; i < 60 * 60 && !done(); i++) match.update(1 / 60);
  }

  it('is played like any other: a straight shot clears a sector with nothing in the way', () => {
    const match = new ByHand(structuredClone(DEFAULT_SETTINGS), empty);
    match.newMatch();
    expect(match.totalRounds).toBe(2);
    expect(match.targetsTotal).toBe(1);
    if (match.revealing) match.skipReveal();
    match.pilot.angle = 0;
    match.pilot.power = 100;
    match.commit();
    run(match, () => match.phase !== 'flying');
    expect(match.phase).toBe('roundOver');
    expect(match.results[0]).toMatchObject({ cleared: true });
  });
});
