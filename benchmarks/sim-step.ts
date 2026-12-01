// What a step of the simulation costs, and what a hook in it would cost. Run it before and after any change to
// `Shot.step` (or to what it calls), next to `npm test`, whose golden records say the flights are still the same:
//
//   npm run bench:sim
//
// Knobs (environment): SHOTS (4000 shots per round), ROUNDS (7, the median is reported), BENCH_JSON (a path: the figures as JSON).
//
// A: `Shot.step` on a plain field and on a crowded one (nebulae, a wormhole, a defense, a black hole).
// B: what a CPU's planning does all day: `simulateShot` on random aims.
// C: the cost of an extension point in a loop of this shape, measured on a copy of the step's core (gravity from every
//    planet and the move) so that the answer does not depend on touching the real one: no hook, a list that is empty,
//    one hook, four different hooks, eight different hooks, and a switch on a tag instead of a call.

import { writeFileSync } from 'node:fs';
import { cloneWorld, Shot, simulateShot, type ShotRules, type World } from '../src/sim/physics';
import { createRng, range } from '../src/sim/rng';
import { generateWorld } from '../src/sim/world';

const SHOTS = Number(process.env.SHOTS ?? 4000);
const ROUNDS = Number(process.env.ROUNDS ?? 7);

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const fmt = (v: number, digits = 1) => v.toLocaleString('en-US', { maximumFractionDigits: digits });
const rules: ShotRules = { edges: 'void', timeLimit: 10 };

function plain(seed: number): World {
  return generateWorld(seed, { maxPlanets: 6, players: 3, blackHole: false, teams: null });
}

function crowded(seed: number): World {
  const world = generateWorld(seed, { maxPlanets: 6, players: 3, blackHole: true, teams: null });
  world.nebulae.push({ x: 500, y: 300, radius: 110, seed }, { x: 800, y: 560, radius: 90, seed: seed + 1 });
  world.wormholes.push({ id: 0, ax: 300, ay: 250, bx: 950, by: 600, radius: 22 });
  const planet = world.planets[0];
  world.defenses.push({ x: planet.x + planet.radius, y: planet.y, radius: planet.radius * 1.7, planet: planet.seed, owner: 1, protects: [1] });
  return world;
}

interface Row { label: string; value: number; unit: string; note?: string }
const rows: Row[] = [];

function time(fn: () => number): { seconds: number; count: number } {
  const t0 = performance.now();
  const count = fn();
  return { seconds: (performance.now() - t0) / 1000, count };
}

// ————— A: the step —————

function flights(worlds: World[]): number {
  const rng = createRng(4242);
  let steps = 0;
  for (let i = 0; i < SHOTS; i++) {
    const world = worlds[i % worlds.length];
    const shot = new Shot(world, 0, range(rng, 0, 360), range(rng, 25, 100), rules, false);
    let end = shot.end;
    while (!end) {
      end = shot.step();
      steps++;
    }
  }
  return steps;
}

for (const [label, make] of [['plain field', plain], ['crowded field', crowded]] as const) {
  const worlds = Array.from({ length: 12 }, (_, i) => cloneWorld(make(i + 1)));
  flights(worlds); // warm up the compiler
  const runs = Array.from({ length: ROUNDS }, () => time(() => flights(worlds)));
  const ns = median(runs.map((r) => (r.seconds / r.count) * 1e9));
  rows.push({ label: `A  Shot.step, ${label}`, value: ns, unit: 'ns/step', note: `${fmt(1e9 / ns / 1e6, 2)} M steps/s` });
}

// ————— B: planning —————

function planning(worlds: World[]): number {
  const rng = createRng(777);
  for (let i = 0; i < SHOTS; i++) simulateShot(worlds[i % worlds.length], 0, range(rng, 0, 360), range(rng, 25, 100), rules, [], [], false, false);
  return SHOTS;
}
{
  const worlds = Array.from({ length: 12 }, (_, i) => cloneWorld(crowded(i + 1)));
  planning(worlds);
  const runs = Array.from({ length: ROUNDS }, () => time(() => planning(worlds)));
  const per = median(runs.map((r) => (r.seconds / r.count) * 1e6));
  rows.push({ label: 'B  simulateShot, crowded field', value: per, unit: 'µs/shot', note: `${fmt(1e6 / per, 0)} shots/s` });
}

// ————— C: the cost of a hook —————

interface Body { x: number; y: number; mass: number }
const bodies: Body[] = [{ x: 300, y: 300, mass: 9e4 }, { x: 700, y: 420, mass: 6e4 }, { x: 900, y: 200, mass: 3e4 }, { x: 500, y: 650, mass: 5e4 }];
const G = 0.01;
const DT = 1 / 60;
const STEPS = 600;
const FLIGHTS = 4000;

