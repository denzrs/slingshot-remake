import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Seat } from '../../src/data/settings';
import { createMatch, type Match } from '../../src/game';
import ghost, { ghostWanted, planetOnLine } from '../../src/extensions/bundled/ghost-shot';
import { ExtensionHost } from '../../src/extensions/host';
import { unregisterAnomalyLook } from '../../src/render/anomaly-art';
import { unregisterPowerUpLook } from '../../src/render/powerup-art';
import { planShot, type Aim, type CpuLevel } from '../../src/sim/ai';
import { registerAnomaly, registeredAnomalies, unregisterAnomaly } from '../../src/sim/anomalies';
import { simulateShot, type ShotRules, type World } from '../../src/sim/physics';
import { registerPowerUp, registeredPowerUps, unregisterPowerUp, type CpuPowerUpContext } from '../../src/sim/powerups';
import { createRng } from '../../src/sim/rng';
import type { App } from '../../src/ui/screens';
import { cpuSide, planShotNow } from '../helpers';

const GHOST = 'ghost-shot:ghost';
const rules: ShotRules = { edges: 'void', timeLimit: 20 };
const rock = { mass: 60_000, seed: 3, style: 'rocky', tint: '#fff' } as const;

/** Two ships far apart on one line, with whatever the test puts between them. */
const field = (extra: Partial<World> = {}): World => ({
  width: 1280,
  height: 800,
  planets: [],
  holes: [],
  nebulae: [],
  wormholes: [],
  defenses: [],
  version: 0,
  ships: [{ x: 100, y: 400, alive: true }, { x: 1180, y: 400, alive: true }],
  ...extra,
});

/** A wall of rock in the middle of the line. */
const blocked = (): World => field({ planets: [{ x: 640, y: 400, radius: 90, ...rock }] });
/** A rock so tall that the only way across is through it. */
const wall = (): World => field({ planets: [{ x: 640, y: 400, radius: 380, ...rock }] });

function startGhost(): void {
  new ExtensionHost({ app: {} as App, extensions: [ghost] }).start();
}

afterEach(() => {
  for (const id of registeredPowerUps()) {
    unregisterPowerUp(id);
    unregisterPowerUpLook(id);
  }
  for (const id of registeredAnomalies()) {
    unregisterAnomaly(id);
    unregisterAnomalyLook(id);
  }
});

const context = (world: World, level: CpuLevel, blind: boolean): CpuPowerUpContext => ({
  world,
  shooter: 0,
  level,
  enemies: [1],
  friends: [],
  rules,
  plain: { aim: { angle: 0, power: 50 }, blind },
  fly: (aim, withRider) => simulateShot(world, 0, aim.angle, aim.power, rules, [], [], false, false, withRider ? GHOST : null),
});

describe('the planner flies the rider', () => {
  it('finds a hit through a planet that no plain shot can make, once the ghost shot is armed', () => {
    startGhost();
    const world = wall();
    const opts = { rules, level: 'hard' as const, attempt: 8, fixedPower: null, rng: createRng(5) };
    const hits = (aim: Aim, rider: string | null): boolean => simulateShot(world, 0, aim.angle, aim.power, rules, [], [], false, false, rider).end.kind === 'ship';
    const withGhost = planShotNow(world, 0, { ...opts, rider: GHOST });
    // The plan was made for the shot that flies through the planet, so it is that shot which hits.
    expect(hits(withGhost, GHOST)).toBe(true);
    // The same aim without the ghost shot runs into the rock.
    expect(hits(withGhost, null)).toBe(false);
  });

  it('plans a plain shot as it always did when no rider is armed', () => {
    startGhost();
    const world = blocked();
    const base = { rules, level: 'hard' as const, attempt: 3, fixedPower: null };
    expect(planShotNow(world, 0, { ...base, rng: createRng(5), rider: null })).toEqual(planShotNow(world, 0, { ...base, rng: createRng(5) }));
  });
});

describe('an anomaly of an extension is part of the CPU plan', () => {
  // A hard push downwards: a plan that ignored it would fly into the floor of the field.
  const WIND = 'test:gale';
  const windy: ShotRules = { ...rules, extraAnomalies: [WIND] };

  it('plans with the mechanic of the anomaly the match chose, and so plans another shot than without it', () => {
    expect(registerAnomaly({ id: WIND, mechanic: { force: (_shot, pull) => void (pull.ay += 120) } })).toBe(true);
    const world = field();
    const opts = { level: 'hard' as const, attempt: 8, fixedPower: null };
    const calm = planShotNow(world, 0, { ...opts, rules, rng: createRng(7) });
    const gale = planShotNow(world, 0, { ...opts, rules: windy, rng: createRng(7) });
    const end = (aim: Aim, r: ShotRules) => simulateShot(world, 0, aim.angle, aim.power, r, []).end.kind;
    // The plan made in the wind hits in the wind, and the calm plan, flown in it, does not.
    expect(end(gale, windy)).toBe('ship');
    expect(end(calm, windy)).not.toBe('ship');
    expect(gale.angle).not.toBeCloseTo(calm.angle, 0);
  });

  it('does not act in a plan of a match that did not choose it', () => {
    registerAnomaly({ id: WIND, mechanic: { force: (_shot, pull) => void (pull.ay += 120) } });
    const world = field();
    const aim = { angle: 0, power: 60 };
    expect(simulateShot(world, 0, aim.angle, aim.power, rules, [])).toEqual(simulateShot(world, 0, aim.angle, aim.power, { ...rules, extraAnomalies: [] }, []));
    expect(simulateShot(world, 0, aim.angle, aim.power, windy, []).closest).not.toBe(simulateShot(world, 0, aim.angle, aim.power, rules, []).closest);
  });

  it('reaches the CPU of a match through its rules', () => {
    registerAnomaly({ id: WIND, mechanic: { force: (_shot, pull) => void (pull.ay += 120) } });
    const seats: Seat[] = ['hard', 'hard', 'off', 'off', 'off', 'off'];
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, seats, anomalies: [WIND] }, { seats, seed: 4, deterministicCpu: true });
    expect(match.rules.extraAnomalies).toEqual([WIND]);
  });
});

