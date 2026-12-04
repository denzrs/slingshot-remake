import { afterEach, describe, expect, it } from 'vitest';
import { registerMechanic, unregisterMechanic } from '../../src/sim/mechanics';
import { Shot, type ShotEnd, type ShotRules } from '../../src/sim/physics';
import { registerPowerUp, unregisterPowerUp, type ExtraPowerUp } from '../../src/sim/powerups';
import { buildSector, checkLayout, dailyChallenge, layoutSector, proveSector, sectorRules, type Sector, type SectorLayout } from '../../src/sim/challenge';

/** Open space: no planets, so a shot flies straight and a target has exactly one line along which it can be hit. */
const open: SectorLayout = { planets: [], pilot: { x: 200, y: 200 }, targets: [{ x: 200, y: 600 }], shots: 3 };
const local = { extra: true } as const;
const MIRROR = 'mirror-prove';
const TUNNEL = 'tunnel:prove' as ExtraPowerUp;

/** A short wall of nothing: swallows every shot that crosses the straight line from the pilot down to the target. */
const wall = { id: 'wall-prove', applies: () => true, touch: (shot: Shot) => Math.abs(shot.y - 400) < 20 && Math.abs(shot.x - 200) < 60 };
/** An upright mirror at x = 600, there only where a match chose the anomaly. */
const mirror = {
  id: MIRROR,
  applies: (shot: Shot) => shot.rules.extraAnomalies?.includes(MIRROR) === true,
  touch(shot: Shot, fromX: number) {
    if ((fromX - 600) * (shot.x - 600) >= 0) return;
    shot.x = 1200 - shot.x;
    shot.vx = -shot.vx;
  },
};

afterEach(() => {
  for (const id of ['wall-prove', MIRROR, 'wind-prove']) unregisterMechanic(id);
  unregisterPowerUp(TUNNEL);
});

/** Flies a witness again, the way a match would, and says how it ended. */
function replay(sector: Sector, rules: Partial<ShotRules>, angle: number, power: number, rider: string | null = null, down: number[] = []): ShotEnd {
  const world = { ...sector.world, ships: sector.world.ships.map((s, i) => ({ ...s, alive: !down.includes(i) })) };
  const shot = new Shot(world, 0, angle, power, { ...sectorRules(sector.spec), ...rules }, false, [], false, false, rider);
  let end: ShotEnd | null = null;
  while (!end) end = shot.step();
  return end;
}

describe('proving a sector', () => {
  it('finds a shot to a plain target, and the shot hits when flown again', () => {
    const sector = layoutSector(open);
    const proof = proveSector(sector);
    expect(proof).toMatchObject({ unreachable: [], complete: true, problems: [], notes: [] });
    const { shot, window } = proof.targets[0];
    expect(proof.targets[0].reachable).toBe(true);
    expect(window).toBeGreaterThan(0);
    expect(replay(sector, {}, shot!.angle, shot!.power)).toEqual({ kind: 'ship', ship: 1 });
    expect(proof.solutions).toEqual([expect.objectContaining({ target: 1, angle: shot!.angle, power: shot!.power, blocked: false })]);
  });

  it('is the same proof every time, and stays within its budget', () => {
    registerMechanic(wall);
    const rules = { ...local };
    expect(proveSector(layoutSector(open), { rules })).toEqual(proveSector(layoutSector(open), { rules }));
    const cut = proveSector(layoutSector(open), { rules, budget: 40 });
    expect(cut.flights).toBeLessThanOrEqual(40);
    expect(cut.complete).toBe(false);
    expect(cut.problems[0]).toMatch(/target 1 was found before the search ran out/);
  });

  it('says a target cannot be reached once a mechanic from outside walls it off', () => {
    registerMechanic(wall);
    const sector = layoutSector(open);
    expect(proveSector(sector).unreachable).toEqual([]);
    // Not marked as local, the wall does not act: the proof flies the plain rules unless it is told otherwise.
    const proof = proveSector(sector, { rules: local });
    expect(proof.unreachable).toEqual([1]);
    expect(proof.complete).toBe(true);
    expect(proof.problems).toEqual(['Target 1 cannot be reached with these rules.']);
    expect(proof.solutions).toEqual([]);
  });

  it('finds the way through a mirror: a bank shot to a target behind a wall, with a narrow window found by closing in', () => {
    registerMechanic(wall);
    registerMechanic(mirror);
    const sector = layoutSector(open);
    const walled = { ...local };
    const withMirror = { ...local, extraAnomalies: [MIRROR] };
    expect(proveSector(sector, { rules: walled }).unreachable).toEqual([1]);
    const proof = proveSector(sector, { rules: withMirror });
    expect(proof.unreachable).toEqual([]);
    const { angle, power } = proof.targets[0].shot!;
    // The way is a bounce off the mirror, so it points to the right.
    expect(Math.cos((angle * Math.PI) / 180)).toBeGreaterThan(0.5);
    expect(replay(sector, withMirror, angle, power)).toEqual({ kind: 'ship', ship: 1 });
    expect(replay(sector, walled, angle, power)).not.toEqual({ kind: 'ship', ship: 1 });
  });

  it('names the rider that unlocks a target no plain shot reaches', () => {
    registerMechanic(wall);
    // The rider's shot hops over the wall: it moves 200 down the field as it crosses y = 300.
    expect(registerPowerUp({ id: TUNNEL, weight: 0.3, mechanic: { touch: (shot, _x, fromY) => { if (fromY < 300 && shot.y >= 300) shot.y += 200; } } })).toBe(true);
    const sector = layoutSector(open);
    const bare = proveSector(sector, { rules: local });
    expect(bare.unreachable).toEqual([1]);
    const proof = proveSector(sector, { rules: local, riders: [TUNNEL] });
    expect(proof.unreachable).toEqual([]);
    expect(proof.targets[0].shot).toMatchObject({ rider: TUNNEL });
    expect(proof.solutions[0].rider).toBe(TUNNEL);
    expect(proof.notes).toEqual([`Target 1 can only be reached with the power-up ${TUNNEL}.`]);
    const { angle, power } = proof.targets[0].shot!;
    expect(replay(sector, local, angle, power, TUNNEL)).toEqual({ kind: 'ship', ship: 1 });
  });

  it('does not name a rider for a target a plain shot reaches', () => {
    registerPowerUp({ id: TUNNEL, weight: 0.3, mechanic: { touch: () => false } });
    const proof = proveSector(layoutSector(open), { riders: [TUNNEL] });
    expect(proof.targets[0].shot?.rider).toBeUndefined();
  });

  it('reaches a target that stands behind another one once the first is down', () => {
    const sector = layoutSector({ ...open, targets: [{ x: 200, y: 400 }, { x: 200, y: 600 }] });
    const proof = proveSector(sector);
    expect(proof.unreachable).toEqual([]);
    expect(proof.targets[0].shot?.after).toBeUndefined();
    expect(proof.targets[1].shot?.after).toEqual([1]);
    expect(proof.notes).toEqual(['Target 2 can only be reached after target 1 is down.']);
    const { angle, power } = proof.targets[1].shot!;
    expect(replay(sector, {}, angle, power)).toEqual({ kind: 'ship', ship: 1 });
    expect(replay(sector, {}, angle, power, null, [1])).toEqual({ kind: 'ship', ship: 2 });
  });

  it('flies the fixed power of a sector that has one', () => {
    const sector = layoutSector({ ...open, rules: { fixedPower: true } });
    expect(proveSector(sector).targets[0].shot?.power).toBe(55);
  });
});

