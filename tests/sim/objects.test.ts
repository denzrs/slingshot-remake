import { afterEach, describe, expect, it } from 'vitest';
import { planShotNow } from '../helpers';
import { checkLayout, layoutProblems, layoutSector, proveSector, type SectorLayout } from '../../src/sim/challenge';
import { registerMechanic, unregisterMechanic } from '../../src/sim/mechanics';
import {
  clearOfBodies, createObject, generateObjects, objectKindIds, objectProblems, registerObjectKind, registerObjectRule, ruleObjectGenerators,
  unknownObjectKinds, unregisterObjectKind, unregisterObjectRule, worldObjectProblems, type ObjectKind, type WorldObject,
} from '../../src/sim/objects';
import { cloneWorld, Shot, type ShotRules, type World } from '../../src/sim/physics';
import { createRng } from '../../src/sim/rng';
import { Volley } from '../../src/sim/volley';
import { generateWorld } from '../../src/sim/world';

const plain: ShotRules = { edges: 'void', timeLimit: 10 };
const world = (): World => generateWorld(5, { maxPlanets: 4, players: 3, blackHole: false, teams: null });

/** A mirror standing upright at x = `object.x`: a shot that crosses it comes back. Data: how far it reaches up and down. */
const upright: ObjectKind<{ reach: number }> = {
  id: 'test:mirror',
  defaults: { reach: 2000 },
  problems: (o) => (o.data!.reach > 0 ? [] : ['A mirror has no reach.']),
  covers: (o, x, y, margin) => Math.abs(x - o.x) < margin + 2 && Math.abs(y - o.y) <= o.data!.reach,
  touch(shot, o, fromX) {
    if ((fromX - o.x) * (shot.x - o.x) >= 0 || Math.abs(shot.y - o.y) > o.data!.reach) return;
    shot.x = 2 * o.x - shot.x;
    shot.vx = -shot.vx;
  },
};

/** A wall that stops what meets it: a box of half-width `w` and half-height `h` (a thin tall wall by default). */
const stopper: ObjectKind<{ w: number; h: number }> = {
  id: 'test:stopper',
  defaults: { w: 6, h: 80 },
  touch: (shot, o) => Math.abs(shot.x - o.x) < o.data!.w && Math.abs(shot.y - o.y) < o.data!.h,
};

/** A bar that is only there in the first second of a flight: its place is a function of the flight's time. */
const flicker: ObjectKind = {
  id: 'test:flicker',
  touch: (shot, o) => shot.time < 1 && Math.abs(shot.x - o.x) < 6 && Math.abs(shot.y - o.y) < 200,
};

/** Every flight in a field of it is pushed down, by the object's own strength. */
const gust: ObjectKind<{ g: number }> = {
  id: 'test:gust',
  defaults: { g: 120 },
  force: (_shot, o, pull) => {
    pull.ay += o.data!.g;
  },
};

const withObjects = (objects: WorldObject[], base: World = world()): World => ({ ...base, objects });

function fly(w: World, rules: ShotRules = plain, angle = 20): { x: number; y: number; end: string; time: number } {
  const shot = new Shot(w, 0, angle, 70, rules);
  let end = shot.step();
  for (let i = 0; !end && i < 5000; i++) end = shot.step();
  return { x: shot.x, y: shot.y, end: end?.kind ?? 'open', time: shot.time };
}

afterEach(() => {
  for (const kind of [upright, stopper, flicker, gust]) unregisterObjectKind(kind.id);
  unregisterObjectRule('test:rule');
  unregisterMechanic('test:ghost');
});

