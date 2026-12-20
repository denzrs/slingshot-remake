import { addLookName, getLook, isExtraLookName, type BuiltInLook, type Look, type LookTitle } from '../../data/look';
import { classic } from './classic';
import { forged } from './forged';
import { holo } from './holo';
import type { Planet } from '../../sim/physics';
import type { PlanetSprite } from '../planet-common';
import type { FrameInfo, LookPainter } from './painter';

export type { LookPainter } from './painter';

/** Every look this build draws, found by name: the built-in ones, then the painters extensions registered (a `Map`, so no name can reach into `Object`). */
const painters = new Map<string, LookPainter>(Object.entries({ classic, forged, holo } satisfies Record<BuiltInLook, LookPainter>));

/**
 * Something drawn over every look at once, such as a season's snow: after the look's own `sky` and `post`. It changes pixels
 * only, like a look. Null (the default) leaves every painter as it is, so a frame without one costs nothing more.
 */
export interface LookOverlay {
  sky?(ctx: CanvasRenderingContext2D, frame: FrameInfo): void;
  post?(ctx: CanvasRenderingContext2D, frame: FrameInfo): void;
  /** Drawn over the look's own finished trail, with the same arguments (`LookPainter.trail`). */
  trail?: LookPainter['trail'];
  /** Drawn over the look's own track of a shot in flight (`LookPainter.liveTrail`). */
  liveTrail?: LookPainter['liveTrail'];
  /**
   * Painted once over every planet's sprite, in field units with the planet's middle at (0, 0) and room to `radius * 1.25`
   * round it; cached with the sprite, so a frame pays one `drawImage` a planet for it.
   */
  planet?(ctx: CanvasRenderingContext2D, planet: { radius: number; seed: number; style: string }, ps: number): void;
}

let overlay: LookOverlay | null = null;
let wrapped = new WeakMap<LookPainter, LookPainter>();

/** Lays `next` over every look, or takes it away with null. */
export function setLookOverlay(next: LookOverlay | null): void {
  overlay = next;
  wrapped = new WeakMap();
}

/** Runs a part of the overlay; one that throws is named once on the console and the overlay is taken away (`drop`), so the frame goes on. */
function guarded(ctx: CanvasRenderingContext2D, draw: () => void, drop: () => void): void {
  ctx.save();
  try {
    draw();
  } catch (error) {
    console.error('The look overlay was taken away: it threw.', error);
    drop();
  } finally {
    ctx.restore();
  }
}

const dropOverlay = (): void => setLookOverlay(null);

/**
 * `base` with `over` drawn over it. `cache` keeps the result per base painter, so a frame asks for the same painter every time; whoever
 * owns an overlay owns its cache (the game's own is `wrapped`, a field view's is its own).
 */
export function overlaidPainter(base: LookPainter, over: LookOverlay, cache: WeakMap<LookPainter, LookPainter> = wrapped, drop: () => void = dropOverlay): LookPainter {
  let painter = cache.get(base);
  if (painter) return painter;
  painter = Object.create(base) as LookPainter;
  Object.assign(painter, {
    sky(ctx: CanvasRenderingContext2D, frame: FrameInfo) {
      base.sky(ctx, frame);
      if (over.sky) guarded(ctx, () => over.sky!(ctx, frame), drop);
    },
    post(ctx: CanvasRenderingContext2D, frame: FrameInfo) {
      base.post(ctx, frame);
      if (over.post) guarded(ctx, () => over.post!(ctx, frame), drop);
    },
    trail(...args: Parameters<LookPainter['trail']>) {
      base.trail(...args);
      if (over.trail) guarded(args[0], () => over.trail!(...args), drop);
    },
    planet(p: Planet, ps: number): PlanetSprite {
      const sprite = base.planet(p, ps);
      if (!over.planet || typeof document === 'undefined') return sprite;
      const size = Math.ceil(p.radius * 1.25 * ps * 2 + 4);
      const layer = Object.assign(document.createElement('canvas'), { width: size, height: size });
      const c = layer.getContext('2d');
      if (!c) return sprite;
      c.setTransform(ps, 0, 0, ps, size / 2, size / 2);
      guarded(c, () => over.planet!(c, p, ps), drop);
      return {
        size: Math.max(sprite.size, size),
        draw(ctx, x, y, scale, time, planet, scars, turn) {
          sprite.draw(ctx, x, y, scale, time, planet, scars, turn);
          ctx.drawImage(layer, x - layer.width / scale / 2, y - layer.height / scale / 2, layer.width / scale, layer.height / scale);
        },
      };
    },
    liveTrail(...args: Parameters<LookPainter['liveTrail']>) {
      base.liveTrail(...args);
      if (over.liveTrail) guarded(args[0], () => over.liveTrail!(...args), drop);
    },
  });
  cache.set(base, painter);
  return painter;
}

