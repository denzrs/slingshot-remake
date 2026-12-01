import { afterEach, describe, expect, it } from 'vitest';
import { registerMechanic, unregisterMechanic, type Mechanic } from '../../src/sim/mechanics';
import { Shot, type ShotEnd, type ShotRules, type World } from '../../src/sim/physics';
import { generateWorld } from '../../src/sim/world';
import { Volley } from '../../src/sim/volley';

const world = (): World => generateWorld(5, { maxPlanets: 4, players: 3, blackHole: false, teams: null });
const plain: ShotRules = { edges: 'void', timeLimit: 10 };
const local: ShotRules = { ...plain, extra: true };

/** A constant push: a wind, in one small object. */
const wind = (id = 'wind-test'): Mechanic => ({
  id,
  applies: () => true,
  force: (_shot, pull) => {
    pull.ay += 120;
  },
});

/** A mirror standing upright at x = 600: a shot that crosses it comes back. */
const mirror: Mechanic = {
  id: 'mirror-test',
  applies: () => true,
  touch(shot, fromX) {
    if ((fromX - 600) * (shot.x - 600) >= 0) return;
    shot.x = 1200 - shot.x;
    shot.vx = -shot.vx;
  },
};

function fly(rules: ShotRules, w = world(), angle = 20): { x: number; y: number; steps: number; end: string } {
  const shot = new Shot(w, 0, angle, 70, rules);
  let steps = 0;
  let end = shot.step();
  while (!end && steps < 5000) {
    end = shot.step();
    steps++;
  }
  return { x: shot.x, y: shot.y, steps, end: end?.kind ?? 'open' };
}

afterEach(() => {
  for (const id of ['wind-test', 'wind-two', 'mirror-test', 'drag-test', 'beacon-test', 'ghost-test', 'tally-test']) unregisterMechanic(id);
});

describe('a force', () => {
  it('bends the flights of a match that stays on this device, as soon as it is registered', () => {
    const before = fly(local);
    expect(registerMechanic(wind())).toBe(true);
    const after = fly(local);
    expect(Math.abs(after.y - before.y)).toBeGreaterThan(20);
    expect(unregisterMechanic('wind-test')).toBe(true);
    expect(fly(local)).toEqual(before);
  });

  it('never acts in a flight that is not marked as local: an online game, a replay, the daily', () => {
    const before = fly(plain);
    registerMechanic(wind());
    expect(fly(plain)).toEqual(before);
    expect(new Shot(world(), 0, 20, 70, plain).mechanicIds).toEqual([]);
  });

  it('is asked once per shot whether it acts, and is left out when it does not', () => {
    let asked = 0;
    registerMechanic({ ...wind(), applies: () => (asked++, false) });
    const before = fly(local);
    expect(asked).toBe(1);
    expect(new Shot(world(), 0, 20, 70, local).mechanicIds).toEqual([]);
    unregisterMechanic('wind-test');
    expect(fly(local)).toEqual(before);
  });

  it('acts in the order of registering, and each can be taken away on its own', () => {
    registerMechanic(wind());
    registerMechanic(wind('wind-two'));
    expect(new Shot(world(), 0, 20, 70, local).mechanicIds).toEqual(['wind-test', 'wind-two']);
    unregisterMechanic('wind-two');
    expect(new Shot(world(), 0, 20, 70, local).mechanicIds).toEqual(['wind-test']);
  });

  it('refuses a name that is not well formed or taken, and the game\'s own cannot be replaced', () => {
    expect(registerMechanic(wind('Not Well'))).toBe(false);
    expect(registerMechanic(wind())).toBe(true);
    expect(registerMechanic(wind())).toBe(false);
    expect(registerMechanic({ ...wind('ship-pull') })).toBe(false);
  });
});

describe('a drag', () => {
  it('slows the shot after the pull has acted, before it moves', () => {
    const before = fly(local);
    registerMechanic({ id: 'drag-test', applies: () => true, drag: (shot) => { shot.vx *= 0.99; shot.vy *= 0.99; } });
    const after = fly(local);
    expect(after.steps).not.toBe(before.steps);
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(20);
  });
});

