import { PHYSICS } from '../sim/config';
import { objectKind, type ObjectScene } from '../sim/objects';
import type { World } from '../sim/physics';
import type { Volley } from '../sim/volley';

/**
 * Draws the objects of a world (`sim/objects.ts`): each kind draws its own, in field units, over the planets and trails and under the
 * field layers and ships. The same drawing serves every look; a kind may name another for a look (`drawIn`), which is the only
 * way an object is told which look is on. A world without objects costs the frame one check. A kind that throws is named once on
 * the console and left out from then on, so the frame still comes out; one this build does not have is not drawn.
 */

const failed = new Set<string>();

/** Seconds the volley in the air has flown: the clock an object that moves by `shot.time` is drawn by. */
export function flightTime(volley: Volley | null): number {
  return volley ? volley.steps * PHYSICS.DT : 0;
}

export function drawWorldObjects(ctx: CanvasRenderingContext2D, world: World, volley: Volley | null, time: number, look: string): void {
  const objects = world.objects;
  if (!objects?.length) return;
  const scene: ObjectScene = { world, time, flight: flightTime(volley) };
  for (const object of objects) {
    const kind = objectKind(object.kind);
    const draw = kind?.drawIn?.[look] ?? kind?.draw;
    if (!kind || !draw || failed.has(kind.id)) continue;
    ctx.save();
    try {
      draw(ctx, object, scene);
    } catch (error) {
      failed.add(kind.id);
      console.error(`Object kind ${kind.id} failed to draw and is left out:`, error);
    }
    ctx.restore();
  }
}