/** The look's own painter, with no overlay: what a field view of an extension draws with (it has an overlay of its own, or none). A look this build does not have is the fallback. */
export const ownPainterFor = (look: Look): LookPainter => painters.get(look) ?? classic;

/** The painter of `look`: how every element of the field is drawn in it. A look this build does not have is drawn as the fallback is. */
export const painterFor = (look: Look): LookPainter => {
  const base = ownPainterFor(look);
  return overlay ? overlaidPainter(base, overlay) : base;
};

/** What an extension hands over to add a look (see `registerLook`). */
export interface LookRegistration {
  /** `<extension id>:<name>`; the host puts the extension's id in front. */
  id: string;
  title: LookTitle;
  /** The look this one is built on: every element it does not draw itself is drawn as in `extends`. Any look this build has, a built-in one or one registered before. Left out, `painter` must draw every element. */
  extends?: Look;
  /** The elements of its own (all of them, when `extends` is left out). `id` is set by the registry. */
  painter: Partial<Omit<LookPainter, 'id'>>;
}

/** The elements every painter draws: the engraved plan's, minus its name. */
const ELEMENTS = Object.keys(classic).filter((key) => key !== 'id') as (keyof Omit<LookPainter, 'id'>)[];

/**
 * Adds a look from outside the game's files. It is built on another look (`extends`), so it need not draw every element, or
 * stands alone and draws them all. Returns what is wrong with it, as sentences; empty when it was added. The painters of the
 * built-in looks are not touched, and a frame in one of them costs nothing for this: a look is found by its name, and the
 * renderer asks the one painter in use.
 */
export function registerLook(registration: LookRegistration): string[] {
  const { id, title, painter } = registration;
  const problems: string[] = [];
  if (!isExtraLookName(id)) problems.push(`"${id}" is not a look name: extension id, colon, then lower case letters, digits and hyphens`);
  else if (painters.has(id)) problems.push(`the look ${id} is taken`);
  if (!title?.de?.trim() || !title?.en?.trim()) problems.push('it needs a title in both languages');
  const parent = registration.extends;
  const known = parent !== undefined && painters.has(parent);
  if (parent !== undefined && !known) problems.push(`it extends ${parent}, which this build does not have`);
  const base = known ? painterFor(parent) : null;
  if (!painter || typeof painter !== 'object') problems.push('it needs a painter');
  else {
    if (parent === undefined) {
      const missing = ELEMENTS.filter((element) => !(element in painter));
      if (missing.length) problems.push(`it extends no look, so it draws every element itself; missing: ${missing.join(', ')}`);
    }
    for (const [key, value] of Object.entries(painter)) {
      if (!(ELEMENTS as string[]).includes(key)) problems.push(`${key} is not an element of a look`);
      else if (typeof (classic as unknown as Record<string, unknown>)[key] !== typeof value) problems.push(`${key} is not the kind of thing the engraved look has there`);
    }
  }
  if (problems.length) return problems;
  const built: LookPainter = { ...(base ?? classic), ...painter, id: id as Look, note: painter.note || (base?.note ?? title.en) };
  if (!addLookName(id, title)) return ['its name is taken or not well formed'];
  painters.set(id, built);
  return [];
}

/** The painter of the look the player has chosen. */
export const chosenPainter = (): LookPainter => painterFor(getLook());

/** Whether a look that steps its detail down (`stepsDownDetail`) may do so while frames run slow: the player's setting. */
export { allowShaderStepDown as allowDetailStepDown } from './forged-sky';

/** The engraved plan, for screens that stay as they are in every look (the tutorial, the menus). */
export { classic };