describe('an object of the world', () => {
  it('is nothing in a world that has none: the shot finds no mechanic and the flight is the one it was', () => {
    registerObjectKind(upright);
    const w = world();
    expect(w.objects).toBeUndefined();
    expect(new Shot(w, 0, 20, 70, plain).mechanicIds).toEqual([]);
    expect(JSON.stringify(w)).not.toContain('objects');
    expect(JSON.stringify(cloneWorld(w))).not.toContain('objects');
  });

  it('acts in every flight of the world it stands in, with no rule or switch asking for it', () => {
    registerObjectKind(upright);
    const w = world();
    const before = fly(w);
    const mirrored = withObjects([createObject('test:mirror', 600, 400)], w);
    const shot = new Shot(mirrored, 0, 20, 70, plain);
    expect(shot.mechanicIds).toEqual(['object:test:mirror']);
    expect(Math.abs(fly(mirrored).x - before.x)).toBeGreaterThan(50);
  });

  it('bends the flight where a mechanic would, at the place of the object, and leaves a world without it alone', () => {
    registerObjectKind(upright);
    const w = world();
    const free = fly(w);
    const at = withObjects([createObject('test:mirror', 600, 0)], w);
    // The shot flew past x = 600 in the free world; with the mirror there it is thrown back.
    const shot = new Shot(at, 0, 20, 70, plain);
    let turned = false;
    for (let i = 0; i < 5000 && !shot.end; i++) {
      const vx = shot.vx;
      shot.step();
      if (vx > 0 && shot.vx < 0 && Math.abs(shot.x - 600) < 20) turned = true;
    }
    expect(turned).toBe(true);
    expect(fly(w)).toEqual(free);
  });

  it('stops a shot as lost, unless a mechanic lets it through the contact it makes (kind object, its place in the world)', () => {
    registerObjectKind(stopper);
    const w = world();
    const wallX = Math.round((w.ships[0].x + fly(w).x) / 2);
    const wall = withObjects([createObject('test:stopper', wallX, 400, { w: 6, h: 5000 })], w);
    const stopped = fly(wall);
    expect(stopped.end).toBe('lost');
    expect(Math.abs(stopped.x - wallX)).toBeLessThan(12);
    const contacts: unknown[] = [];
    registerMechanic({
      id: 'test:ghost',
      applies: () => true,
      hit(_shot, contact) {
        contacts.push(contact);
        return contact.kind === 'object';
      },
    }, 'powerup');
    const through = fly(wall);
    expect(Math.abs(through.x - wallX)).toBeGreaterThan(40);
    expect(contacts.length).toBeGreaterThan(0);
    expect(contacts[0]).toEqual({ kind: 'object', index: 0 });
  });

  it('is told its place among the objects and may be pulled on by a force stage', () => {
    registerObjectKind(gust);
    const w = world();
    const calm = fly(w);
    const windy = fly(withObjects([createObject('test:gust', 100, 100)], w));
    expect(Math.abs(windy.y - calm.y)).toBeGreaterThan(30);
  });

  it('can move as a function of the flight time: the same flight, the same place, in every shot, every replay', () => {
    registerObjectKind(flicker);
    const w = withObjects([createObject('test:flicker', 600, 400)], world());
    expect(fly(w, plain, 24)).toEqual(fly(w, plain, 24));
    // A copy forked mid-flight has the same time and so the same view of the bar.
    const shot = new Shot(w, 0, 24, 70, plain);
    for (let i = 0; i < 100; i++) shot.step();
    const copy = shot.fork(0);
    expect(copy.time).toBe(shot.time);
  });

  it('is left alone when the kind is not in this build: it does nothing and is reported, never thrown', () => {
    const w = withObjects([{ kind: 'gone:thing', x: 100, y: 100 }]);
    expect(fly(w)).toEqual(fly(world()));
    expect(unknownObjectKinds(w.objects)).toEqual(['gone:thing']);
    expect(objectProblems(w.objects![0])).toEqual(['The object gone:thing is not known to this build.']);
  });
});