describe('the ghost shot, for a CPU', () => {
  it('sees a planet on the line between two ships and none off it', () => {
    const world = blocked();
    expect(planetOnLine(world, world.ships[0], world.ships[1])).toBe(true);
    expect(planetOnLine(field(), field().ships[0], field().ships[1])).toBe(false);
    expect(planetOnLine(field({ planets: [{ x: 640, y: 600, radius: 90, ...rock }] }), world.ships[0], world.ships[1])).toBe(false);
  });

  it('is wanted when the plain plan is blind, or, for all but the easiest CPU, when a planet blocks the line', () => {
    const world = blocked();
    expect(ghostWanted(context(world, 'easy', true))).toBe(true);
    expect(ghostWanted(context(world, 'easy', false))).toBe(false);
    for (const level of ['medium', 'hard', 'hawking'] as const) expect(ghostWanted(context(world, level, false))).toBe(true);
    // An open line: nothing to save the detour of.
    expect(ghostWanted(context(field(), 'hard', false))).toBe(false);
    expect(ghostWanted(context(field(), 'hard', true))).toBe(true);
  });

  it('is not armed when it is picked up, and the CPU holds it back', () => {
    startGhost();
    const seats: Seat[] = ['hard', 'human', 'off', 'off', 'off', 'off'];
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, powerUps: true, rounds: 1, maxPlanets: 0, seats }, { seats, seed: 11, deterministicCpu: true });
    const ship = match.world.ships[0];
    match.pickups = [{ id: 1, kind: GHOST, x: ship.x + 250, y: ship.y, born: 0 }];
    (match as unknown as { launch(aims: unknown[], track: boolean): void }).launch([{ player: 0, angle: 0, power: 60 }], true);
    for (let t = 0; t < 120 && match.phase === 'flying'; t += 1 / 30) match.update(1 / 30);
    expect(match.players[0].powerUp).toBe(GHOST);
    expect(match.players[0].armed).toBe(false);
  });

  /** Two CPUs on a field with a planet in the way (or not), each holding a ghost shot; plays until the first volley takes off. */
  function firstVolley(level: Seat, wall: boolean): { rider: string | null; held: boolean; match: Match } {
    startGhost();
    const seats: Seat[] = [level, level, 'off', 'off', 'off', 'off'];
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, powerUps: true, rounds: 1, maxPlanets: 0, seats }, { seats, seed: 3, deterministicCpu: true });
    match.world.ships[0].x = 350;
    match.world.ships[0].y = 400;
    match.world.ships[1].x = 930;
    match.world.ships[1].y = 400;
    match.world.planets = wall ? [{ x: 640, y: 400, radius: 70, ...rock }] : [];
    match.world.version++;
    // Nothing to fly through on the way: a pickup would make a miss look as good as a hit.
    match.pickups = [];
    for (const p of match.players) p.powerUp = GHOST;
    for (let t = 0; t < 60 && match.phase !== 'flying'; t += 1 / 30) match.update(1 / 30);
    expect(match.phase).toBe('flying');
    const shot = match.volley!.shots[0];
    return { rider: shot.shot.rider, held: match.players[shot.owner].powerUp === GHOST, match };
  }

  it('arms it for its shot when a planet stands in the way, and flies the shot with it', () => {
    const { rider, held, match } = firstVolley('hard', true);
    expect(rider).toBe(GHOST);
    expect(held).toBe(false);
    match.dispose();
  });

  it('keeps it for later when the way is open', () => {
    const { rider, held, match } = firstVolley('hard', false);
    expect(rider).toBeNull();
    expect(held).toBe(true);
    match.dispose();
  });
});

