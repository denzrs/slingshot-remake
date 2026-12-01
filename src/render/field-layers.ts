import type { World } from '../sim/physics';

/**
 * Field layers: something drawn on the playing field that is not the game's own (a mirror, a wind's arrows, a zone), in field
 * units, over the planets and trails and under the ships. A layer is drawn only in a match that stays on this device (the
 * ones whose mechanics from outside act), and costs nothing while none is added.
 */

/** What a layer is shown of the frame. */
export interface FieldScene {
  world: World;
  /** The renderer's clock in seconds, for what moves. */
  time: number;
}

export interface FieldLayer {
  /** A name of its own: lower case, digits and hyphens, with the extension's id in front (`mine:wind`) when it comes from one. */
  id: string;
  /** Draws in field units: the transform is the field's, the state is saved and restored around it. Cheap: it runs every frame. */
  draw(ctx: CanvasRenderingContext2D, scene: FieldScene): void;
}

const layers: FieldLayer[] = [];
const failed = new Set<string>();

/** Adds a layer. False when its name is not well formed or taken. Layers are drawn in the order they were added. */
export function registerFieldLayer(layer: FieldLayer): boolean {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*(:[a-z0-9]+(-[a-z0-9]+)*)?$/.test(layer.id) || layers.some((l) => l.id === layer.id)) return false;
  layers.push(layer);
  return true;
}

export function unregisterFieldLayer(id: string): boolean {
  const at = layers.findIndex((l) => l.id === id);
  if (at < 0) return false;
  layers.splice(at, 1);
  failed.delete(id);
  return true;
}

/** The layers to draw; an empty list in nearly every frame. */
export const fieldLayers = (): readonly FieldLayer[] => layers;

/** Draws every layer; one that throws is named once on the console and skipped from then on, so the frame still comes out. */
export function drawFieldLayers(ctx: CanvasRenderingContext2D, scene: FieldScene): void {
  for (const layer of layers) {
    if (failed.has(layer.id)) continue;
    ctx.save();
    try {
      layer.draw(ctx, scene);
    } catch (error) {
      failed.add(layer.id);
      console.error(`Field layer ${layer.id} failed and is left out:`, error);
    }
    ctx.restore();
  }
}