describe('the registry of kinds', () => {
  it('refuses a name that is not well formed or taken, and lists what it has', () => {
    expect(registerObjectKind({ id: 'Bad Name' })).toBe(false);
    expect(registerObjectKind(upright)).toBe(true);
    expect(registerObjectKind(upright)).toBe(false);
    expect(objectKindIds()).toContain('test:mirror');
    expect(unregisterObjectKind('test:mirror')).toBe(true);
    expect(unregisterObjectKind('test:mirror')).toBe(false);
  });

  it('makes objects with the defaults under what is given, and says in words what is wrong with one', () => {
    registerObjectKind(upright);
    expect(createObject('test:mirror', 10, 20)).toEqual({ kind: 'test:mirror', x: 10, y: 20, data: { reach: 2000 } });
    expect(createObject('test:mirror', 10, 20, { reach: 5 }).data).toEqual({ reach: 5 });
    expect(() => createObject('nope:none', 1, 1)).toThrow(/no object kind/);
    expect(objectProblems({ kind: 'test:mirror', x: 10, y: 20, data: { reach: 0 } })).toEqual(['A mirror has no reach.']);
    expect(objectProblems({ kind: 'test:mirror', x: -5, y: 20, data: { reach: 3 } })).toEqual(['A test:mirror is outside the field.']);
    expect(objectProblems({ kind: 'test:mirror', x: Number.NaN, y: 20 })).toEqual(['A test:mirror has no place.']);
    expect(objectProblems({ kind: 'test:mirror', x: 1, y: 2, data: { reach: 3, f: () => 1 } as never })).toEqual(['A test:mirror carries data that is not plain JSON.']);
  });
});

describe('objects made from the seed', () => {
  const stripe: (n: number) => (w: World, rng: () => number) => WorldObject[] = (n) => (w, rng) => {
    const made: WorldObject[] = [];
    for (let i = 0; i < 60 && made.length < n; i++) {
      const x = 200 + rng() * 800;
      const y = 100 + rng() * 600;
      if (clearOfBodies(w, x, y, 10)) made.push(createObject('test:mirror', Math.round(x), Math.round(y), { reach: 50 }));
    }
    return made;
  };

  it('leaves the world exactly as it was when none are asked: no dice, no key', () => {
    registerObjectKind(upright);
    const base = generateWorld(77, { maxPlanets: 5, players: 3, blackHole: false });
    expect(generateWorld(77, { maxPlanets: 5, players: 3, blackHole: false, objects: [] })).toEqual(base);
    expect('objects' in base).toBe(false);
  });

  it('adds the same objects on every client from the same seed, and moves nothing else', () => {
    registerObjectKind(upright);
    const opts = { maxPlanets: 5, players: 3, blackHole: false } as const;
    const base = generateWorld(77, opts);
    const a = generateWorld(77, { ...opts, objects: [stripe(3)] });
    const b = generateWorld(77, { ...opts, objects: [stripe(3)] });
    expect(a.objects).toEqual(b.objects);
    expect(a.objects).toHaveLength(3);
    expect({ ...a, objects: undefined }).toEqual({ ...base, objects: undefined });
    expect(generateWorld(78, { ...opts, objects: [stripe(3)] }).objects).not.toEqual(a.objects);
  });

  it('gives each generator a stream of its own, so adding one does not move the first one\'s objects', () => {
    registerObjectKind(upright);
    const opts = { maxPlanets: 5, players: 3, blackHole: false } as const;
    const one = generateWorld(9, { ...opts, objects: [stripe(2)] });
    const two = generateWorld(9, { ...opts, objects: [stripe(2), stripe(2)] });
    expect(two.objects!.slice(0, 2)).toEqual(one.objects);
  });

  it('leaves out what a generator made badly: an unknown kind, outside the field, or standing on a ship', () => {
    registerObjectKind(upright);
    const w = world();
    const ship = w.ships[0];
    generateObjects(w, 1, [() => [
      { kind: 'nope:none', x: 100, y: 100 },
      { kind: 'test:mirror', x: -50, y: 100, data: { reach: 40 } },
      { kind: 'test:mirror', x: ship.x, y: ship.y, data: { reach: 40 } },
      { kind: 'test:mirror', x: 640, y: 120, data: { reach: 0 } },
      { kind: 'test:mirror', x: 640, y: 120, data: { reach: 40 } },
    ]]);
    expect(w.objects).toEqual([{ kind: 'test:mirror', x: 640, y: 120, data: { reach: 40 } }]);
  });

  it('is asked by the rules of a match: a rule that is on lays its objects, one that is off none', () => {
    registerObjectKind(upright);
    registerObjectRule('test:rule', (extra) => (extra?.['test:rule'] === 2 ? stripe(2) : null));
    expect(ruleObjectGenerators(undefined)).toEqual([]);
    expect(ruleObjectGenerators({ 'test:rule': 1 })).toEqual([]);
    expect(ruleObjectGenerators({ 'test:rule': 2 })).toHaveLength(1);
    expect(registerObjectRule('test:rule', () => null)).toBe(false);
  });

  it('is found by a ship standing in an object, as a sentence', () => {
    registerObjectKind(upright);
    const w = world();
    w.objects = [createObject('test:mirror', w.ships[1].x, w.ships[1].y, { reach: 30 })];
    expect(worldObjectProblems(w)).toEqual(['Ship 1 is inside a test:mirror.']);
  });
});