type State = { x: number; y: number; vx: number; vy: number; time: number; k: number };
type Hook = (s: State, dt: number) => number;

/**
 * One flight loop per variant, each made from its own source so that none shares the compiler's notes on a call site
 * with another (the notes are what makes a call fast or slow, and a loop copied into five functions would still be
 * five loops; one function called five ways would be one loop that has seen everything).
 */
function loopWith(hookBlock: string): (bodies: Body[], hooks: Hook[], G: number, DT: number, flights: number, steps: number) => number {
  return new Function('bodies', 'hooks', 'G', 'DT', 'FLIGHTS', 'STEPS', `
    let sink = 0;
    for (let f = 0; f < FLIGHTS; f++) {
      const s = { x: 100 + (f % 17), y: 400, vx: 2.2, vy: -0.4 + (f % 7) * 0.1, time: 0, k: 0 };
      for (let i = 0; i < STEPS; i++) {
        let ax = 0;
        let ay = 0;
        for (const p of bodies) {
          const dx = p.x - s.x;
          const dy = p.y - s.y;
          const d2 = dx * dx + dy * dy;
          const d = Math.sqrt(d2);
          const a = (G * p.mass) / d2;
          ax += (a * dx) / d;
          ay += (a * dy) / d;
        }
        s.vx += ax * DT;
        s.vy += ay * DT;
        ${hookBlock}
        s.x += s.vx * DT;
        s.y += s.vy * DT;
        s.time += DT;
      }
      sink += s.x + s.k;
    }
    return sink;`) as never;
}

const makeHook = (k: number): Hook => {
  // Hooks that differ in their closures, as hooks from different extensions do, and each do a little real work.
  const gain = 1 + k * 1e-4;
  const cx = 200 + k * 90;
  // The work lands in a field of its own, so that no hook changes the flight and every variant flies the same path.
  return (s, dt) => {
    const dx = cx - s.x;
    s.k += (dx > 0 ? 1 : -1) * 1e-3 * gain * dt;
    return s.k;
  };
};

const EACH = 'for (let h = 0; h < hooks.length; h++) hooks[h](s, DT);';
const SWITCH = `for (let h = 0; h < hooks.length; h++) {
  switch (hooks[h]) {
    case 0: s.k += (200 - s.x > 0 ? 1 : -1) * 1e-3 * DT; break;
    case 1: s.k += (290 - s.x > 0 ? 1 : -1) * 1e-3 * DT; break;
    case 2: s.k += (380 - s.x > 0 ? 1 : -1) * 1e-3 * DT; break;
    default: s.k += (470 - s.x > 0 ? 1 : -1) * 1e-3 * DT; break;
  }
}`;
const hookRows: { label: string; source: string; hooks: Hook[] }[] = [
  { label: 'no hook', source: '', hooks: [] },
  { label: 'a list, empty (a length check)', source: `if (hooks.length !== 0) { ${EACH} }`, hooks: [] },
  { label: 'one hook', source: EACH, hooks: [makeHook(0)] },
  { label: 'four different hooks', source: EACH, hooks: [0, 1, 2, 3].map(makeHook) },
  { label: 'eight different hooks', source: EACH, hooks: [0, 1, 2, 3, 4, 5, 6, 7].map(makeHook) },
  { label: 'a switch on a tag, four kinds', source: SWITCH, hooks: [0, 1, 2, 3] as unknown as Hook[] },
];

let base = 0;
// Round-robin, so that the machine warming up or cooling down is spread over every variant alike.
const loops = hookRows.map((row) => loopWith(row.source));
const samples: number[][] = hookRows.map(() => []);
for (const loop of loops.map((fn, i) => () => fn(bodies, hookRows[i].hooks, G, DT, FLIGHTS, STEPS))) loop();
for (let round = 0; round < ROUNDS; round++) {
  loops.forEach((fn, i) => {
    const { seconds } = time(() => (fn(bodies, hookRows[i].hooks, G, DT, FLIGHTS, STEPS), FLIGHTS * STEPS));
    samples[i].push((seconds / (FLIGHTS * STEPS)) * 1e9);
  });
}
hookRows.forEach((row, i) => {
  const ns = median(samples[i]);
  if (!base) base = ns;
  rows.push({ label: `C  ${row.label}`, value: ns, unit: 'ns/step', note: base === ns ? 'baseline' : `${ns >= base ? '+' : ''}${fmt(((ns - base) / base) * 100, 1)} %` });
});

const width = Math.max(...rows.map((r) => r.label.length));
for (const r of rows) console.log(`${r.label.padEnd(width)}  ${fmt(r.value, 1).padStart(8)} ${r.unit.padEnd(8)} ${r.note ?? ''}`);
if (process.env.BENCH_JSON) writeFileSync(process.env.BENCH_JSON, JSON.stringify(rows, null, 1));
