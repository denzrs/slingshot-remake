import { avatarPaths, drawnAvatar, type Avatar } from '../platform/avatars';

const paths = new Map<string, Path2D>();

/** A symbol as a canvas path, built once per symbol. Its cut-outs are holes (even-odd). */
function pathOf(avatar: Avatar): Path2D {
  // A name this client does not have is drawn as the avatar that stands in for it (and shares its path).
  const drawn = drawnAvatar(avatar);
  let path = paths.get(drawn);
  if (!path) {
    path = new Path2D(avatarPaths(drawn).join(' '));
    paths.set(drawn, path);
  }
  return path;
}

/** Draws a symbol centred on (x, y), `size` across, in `color`; sizes are in the units of the current transform. */
export function drawAvatar(ctx: CanvasRenderingContext2D, avatar: Avatar, x: number, y: number, size: number, color: string): void {
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = color;
  ctx.fill(pathOf(avatar), 'evenodd');
  ctx.restore();
}
