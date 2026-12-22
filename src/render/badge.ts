import { badgeDefinition } from '../data/badges';

const paths = new Map<string, Path2D>();

/** The width a badge takes beside a name, gap included, when it is `size` across; 0 when there is nothing to draw. */
export function badgeRoom(badge: string | null, size: number, gap: number): number {
  return badgeDefinition(badge) ? size + gap : 0;
}

/** Draws a badge with its left edge at `x`, centred on `y`, `size` across; in its own colour, else the player's. Nothing for none or an unknown name. */
export function drawBadge(ctx: CanvasRenderingContext2D, badge: string | null, x: number, y: number, size: number, playerColor: string): void {
  const definition = badgeDefinition(badge);
  if (!definition) return;
  let path = paths.get(definition.id);
  if (!path) {
    path = new Path2D(definition.paths.join(' '));
    paths.set(definition.id, path);
  }
  ctx.save();
  ctx.translate(x, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = definition.color ?? playerColor;
  ctx.fill(path, 'evenodd');
  ctx.restore();
}