describe('a touch', () => {
  it('moves and bends the shot where it is: a mirror turns it back', () => {
    const w = world();
    w.planets = [];
    const open = new Shot(w, 0, 0, 70, local);
    for (let i = 0; i < 60; i++) open.step();
    registerMechanic(mirror);
    const mirrored = new Shot(w, 0, 0, 70, local);
    for (let i = 0; i < 400; i++) mirrored.step();
    expect(open.vx).toBeGreaterThan(0);
    expect(mirrored.vx).toBeLessThan(0);
  });

  it('can swallow the shot: true ends it as lost', () => {
    const w = world();
    w.planets = [];
    registerMechanic({ id: 'drag-test', applies: () => true, touch: (shot) => shot.x > 500 });
    const shot = new Shot(w, 0, 0, 70, local);
    let end = null;
    for (let i = 0; i < 3000 && !end; i++) end = shot.step();
    expect(end).toEqual({ kind: 'lost' });
    expect(shot.x).toBeLessThan(700);
  });
});

describe('what a mechanic keeps in the shot', () => {
  const beacon: Mechanic = {
    id: 'beacon-test',
    applies: () => true,
    touch(shot) {
      const seen = shot.memory('beacon-test', () => ({ passes: 0, above: shot.y < 400 }));
      const above = shot.y < 400;
      if (above !== seen.above) seen.passes++;
      seen.above = above;
    },
  };

  it('is the shot\'s own, and a forked shot has a copy that goes its own way', () => {
    registerMechanic(beacon);
    const w = world();
    w.planets = [];
    const a = new Shot(w, 0, 20, 70, local);
    for (let i = 0; i < 40; i++) a.step();
    const before = a.memory('beacon-test', () => ({ passes: -1, above: false }));
    const b = a.fork(0);
    const copy = b.memory('beacon-test', () => ({ passes: -1, above: false }));
    expect(copy).toEqual(before);
    expect(copy).not.toBe(before);
    copy.passes = 99;
    expect(a.memory('beacon-test', () => ({ passes: -1, above: false })).passes).not.toBe(99);
  });
});

describe('a forked shot', () => {
  it('flies the same as the shot it came from, under a force, a drag and a touch', () => {
    registerMechanic(wind());
    registerMechanic(mirror);
    registerMechanic({ id: 'drag-test', applies: () => true, drag: (shot) => { shot.vx *= 0.999; } });
    const a = new Shot(world(), 0, 20, 70, local);
    for (let i = 0; i < 40; i++) a.step();
    const b = a.fork(0);
    for (let i = 0; i < 160; i++) {
      a.step();
      b.step();
    }
    expect([b.x, b.y]).toEqual([a.x, a.y]);
  });
});

describe('the game\'s own mechanics', () => {
  it('act in every flight: sudden death\'s ships pull on a shot, local or not', () => {
    const w = world();
    const without = fly(plain, w);
    w.ships[1].pull = 8;
    const pulled = fly(plain, w);
    expect(pulled.x === without.x && pulled.y === without.y && pulled.steps === without.steps).toBe(false);
    expect(new Shot(w, 0, 20, 70, plain).mechanicIds).toEqual(['ship-pull']);
  });

  it('are only the ones that are needed: a plain flight has none', () => {
    expect(new Shot(world(), 0, 20, 70, plain).mechanicIds).toEqual([]);
  });
});

/** The first angle at which a shot from seat 0 ends on something of this kind, with where it ends. */
function aimAt(w: World, kind: ShotEnd['kind'], rules: ShotRules): { angle: number; end: ShotEnd } {
  for (let angle = -80; angle <= 80; angle += 2) {
    const shot = new Shot(w, 0, angle, 70, rules);
    let end = shot.step();
    for (let i = 0; i < 5000 && !end; i++) end = shot.step();
    if (end?.kind === kind) return { angle, end };
  }
  throw new Error(`no shot ends on ${kind}`);
}

