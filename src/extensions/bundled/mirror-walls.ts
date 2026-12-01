import { ChallengeMatch } from '../../game';
import type { Settings } from '../../data/settings';
import { buildSector, dailyChallenge, type Challenge, type Sector } from '../../sim/challenge';
import { FIELD } from '../../sim/config';
import { clearOfBodies, type ObjectGenerator, type WorldObject } from '../../sim/objects';
import type { Shot, World } from '../../sim/physics';
import { range } from '../../sim/rng';
import { defineExtension, defineWorldObject } from '../registry';

/**
 * Example of an object of the world: a mirror wall. A wall of light that a shot bounces off, with its angle kept (angle in, angle out),
 * standing on the field like a planet does. Unlike a mechanic with a picture beside it, the mirror is data of the world
 * (`World.objects`: its place, `length`, `angle`), so it is made from the seed, copied with the world, sent in snapshots, replayed in
 * the killcam, laid out by hand, proven by `proveSector`, saved in a map file and flown by the CPU's planner without anybody doing
 * more than registering the kind. This file shows the three ways an object gets into a world:
 *
 * - a rule (`mirrors`: none, one, two or three walls in the field), which is how an object gets into an online game: the rule is on only when
 *   every client at the table has it (`EXTRA_RULES=mirror-walls:mirrors=choice:0|1|2|3` on the relay);
 * - a mode, a single-player run of five sectors whose worlds are grown with mirrors in them, every target proven reachable
 *   with the mirrors acting (`buildSector(spec, { objects })`);
 * - `layoutSector({ …, objects })`, a world laid out by hand, for a map editor.
 *
 * Switch it on with `?ext=mirror-walls`.
 */

export interface MirrorData {
  /** Wall length in field units. */
  length: number;
  /** Direction along the wall, in degrees. */
  angle: number;
  [key: string]: number;
}

const KIND = 'mirror-walls:mirror';
const MIN_LENGTH = 24;
const MAX_LENGTH = 520;
/** How far from the wall a ship or a planet's edge stays. */
const BODY_MARGIN = 28;

export type Mirror = WorldObject<MirrorData>;

/** The two ends of a mirror, in field units. */
export function mirrorEnds(mirror: Mirror): { ax: number; ay: number; bx: number; by: number } {
  const { length, angle } = mirror.data ?? { length: 100, angle: 0 };
  const a = (angle * Math.PI) / 180;
  const dx = (Math.cos(a) * length) / 2;
  const dy = (Math.sin(a) * length) / 2;
  return { ax: mirror.x - dx, ay: mirror.y - dy, bx: mirror.x + dx, by: mirror.y + dy };
}

/** How far a point is from the wall. */
export function distanceToMirror(mirror: Mirror, x: number, y: number): number {
  const { ax, ay, bx, by } = mirrorEnds(mirror);
  const ex = bx - ax;
  const ey = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
  return Math.hypot(x - (ax + t * ex), y - (ay + t * ey));
}

/**
 * A shot that crossed the wall this step is put back on the side it came from, as the edge of a bouncing field does: its place and
 * its velocity are mirrored in the wall's line. Pure: it reads the shot and the wall and nothing else.
 */
export function reflectOffMirror(shot: Shot, mirror: Mirror, fromX: number, fromY: number): boolean {
  const { ax, ay, bx, by } = mirrorEnds(mirror);
  const ex = bx - ax;
  const ey = by - ay;
  const side0 = ex * (fromY - ay) - ey * (fromX - ax);
  const side1 = ex * (shot.y - ay) - ey * (shot.x - ax);
  if (side0 === 0 || side0 * side1 > 0) return false;
  // Where the path meets the wall's line, as a share of the wall: outside 0…1 the shot passes beside it.
  const along = (side0 / (side0 - side1));
  const hitX = fromX + (shot.x - fromX) * along;
  const hitY = fromY + (shot.y - fromY) * along;
  const share = ((hitX - ax) * ex + (hitY - ay) * ey) / (ex * ex + ey * ey);
  if (share < 0 || share > 1) return false;
  const len = Math.hypot(ex, ey);
  const nx = -ey / len;
  const ny = ex / len;
  const d = (shot.x - ax) * nx + (shot.y - ay) * ny;
  shot.x -= 2 * d * nx;
  shot.y -= 2 * d * ny;
  const dot = shot.vx * nx + shot.vy * ny;
  shot.vx -= 2 * dot * nx;
  shot.vy -= 2 * dot * ny;
  return true;
}

