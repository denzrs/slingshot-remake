import type { Look } from '../data/look';
import { fallbackStyle, isExtraPlanetStyle, planetStyleProblems, registerPlanetStyle as registerPlanetStyleRules, unregisterPlanetStyle, type PlanetStyleDefinition } from '../sim/planet-styles';
import type { Planet, PlanetStyle } from '../sim/physics';
import type { LookPainter } from './looks/painter';
import type { PlanetSprite } from './planet-common';

/**
 * How a planet of an extension's style is drawn, in every look. The style names one of the game's own (`like`) whose picture it
 * starts from, so each look draws it with its own textures, light and motion, and may lay a picture of its own over it (`paint`).
 * What comes of that is one sprite per planet, kept like the game's own (`Renderer.sprites`): drawn once, stamped each frame, and a
 * frame without such a planet does nothing for any of this.
 */
export interface PlanetStyleArt {
  /** The game's own style it is drawn as. Lava, ice and eyeball worlds may show a face turned to a sun, as theirs do in a Solar System. */
  like: Exclude<PlanetStyle, 'star'>;
  /**
   * Painted once over the planet, in field units with the planet's middle at (0, 0). Clipped to the planet's disc unless `reach` is
   * more than 1. Light comes from the upper left in the game's own pictures; the look is named for the painter that wants to tell.
   */
  paint?(ctx: CanvasRenderingContext2D, planet: PlanetArtView): void;
  /** How far out `paint` may draw, as a multiple of the planet's radius (1 to 3): a ring or a halo. 1 by default. */
  reach?: number;
}

/** What a painter is told about the planet it draws. */
export interface PlanetArtView {
  radius: number;
  seed: number;
  tint: string;
  /** The look the sprite is drawn for. */
  look: Look;
  /** Device pixels per field unit the sprite is made at. */
  ps: number;
}

export interface PlanetStyleText {
  de: string;
  en: string;
}

/** What an extension hands over to add a style: the rules of it (`PlanetStyleDefinition`), its names and its picture. */
export interface PlanetStyleRegistration extends PlanetStyleDefinition {
  name: PlanetStyleText;
  hint: PlanetStyleText;
  art: PlanetStyleArt;
}

const arts = new Map<string, PlanetStyleRegistration>();

/**
 * Adds a style of world from outside the game's files. Returns what is wrong with it, as sentences; empty when it was added. Nothing
 * of the game's own is touched: the sprites of a planet of the game's own style take the same path as before.
 */
export function registerPlanetStyle(registration: PlanetStyleRegistration): string[] {
  const { art, name, hint, ...rules } = registration;
  const problems = planetStyleProblems(rules);
  if (!name?.de?.trim() || !name?.en?.trim()) problems.push('it needs a name in both languages');
  if (!hint?.de?.trim() || !hint?.en?.trim()) problems.push('it needs a hint in both languages');
  if (!art || typeof art !== 'object') problems.push('it needs art: the style it is drawn like, and a picture over it if it has one');
  else {
    if (!(art.like in LIKE)) problems.push(`art.like is none of the game's own styles: ${Object.keys(LIKE).join(', ')}`);
    if (art.paint !== undefined && typeof art.paint !== 'function') problems.push('art.paint is a function');
    if (art.reach !== undefined && !(art.reach >= 1 && art.reach <= 3)) problems.push('art.reach is a number from 1 to 3');
  }
  if (arts.has(registration.id)) problems.push('its name is taken');
  if (problems.length) return problems;
  if (!registerPlanetStyleRules(rules)) return ['its name is taken or not well formed'];
  arts.set(registration.id, registration);
  return [];
}

/** Takes a style away again (a test's, mostly). */
export function unregisterPlanetStyleArt(id: string): void {
  arts.delete(id);
  unregisterPlanetStyle(id);
}

/** The styles of extensions this build draws, with what the lexicon and the galleries say about each. */
export const registeredPlanetStyleArts = (): readonly PlanetStyleRegistration[] => [...arts.values()];

export const planetStyleArt = (id: string): PlanetStyleRegistration | undefined => arts.get(id);

/** The game's own styles an extension's may be drawn like: every one but the sun. */
const LIKE: Record<Exclude<PlanetStyle, 'star'>, true> = {
  rocky: true, gas: true, ice: true, lava: true, ocean: true, desert: true, acid: true, carbon: true, crystal: true, living: true,
  machine: true, iron: true, eyeball: true, hycean: true, fungal: true, volcanic: true,
};

/**
 * The sprite of a planet in a look. For the game's own styles this is `painter.planet`, as ever. For a style of an extension the
 * painter is handed the planet as the style it is drawn like (so it never meets a name it does not know), and the extension's
 * picture is laid over it. A style this build does not have (a replay, an old snapshot) is drawn as the plain world its name stands in for.
 */
export function planetSprite(painter: LookPainter, p: Planet, ps: number): PlanetSprite {
  if (!isExtraPlanetStyle(p.style)) return painter.planet(p, ps);
  const art = arts.get(p.style)?.art;
  const like = art?.like ?? fallbackStyle(p.style);
  const base = painter.planet({ ...p, style: like }, ps);
  const paint = art?.paint;
  if (!paint || typeof document === 'undefined') return wrapped(base, like);
  const reach = art.reach ?? 1;
  const size = Math.ceil(p.radius * reach * ps * 2 + 4);
  const layer = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const c = layer.getContext('2d');
  if (!c) return wrapped(base, like);
  c.setTransform(ps, 0, 0, ps, size / 2, size / 2);
  if (reach === 1) {
    c.beginPath();
    c.arc(0, 0, p.radius, 0, Math.PI * 2);
    c.clip();
  }
  try {
    paint(c, { radius: p.radius, seed: p.seed, tint: p.tint, look: painter.id, ps });
  } catch (error) {
    console.error(`The picture of the planet style ${p.style} failed:`, error);
    c.clearRect(-size, -size, size * 2, size * 2);
  }
  return {
    size: Math.max(base.size, size),
    draw(ctx, x, y, scale, time, planet, scars, turn) {
      base.draw(ctx, x, y, scale, time, planet && { ...planet, style: like }, scars, turn);
      ctx.drawImage(layer, x - layer.width / scale / 2, y - layer.height / scale / 2, layer.width / scale, layer.height / scale);
    },
  };
}

/** The sprite with the live planet handed on as the style the look knows. */
function wrapped(base: PlanetSprite, like: PlanetStyle): PlanetSprite {
  return { size: base.size, draw: (ctx, x, y, scale, time, planet, scars, turn) => base.draw(ctx, x, y, scale, time, planet && { ...planet, style: like }, scars, turn) };
}