describe('objects in what is copied, flown again and sent', () => {
  it('copies with the world and shares nothing with the original', () => {
    registerObjectKind(upright);
    const w = withObjects([createObject('test:mirror', 600, 300, { reach: 90 })]);
    const copy = cloneWorld(w);
    expect(copy.objects).toEqual(w.objects);
    copy.objects![0].data!.reach = 1;
    copy.objects![0].x = 1;
    expect(w.objects![0]).toEqual({ kind: 'test:mirror', x: 600, y: 300, data: { reach: 90 } });
  });

  it('survives JSON as a snapshot is sent, and the world that comes back flies the same flight', () => {
    registerObjectKind(upright);
    const w = withObjects([createObject('test:mirror', 600, 0)]);
    const wire = JSON.parse(JSON.stringify(w)) as World;
    expect(wire.objects).toEqual(w.objects);
    expect(fly(wire)).toEqual(fly(w));
  });

  it('is flown again by a volley restored from a snapshot, and by the killcam\'s copy of the world', () => {
    registerObjectKind(upright);
    const w = withObjects([createObject('test:mirror', 600, 0)]);
    const aims = [{ player: 0, angle: 20, power: 70 }];
    const live = new Volley(cloneWorld(w), aims, plain, false);
    for (let i = 0; i < 400 && !live.done; i++) live.step();
    const snapshot = live.snapshot();
    // A guest: the world as it came over the wire, a volley that takes the host's state, and the flight goes on from there.
    const guest = new Volley(JSON.parse(JSON.stringify(cloneWorld(w))), aims, plain, false);
    guest.restore(JSON.parse(JSON.stringify(snapshot)));
    for (let i = 0; i < 2000 && !(live.done && guest.done); i++) {
      live.step();
      guest.step();
    }
    expect(guest.shots[0].shot.x).toBe(live.shots[0].shot.x);
    expect(guest.shots[0].shot.end).toEqual(live.shots[0].shot.end);
    // The killcam flies a clone of the world from the start with the same aims.
    const replay = new Volley(cloneWorld(w), aims, plain, true);
    for (let i = 0; i < 6000 && !replay.done; i++) replay.step();
    expect(replay.shots[0].shot.x).toBe(live.shots[0].shot.x);
    expect(replay.shots[0].trail).toEqual(live.shots[0].trail);
  });
});