/** `count` mirrors standing clear of the planets, holes, ships and each other: the generator a rule and a run both use. */
export function mirrorWalls(count: number): ObjectGenerator {
  return (world: World, rng) => {
    const made: Mirror[] = [];
    for (let attempt = 0; made.length < count && attempt < 200; attempt++) {
      const length = Math.round(range(rng, 70, 150));
      const angle = Math.round(range(rng, 0, 180) / 5) * 5;
      const x = range(rng, 220, FIELD.width - 220);
      const y = range(rng, 170, FIELD.height - 120);
      const mirror: Mirror = { kind: KIND, x, y, data: { length, angle } };
      const { ax, ay, bx, by } = mirrorEnds(mirror);
      // Clear at both ends and in the middle, and of the mirrors already standing.
      const clear = [[ax, ay], [x, y], [bx, by]].every(([px, py]) => clearOfBodies(world, px, py, BODY_MARGIN, 18))
        && world.planets.every((p) => distanceToMirror(mirror, p.x, p.y) > p.radius + BODY_MARGIN)
        && made.every((other) => distanceToMirror(other, x, y) > 60 && distanceToMirror(mirror, other.x, other.y) > 60);
      if (clear) made.push(mirror);
    }
    return made;
  };
}

const gleam = (ctx: CanvasRenderingContext2D, mirror: Mirror): void => {
  const { ax, ay, bx, by } = mirrorEnds(mirror);
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(154, 215, 255, 0.22)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.strokeStyle = '#d8f1ff';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#9ad7ff';
  for (const [x, y] of [[ax, ay], [bx, by]]) {
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
};

/**
 * Five sectors, each with more mirrors in the field than the one before. The worlds come from the day's own five sector descriptions
 * (planets, shots, difficulty), grown with the mirrors in, and every target is placed where a shot that hits is known, flown with the
 * mirrors acting. The run is its own and never the day's result.
 */
export class MirrorRun extends ChallengeMatch {
  reportsAsDaily = false;

  constructor(settings: Settings, challenge: Challenge = dailyChallenge('2026-12-01')) {
    super(settings, challenge);
  }

  protected makeSector(index: number): Sector {
    return buildSector(this.challenge.sectors[index], { objects: [mirrorWalls(Math.min(3, 1 + Math.floor(index / 2)))] });
  }

  heading(): { title: string; subtitle: string } {
    return { title: 'Spiegelflug', subtitle: `${this.round}/${this.totalRounds}` };
  }
}

export default defineExtension({
  id: 'mirror-walls',
  title: { de: 'Spiegelwände', en: 'Mirror walls' },
  description: {
    de: 'Wände aus Licht im Feld: Schüsse prallen ab. Eine Regel für Spiele und ein Solo-Lauf mit Spiegeln.',
    en: 'Walls of light in the field that shots bounce off. A rule for games and a single-player run with mirrors.',
  },
  optIn: true,
  worldObjects: [
    defineWorldObject<MirrorData>({
      id: 'mirror',
      name: { de: 'Spiegelwand', en: 'Mirror wall' },
      defaults: { length: 100, angle: 0 } as MirrorData,
      problems(mirror) {
        const { length, angle } = mirror.data ?? ({} as Partial<MirrorData>);
        const problems: string[] = [];
        if (!(typeof length === 'number' && length >= MIN_LENGTH && length <= MAX_LENGTH)) problems.push(`A mirror wall is between ${MIN_LENGTH} and ${MAX_LENGTH} long.`);
        if (typeof angle !== 'number') problems.push('A mirror wall has no angle.');
        return problems;
      },
      covers: (mirror, x, y, margin) => distanceToMirror(mirror, x, y) < margin + 3,
      touch: (shot, mirror, fromX, fromY) => void reflectOffMirror(shot, mirror, fromX, fromY),
      draw: (ctx, mirror) => gleam(ctx, mirror),
    }),
  ],
  rules: [
    {
      id: 'mirrors',
      kind: 'choice',
      default: 0,
      options: [0, 1, 2, 3],
      optionLabels: {
        0: { de: 'Keine', en: 'None' },
        1: { de: 'Eine', en: 'One' },
        2: { de: 'Zwei', en: 'Two' },
        3: { de: 'Drei', en: 'Three' },
      },
      label: { de: 'Spiegelwände', en: 'Mirror walls' },
      hint: { de: 'Wände aus Licht im Feld: Schüsse prallen daran ab.', en: 'Walls of light in the field that shots bounce off.' },
      group: 'field',
      objects: (value) => mirrorWalls(Number(value)),
    },
  ],
  mode: {
    hint: { de: 'Fünf Sektoren mit Spiegelwänden im Feld', en: 'Five sectors with mirror walls in the field' },
    create(settings) {
      const match = new MirrorRun(settings);
      match.newMatch();
      return match;
    },
  },
});