describe('the decision of a CPU that holds a power-up of its own', () => {
  const KEPT = 'test:kept';
  const seats: Seat[] = ['hard', 'human', 'off', 'off', 'off', 'off'];
  const holder = () => {
    const match = createMatch('classic', { ...DEFAULT_SETTINGS, powerUps: true, rounds: 1, maxPlanets: 0, seats }, { seats, seed: 11 });
    match.players[0].powerUp = KEPT;
    match.players[0].armed = false;
    return match;
  };
  const plan = (target: Aim, blind: boolean) => ({ planner: null, target, settle: 0, blind });

  it('arms it and plans again when the power-up says so, once', () => {
    registerPowerUp({ id: KEPT, weight: 1, cpu: { wantsToArm: () => true } });
    const match = holder();
    const side = cpuSide(match);
    const plain = plan({ angle: 10, power: 40 }, false);
    expect(side.cpuRescueIfBlind(match.players[0], plain)).toBe(true);
    expect(match.players[0].armed).toBe(true);
    // The plan with the rider hits: it stays, and the power-up stays armed for the shot.
    expect(side.cpuRescueIfBlind(match.players[0], plan({ angle: 30, power: 60 }, false))).toBe(false);
    expect(match.players[0].armed).toBe(true);
  });

  it('takes the plain plan back, and keeps the power-up, when the plan with the rider finds no hit', () => {
    registerPowerUp({ id: KEPT, weight: 1, cpu: { wantsToArm: () => true } });
    const match = holder();
    const side = cpuSide(match);
    expect(side.cpuRescueIfBlind(match.players[0], plan({ angle: 10, power: 40 }, false))).toBe(true);
    const worse = plan({ angle: 30, power: 60 }, true);
    expect(side.cpuRescueIfBlind(match.players[0], worse)).toBe(false);
    expect(match.players[0].armed).toBe(false);
    expect(match.players[0].powerUp).toBe(KEPT);
    expect(worse.target).toEqual({ angle: 10, power: 40 });
    // It does not ask again for this plan.
    expect(side.cpuRescueIfBlind(match.players[0], worse)).toBe(false);
  });

  it('keeps it when the power-up says no, and asks once per plan', () => {
    let asked = 0;
    registerPowerUp({ id: KEPT, weight: 1, cpu: { wantsToArm: () => (asked++, false) } });
    const match = holder();
    const side = cpuSide(match);
    const job = plan({ angle: 10, power: 40 }, true);
    expect(side.cpuRescueIfBlind(match.players[0], job)).toBe(false);
    expect(side.cpuRescueIfBlind(match.players[0], job)).toBe(false);
    expect(asked).toBe(1);
    expect(match.players[0].armed).toBe(false);
  });

  it('arms it when the plain plan is blind, if the power-up has no opinion of its own', () => {
    registerPowerUp({ id: KEPT, weight: 1, cpu: {} });
    const match = holder();
    const side = cpuSide(match);
    expect(side.cpuRescueIfBlind(match.players[0], plan({ angle: 10, power: 40 }, false))).toBe(false);
    expect(match.players[0].armed).toBe(false);
    expect(side.cpuRescueIfBlind(match.players[0], plan({ angle: 10, power: 40 }, true))).toBe(true);
    expect(match.players[0].armed).toBe(true);
  });

  it('gets the world, the level, the enemies and the plain plan, and can fly a shot both ways', () => {
    let seen: CpuPowerUpContext | null = null;
    registerPowerUp({ id: KEPT, weight: 1, cpu: { wantsToArm: (c) => ((seen = c), false) } });
    const match = holder();
    cpuSide(match).cpuRescueIfBlind(match.players[0], { ...plan({ angle: 10, power: 40 }, true), searched: { angle: 12, power: 41 } });
    const c = seen as unknown as CpuPowerUpContext;
    expect(c.shooter).toBe(0);
    expect(c.level).toBe('hard');
    expect(c.enemies).toEqual([1]);
    expect(c.plain).toEqual({ aim: { angle: 12, power: 41 }, blind: true });
    expect(c.world).toBe(match.world);
    expect(c.fly({ angle: 0, power: 50 }, false).end.kind).toBeDefined();
  });

  it('leaves a power-up without a plan as it was: armed at once, no question asked', () => {
    registerPowerUp({ id: 'test:plain', weight: 1 });
    const match = holder();
    match.players[0].powerUp = 'test:plain';
    match.players[0].armed = true;
    expect(cpuSideRescue(match)).toBe(false);
    expect(match.players[0].armed).toBe(true);
  });
});

function cpuSideRescue(match: Match): boolean {
  return cpuSide(match).cpuRescueIfBlind(match.players[0], { planner: null, target: { angle: 0, power: 50 }, settle: 0, blind: true });
}

describe('planning cost', () => {
  it('does not grow for a CPU that holds nothing of an extension: the same plan, flight for flight', () => {
    const world = blocked();
    const flights: number[] = [];
    const base = { rules, level: 'hard' as const, attempt: 2, fixedPower: null };
    const run = (extra: object) => {
      let n = 0;
      const it = planShot(world, 0, { ...base, ...extra, rng: createRng(9), onDecision: (d) => (n = d.considered) });
      for (let r = it.next(); !r.done; r = it.next());
      return n;
    };
    flights.push(run({}), run({ rider: null }));
    expect(flights[0]).toBe(flights[1]);
  });
});
