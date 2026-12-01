import { describe, it } from 'vitest';
import { cloneWorld, Shot, type Defense, type ShotRules, type World } from '../../src/sim/physics';
import { generateWorld } from '../../src/sim/world';
import { createRng, range, type Rng } from '../../src/sim/rng';
import { Volley, type VolleyAim } from '../../src/sim/volley';
import { checkGolden, hash, num } from './golden';

/**
 * Flights flown on worlds of every kind the game has (plain, walled, looped, with a black hole, nebulae, wormholes, a
 * defense, a shield, a reversed planet, the Solar System) under every anomaly, from fixed seeds. Each flight is boiled down to
 * where it ended, how many steps it took and a hash of its whole path and everything it did on the way.
 */

const SEEDS = 10;
const SHOTS = 4;

interface Variant {
  name: string;
  world(seed: number, rng: Rng): World;
  rules: ShotRules;
  pierce?: boolean;
  plasma?: boolean;
}

const base = (seed: number, opts: { blackHole?: boolean; solar?: boolean } = {}): World =>
  generateWorld(seed, { maxPlanets: 6, players: 3, blackHole: opts.blackHole ?? false, solar: opts.solar ?? false, teams: null });

function withDefense(world: World): World {
  const planet = world.planets[0];
  const defense: Defense = { x: planet.x + planet.radius, y: planet.y, radius: planet.radius * 1.7, planet: planet.seed, owner: 1, protects: [1] };
  world.defenses.push(defense);
  return world;
}

const VARIANTS: Variant[] = [
  { name: 'plain', world: (s) => base(s), rules: { edges: 'void', timeLimit: 10 } },
  { name: 'wall', world: (s) => base(s), rules: { edges: 'wall', timeLimit: 10 } },
  { name: 'loop', world: (s) => base(s), rules: { edges: 'loop', timeLimit: 10 } },
  { name: 'trick', world: (s) => base(s), rules: { edges: 'wall', timeLimit: 10, trickShots: true } },
  { name: 'pinball', world: (s) => base(s), rules: { edges: 'void', timeLimit: 10, pinball: true } },
  { name: 'fuse', world: (s) => base(s), rules: { edges: 'void', timeLimit: 10, fuse: 4 } },
  { name: 'hole', world: (s) => base(s, { blackHole: true }), rules: { edges: 'void', timeLimit: 10 } },
  { name: 'white-hole', world: (s) => base(s, { blackHole: true }), rules: { edges: 'void', timeLimit: 10, whiteHole: true } },
  { name: 'unstable', world: (s) => base(s), rules: { edges: 'void', timeLimit: 10, unstable: true } },
  {
    name: 'nebula-wormhole',
    world: (s, rng) => {
      const world = base(s);
      world.nebulae.push({ x: range(rng, 300, 900), y: range(rng, 200, 600), radius: 110, seed: s });
      world.wormholes.push({ id: 0, ax: range(rng, 200, 500), ay: range(rng, 200, 600), bx: range(rng, 700, 1000), by: range(rng, 200, 600), radius: 22 });
      return world;
    },
    rules: { edges: 'void', timeLimit: 10 },
  },
  {
    name: 'defense-shield-reversed',
    world: (s) => {
      const world = withDefense(base(s));
      world.planets[1].reversed = true;
      world.ships[1].shield = true;
      return world;
    },
    rules: { edges: 'void', timeLimit: 10 },
  },
  { name: 'plasma', world: (s) => base(s), rules: { edges: 'wall', timeLimit: 10 }, plasma: true },
  { name: 'pierce-defense', world: (s) => withDefense(base(s)), rules: { edges: 'void', timeLimit: 10 }, pierce: true },
  {
    name: 'sudden-death-pull',
    world: (s) => {
      const world = base(s);
      world.ships[1].pull = 6;
      world.ships[2].pull = 3;
      world.ships[2].team = 1;
      return world;
    },
    rules: { edges: 'void', timeLimit: 10 },
  },
  { name: 'solar', world: (s) => base(s, { solar: true }), rules: { edges: 'void', timeLimit: 10 } },
];

/** Everything a flight did, in one line of text: where it ended, and what it hit, bounced off, passed or set off. */
function flight(world: World, variant: Variant, angle: number, power: number): string {
  const shot = new Shot(cloneWorld(world), 0, angle, power, variant.rules, true, [], variant.pierce ?? false, variant.plasma ?? false);
  const path: string[] = [];
  let steps = 0;
  let end = shot.end;
  while (!end && steps < 5000) {
    end = shot.step();
    steps++;
    if (steps % 5 === 0) path.push(`${num(shot.x, 2)},${num(shot.y, 2)}`);
  }
  const doings = {
    end,
    style: (shot.style ?? []).map((e) => e.kind),
    swingbys: shot.swingbys,
    reflects: shot.reflects.length,
    hits: shot.hits.length,
    warps: shot.warps.length,
    arms: shot.arms.length,
    warnings: shot.warnings.length,
    bumps: shot.bumps.length,
    wraps: shot.wraps,
    returns: shot.returns,
    launches: shot.launches.length,
    strays: shot.strays.length,
    planetHits: shot.planetHits.length,
    wrecks: shot.wrecks.length,
    vx: num(shot.vx, 2),
    vy: num(shot.vy, 2),
  };
  return `${end?.kind ?? 'open'}:${steps}:${hash(JSON.stringify(doings) + path.join(';'))}`;
}

describe('golden flights', () => {
  it('fly as they flew when they were recorded', () => {
    const actual: Record<string, string> = {};
    for (const variant of VARIANTS) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const rng = createRng(seed * 7919);
        const world = variant.world(seed, rng);
        for (let k = 0; k < SHOTS; k++) {
          const angle = range(rng, 0, 360);
          const power = range(rng, 25, 100);
          actual[`${variant.name}/${seed}/${k}`] = flight(world, variant, angle, power);
        }
      }
    }
    checkGolden('flights', actual);
  });

  it('fly the same in a volley, shots meeting and all', () => {
    const actual: Record<string, string> = {};
    for (const variant of VARIANTS.filter((v) => ['plain', 'trick', 'pinball', 'white-hole', 'defense-shield-reversed', 'nebula-wormhole', 'sudden-death-pull'].includes(v.name))) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const rng = createRng(seed * 104729);
        const world = cloneWorld(variant.world(seed, rng));
        const aims: VolleyAim[] = [0, 1, 2].map((player) => ({ player, angle: range(rng, 0, 360), power: range(rng, 30, 100) }));
        const volley = new Volley(world, aims, variant.rules, true);
        const events: string[] = [];
        for (let i = 0; i < 4000 && !volley.done; i++) {
          for (const event of volley.step()) events.push(JSON.stringify(event, (_, v: unknown) => (typeof v === 'number' ? Number(num(v, 2)) : v)));
        }
        const ends = volley.shots.map((s) => `${s.shot.end?.kind ?? 'open'}`).join(',');
        actual[`${variant.name}/${seed}`] = `${ends}:${volley.steps}:${hash(events.join('|'))}`;
      }
    }
    checkGolden('volleys', actual);
  });
});