describe('a world laid out by hand with objects', () => {
  const layout = (objects: WorldObject[]): SectorLayout => ({
    planets: [],
    pilot: { x: 200, y: 400 },
    targets: [{ x: 200, y: 700 }],
    shots: 3,
    objects,
  });

  it('keeps them in the sector, flown by every shot, and says in words when a ship stands in one', () => {
    registerObjectKind(upright);
    const sector = layoutSector(layout([createObject('test:mirror', 700, 400, { reach: 200 })]));
    expect(sector.world.objects).toEqual([createObject('test:mirror', 700, 400, { reach: 200 })]);
    expect(layoutProblems(layout([createObject('test:mirror', 200, 700, { reach: 100 })]))).toEqual(['Target 1 is inside a test:mirror.']);
    expect(layoutProblems(layout([{ kind: 'nope:none', x: 1, y: 1 }]))).toEqual(['The object nope:none is not known to this build.']);
    expect(() => layoutSector(layout([{ kind: 'nope:none', x: 1, y: 1 }]))).toThrow(/not known/);
  });
});

/**
 * The pilot at the bottom and one target straight above it, with a flat stopper across the line between them; a mirror standing upright at
 * x = 800. A shot can only get to the target by flying to the right of the mirror's image of it and coming back off the mirror.
 */
const BLOCK = (): WorldObject => createObject('test:stopper', 200, 300, { w: 70, h: 10 });
const MIRROR = (): WorldObject => createObject('test:mirror', 800, 400, { reach: 600 });
const bank = (objects: WorldObject[]): SectorLayout => ({ planets: [], pilot: { x: 200, y: 400 }, targets: [{ x: 200, y: 200 }], shots: 3, objects });

function flies(w: World, angle: number, power: number): { kind: string; ship?: number } {
  const shot = new Shot(w, 0, angle, power, { edges: 'void', timeLimit: 20 });
  let end = shot.step();
  while (!end) end = shot.step();
  return { kind: end.kind, ship: end.kind === 'ship' ? end.ship : undefined };
}

describe('proving a sector with objects', () => {
  it('finds no way to a target a wall seals off, and says so in words', () => {
    registerObjectKind(upright);
    registerObjectKind(stopper);
    expect(proveSector(layoutSector(bank([]))).unreachable).toEqual([]);
    const sealed = bank([BLOCK()]);
    expect(proveSector(layoutSector(sealed)).unreachable).toEqual([1]);
    expect(checkLayout(sealed).problems.join(' ')).toContain('Target 1 cannot be reached');
  });

  it('flies the mirror: a target only a bounce reaches is proven reachable with it, and the witness hits when it is flown again', () => {
    registerObjectKind(upright);
    registerObjectKind(stopper);
    const proof = proveSector(layoutSector(bank([BLOCK(), MIRROR()])));
    expect(proof.unreachable).toEqual([]);
    const { angle, power } = proof.targets[0].shot!;
    expect(flies(layoutSector(bank([BLOCK(), MIRROR()])).world, angle, power)).toEqual({ kind: 'ship', ship: 1 });
    // The same shot in the world without the mirror misses: the object is what made it a hit.
    expect(flies(layoutSector(bank([BLOCK()])).world, angle, power).ship).toBeUndefined();
  });
});

describe('the CPU planner', () => {
  it('plans in the world with the objects in it: it banks a shot off the mirror, and finds no hit without it', () => {
    registerObjectKind(upright);
    registerObjectKind(stopper);
    const rules: ShotRules = { edges: 'void', timeLimit: 20 };
    // What the planner expected of the shot it chose (the real physics, before the launch's own error): does it hit?
    const planned = (world: World, seed: number): string => {
      let predicted = 'none';
      planShotNow(world, 0, { rules, level: 'hard', attempt: 3, fixedPower: null, rng: createRng(seed), onDecision: (d) => { predicted = d.predicted.end.kind; } });
      return predicted;
    };
    const withMirror = layoutSector(bank([BLOCK(), MIRROR()])).world;
    const without = layoutSector(bank([BLOCK()])).world;
    const seeds = [1, 2, 3, 4, 5, 6];
    expect(seeds.map((seed) => planned(withMirror, seed))).toContain('ship');
    expect(seeds.map((seed) => planned(without, seed))).not.toContain('ship');
  });
});