describe('a sector laid out by hand and proven', () => {
  it('keeps the witnesses in `solutions` when asked, and has none otherwise', () => {
    expect(layoutSector(open).solutions).toEqual([]);
    const sector = layoutSector(open, true);
    expect(sector.solutions).toHaveLength(1);
    expect(sector.solutions[0]).toMatchObject({ target: 1 });
    registerMechanic(wall);
    expect(layoutSector(open, { rules: local }).solutions).toEqual([]);
  });

  it('says in words what is wrong, never throws, and hands back the sector when it can be played', () => {
    expect(checkLayout({ ...open, targets: [] })).toEqual({ problems: ['There is no target.'], sector: null, proof: null });
    expect(checkLayout(open)).toMatchObject({ problems: [], proof: { unreachable: [] } });
    registerMechanic(wall);
    const check = checkLayout({ ...open, targets: [{ x: 200, y: 600 }, { x: 900, y: 500 }] }, { rules: local });
    expect(check.problems).toEqual(['Target 1 cannot be reached with these rules.']);
    expect(check.sector?.solutions.map((s) => s.target)).toEqual([2]);
  });
});

describe('a sector grown from a seed', () => {
  const spec = dailyChallenge('2026-11-04').sectors[2];

  it('is the same as before when no rules are laid over it', () => {
    expect(buildSector(spec, {})).toEqual(buildSector(spec));
    expect(buildSector(spec, { rules: {} })).toEqual(buildSector(spec));
  });

  it('is proven by the shots it was grown with, one flight each', () => {
    const sector = buildSector(spec);
    const proof = proveSector(sector);
    expect(proof.unreachable).toEqual([]);
    expect(proof.flights).toBe(spec.targets);
    expect(proof.solutions.map((s) => [s.target, s.angle, s.power])).toEqual(sector.solutions.map((s) => [s.target, s.angle, s.power]));
  });

  it('can be grown under the mechanics of extensions, and every target is proven with them', () => {
    registerMechanic({ id: 'wind-prove', applies: () => true, force: (_shot, pull) => { pull.ay += 120; } });
    const plain = buildSector(spec);
    const rules = { ...local };
    const windy = buildSector(spec, { rules });
    expect(windy.world.ships.slice(1)).not.toEqual(plain.world.ships.slice(1));
    expect(proveSector(windy, { rules })).toMatchObject({ unreachable: [], flights: spec.targets });
    // The wind pushes the daily's shots off their lines: the plain witnesses no longer hit, and the search finds new ones.
    const late = proveSector(plain, { rules });
    expect(late.flights).toBeGreaterThan(spec.targets);
    for (const t of late.targets.filter((p) => p.reachable)) expect(replay(plain, rules, t.shot!.angle, t.shot!.power)).toEqual({ kind: 'ship', ship: t.target });
  });
});