describe('a hit', () => {
  it('can let the shot through a planet, a ship or a hole as if it had not been there', () => {
    const w = world();
    for (const kind of ['planet', 'ship'] as const) {
      const { angle, end } = aimAt(w, kind, local);
      const asked: string[] = [];
      registerMechanic({ id: 'ghost-test', applies: () => true, hit: (_shot, contact) => (asked.push(contact.kind), contact.kind === kind) });
      const shot = new Shot(w, 0, angle, 70, local);
      let after = shot.step();
      for (let i = 0; i < 5000 && !after; i++) after = shot.step();
      expect(asked).toContain(kind);
      expect(after).not.toEqual(end);
      unregisterMechanic('ghost-test');
    }
  });

  it('leaves the flight as it was when it lets nothing through, and is asked only on contact', () => {
    const w = world();
    const { angle, end } = aimAt(w, 'planet', local);
    let asked = 0;
    registerMechanic({ id: 'ghost-test', applies: () => true, hit: () => { asked++; } });
    const shot = new Shot(w, 0, angle, 70, local);
    let after = shot.step();
    for (let i = 0; i < 5000 && !after; i++) after = shot.step();
    expect(after).toEqual(end);
    expect(asked).toBe(1);
  });

  it('never acts in a flight that is not marked as local', () => {
    const w = world();
    const { angle, end } = aimAt(w, 'planet', plain);
    registerMechanic({ id: 'ghost-test', applies: () => true, hit: () => true });
    const shot = new Shot(w, 0, angle, 70, plain);
    let after = shot.step();
    for (let i = 0; i < 5000 && !after; i++) after = shot.step();
    expect(after).toEqual(end);
  });
});

describe('an end', () => {
  it('is told how the flight ended, once, and can write it into the shot\'s memory', () => {
    const w = world();
    const seen: string[] = [];
    registerMechanic({
      id: 'tally-test',
      applies: () => true,
      end(shot, end) {
        seen.push(end.kind);
        shot.memory('tally-test', () => ({ ended: '' })).ended = end.kind;
      },
    });
    const shot = new Shot(w, 0, 20, 70, local);
    let end = shot.step();
    for (let i = 0; i < 5000 && !end; i++) end = shot.step();
    expect(seen).toEqual([end!.kind]);
    expect(shot.memory('tally-test', () => ({ ended: '' })).ended).toBe(end!.kind);
  });
});

describe('what a mechanic keeps in a shot, in a volley\'s snapshot', () => {
  it('goes into the snapshot and comes back from it, so a guest goes on from the same memory', () => {
    const w = world();
    const flying = new Volley(w, [{ player: 0, angle: 20, power: 60 }], local, false);
    for (let i = 0; i < 30; i++) flying.step();
    flying.shots[0].shot.memory('keep-test', () => ({ passes: 0 })).passes = 3;
    const saved = JSON.parse(JSON.stringify(flying.snapshot()));
    expect(saved.shots[0].memory).toEqual({ 'keep-test': { passes: 3 } });

    const guest = new Volley(w, [{ player: 0, angle: 20, power: 60 }], local, false);
    guest.restore(saved);
    expect(guest.shots[0].shot.memory('keep-test', () => ({ passes: -1 })).passes).toBe(3);
    // It is a copy: the guest's memory is not the snapshot's.
    guest.shots[0].shot.memory('keep-test', () => ({ passes: -1 })).passes = 4;
    expect(saved.shots[0].memory['keep-test'].passes).toBe(3);
    // A snapshot from before memory was in it (or from a shot that kept none) empties it.
    guest.restore({ ...saved, shots: saved.shots.map((shot: object) => ({ ...shot, memory: undefined })) });
    expect(guest.shots[0].shot.memory('keep-test', () => ({ passes: -1 })).passes).toBe(-1);
  });

  it('is left out of the snapshot of a shot that kept nothing, which is every shot of the game\'s own', () => {
    const volley = new Volley(world(), [{ player: 0, angle: 20, power: 60 }], plain, false);
    for (let i = 0; i < 10; i++) volley.step();
    expect(volley.snapshot().shots[0].memory).toBeUndefined();
  });
});
