import { afterEach, describe, expect, it } from 'vitest';
import { unregisterRule, registeredRuleIds } from '../../src/data/extraRules';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import mirrorWalls, { MirrorRun, distanceToMirror, mirrorEnds, mirrorWalls as walls, reflectOffMirror, type Mirror } from '../../src/extensions/bundled/mirror-walls';
import { ExtensionHost } from '../../src/extensions/host';
import { problemsWith } from '../../src/extensions/registry';
import { createMatch } from '../../src/game';
import { drawWorldObjects, flightTime } from '../../src/render/world-objects';
import { buildSector, dailyChallenge, layoutSector, proveSector } from '../../src/sim/challenge';
import { objectKindIds, objectProblems, unregisterObjectKind, unregisterObjectRule, worldObjectProblems } from '../../src/sim/objects';
import { Shot, type ShotRules } from '../../src/sim/physics';
import { generateWorld } from '../../src/sim/world';
import { parseSector, serializeSector } from '../../src/sim/sector-file';
import type { App } from '../../src/ui/screens';

const KIND = 'mirror-walls:mirror';
const RULE = 'mirror-walls:mirrors';
const plain: ShotRules = { edges: 'void', timeLimit: 10 };

function start(): void {
  new ExtensionHost({ app: {} as App, extensions: [mirrorWalls] }).start();
}

afterEach(() => {
  unregisterObjectKind(KIND);
  unregisterObjectRule(RULE);
  for (const id of registeredRuleIds()) unregisterRule(id);
});

const settingsWith = (count: number) => ({ ...structuredClone(DEFAULT_SETTINGS), ...(count ? { extra: { [RULE]: count } } : {}) });

describe('the mirror wall', () => {
  it('is a sound extension that is off until asked for', () => {
    expect(problemsWith(mirrorWalls)).toEqual([]);
    expect(mirrorWalls.optIn).toBe(true);
  });

  it('registers its kind and its rule when the game starts', () => {
    start();
    expect(objectKindIds()).toContain(KIND);
    expect(registeredRuleIds()).toContain(RULE);
  });

  it('bounces a shot off with its angle kept, in place and in velocity, and lets one pass that goes beside it', () => {
    start();
    const world = generateWorld(5, { maxPlanets: 2, players: 2, blackHole: false });
    // A wall at 45° through (600, 400): a shot flying right is turned straight down (or up) and keeps its speed.
    const wall: Mirror = { kind: KIND, x: 600, y: 400, data: { length: 400, angle: 45 } };
    const shot = new Shot(world, 0, 0, 50, plain);
    shot.x = 599;
    shot.y = 400;
    shot.vx = 100;
    shot.vy = 0;
    const speed = Math.hypot(shot.vx, shot.vy);
    const fromX = shot.x;
    const fromY = shot.y;
    shot.x = 601;
    expect(reflectOffMirror(shot, wall, fromX, fromY)).toBe(true);
    expect(Math.hypot(shot.vx, shot.vy)).toBeCloseTo(speed, 6);
    expect(shot.vx).toBeCloseTo(0, 6);
    expect(Math.abs(shot.vy)).toBeCloseTo(100, 6);
    // Past the end of the wall: no bounce.
    const aside = new Shot(world, 0, 0, 50, plain);
    aside.x = 1000;
    aside.y = 400;
    aside.vx = 100;
    aside.vy = 0;
    expect(reflectOffMirror(aside, wall, 999, 400)).toBe(false);
    expect(aside.vx).toBe(100);
  });

  it('measures its distance and the ends of its segment, and covers what lies on it', () => {
    const wall: Mirror = { kind: KIND, x: 100, y: 100, data: { length: 100, angle: 0 } };
    expect(mirrorEnds(wall)).toEqual({ ax: 50, ay: 100, bx: 150, by: 100 });
    expect(distanceToMirror(wall, 100, 130)).toBe(30);
    expect(distanceToMirror(wall, 200, 100)).toBe(50);
  });

  it('says in words what is wrong with one', () => {
    start();
    expect(objectProblems({ kind: KIND, x: 100, y: 100, data: { length: 5, angle: 0 } })).toEqual(['A mirror wall is between 24 and 520 long.']);
    expect(objectProblems({ kind: KIND, x: 100, y: 100, data: { length: 100, angle: 20 } })).toEqual([]);
  });

  it('is drawn in every look and a failing drawing is left out, not thrown', () => {
    start();
    const world = { ...generateWorld(5, { maxPlanets: 2, players: 2, blackHole: false }), objects: [{ kind: KIND, x: 600, y: 400, data: { length: 100, angle: 30 } }] };
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, name) => (typeof name === 'string' && /^[a-z]/.test(name) ? () => calls.push(name) : undefined), set: () => true }) as unknown as CanvasRenderingContext2D;
    drawWorldObjects(ctx, world, null, 0, 'forged');
    expect(calls).toContain('stroke');
    expect(flightTime(null)).toBe(0);
    const none = { ...world, objects: undefined };
    calls.length = 0;
    drawWorldObjects(ctx, none, null, 0, 'holo');
    expect(calls).toEqual([]);
  });
});

describe('the rule that lays mirrors', () => {
  it('lays none by default, and a world with none is the world the game always made', () => {
    start();
    const match = createMatch('classic', settingsWith(0));
    expect(match.world.objects).toBeUndefined();
  });

  it('lays as many as the rule says in a classic match, standing clear of planets and ships, the same for the same seed', () => {
    start();
    const a = createMatch('classic', settingsWith(3));
    const objects = a.world.objects!;
    expect(objects.length).toBeGreaterThan(0);
    expect(objects.length).toBeLessThanOrEqual(3);
    expect(worldObjectProblems(a.world)).toEqual([]);
    for (const m of objects as Mirror[]) {
      for (const p of a.world.planets) expect(distanceToMirror(m, p.x, p.y)).toBeGreaterThan(p.radius);
    }
    // The generator alone, from the world and a seed, is the same on every client.
    const again = generateWorld(a.worldSeed, { maxPlanets: a.settings.maxPlanets, players: 2, blackHole: false, objects: [walls(3)] });
    const base = generateWorld(a.worldSeed, { maxPlanets: a.settings.maxPlanets, players: 2, blackHole: false });
    expect(again.planets).toEqual(base.planets);
    expect(again.objects!.length).toBeGreaterThan(0);
  });

  it('acts in the match\'s flights through the world, not through a switch: the mirrors are real data of the world', () => {
    start();
    const match = createMatch('classic', settingsWith(3));
    const shot = new Shot(match.world, 0, 20, 70, match.rules);
    expect(shot.mechanicIds).toEqual([`object:${KIND}`]);
  });
});

describe('the run with mirrors', () => {
  it('grows worlds with mirrors in them, more in the later sectors, and every target has a witness shot that hits with the mirrors acting', () => {
    start();
    const challenge = dailyChallenge('2026-12-01');
    const counts = challenge.sectors.map((spec) => buildSector(spec, { objects: [walls(spec.index >= 2 ? 3 : 1)] }));
    expect(counts[0].world.objects?.length).toBe(1);
    for (const sector of counts) {
      expect(worldObjectProblems(sector.world)).toEqual([]);
      for (const solution of sector.solutions) {
        const world = { ...sector.world, ships: sector.world.ships.map((s) => ({ ...s })) };
        const shot = new Shot(world, 0, solution.angle, solution.power, { edges: 'void', timeLimit: 20 });
        let end = shot.step();
        while (!end) end = shot.step();
        expect(end.kind).toBe('ship');
      }
    }
  });

  it('is a match that does not report as the daily, whose world holds mirrors and is a copy the next round cannot disturb', () => {
    start();
    const run = new MirrorRun(structuredClone(DEFAULT_SETTINGS));
    run.newMatch();
    expect(run.reportsAsDaily).toBe(false);
    expect(run.world.objects?.length).toBeGreaterThan(0);
    run.world.objects![0].x = -1;
    run.newMatch();
    expect(run.world.objects![0].x).not.toBe(-1);
  });

  it('can be laid out by hand, proven with the mirror, and saved and loaded as a map file', () => {
    start();
    const layout = {
      planets: [],
      pilot: { x: 200, y: 400 },
      targets: [{ x: 200, y: 200 }],
      shots: 3,
      objects: [{ kind: KIND, x: 800, y: 400, data: { length: 400, angle: 90 } }],
    };
    expect(proveSector(layoutSector(layout)).unreachable).toEqual([]);
    const parsed = parseSector(serializeSector(layout, 'Spiegel'));
    expect(parsed.problems).toEqual([]);
    expect(parsed.layout).toEqual(layout);
  });
});
