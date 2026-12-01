import type { AnyPlanetStyle, ExtraPlanetStyle, Planet, PlanetStyle } from './physics';
import { hashSeed } from './rng';

/**
 * Kinds of world and of sun that an extension adds (`registerPlanetStyle`, `registerSunGeneration`). This is the part a world needs
 * to be made: where a kind turns up, its colours and the plain numbers that set how it plays. How it looks is `render/planet-style-art.ts`
 * and `render/sun-kinds.ts`.
 *
 * Nothing here runs for a match that does not ask for an extension's kind: the world of a seed is what it always was. A world that does
 * hold one carries it as data only (a planet's `style` is a string, a sun's kind is in its seed), so snapshots, replays and
 * `structuredClone` need nothing from this file.
 */

/** The kinds of world an extension may ask a match to draw into its worlds, by name. Left out, none: the game's own. */
export interface WorldStyles {
  planets?: readonly string[];
  suns?: readonly string[];
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*:[a-z0-9]+(-[a-z0-9]+)*$/;

export const isExtraPlanetStyle = (style: string): style is ExtraPlanetStyle => NAME.test(style);

export interface PlanetStyleDefinition {
  /** `<extension id>:<name>`. */
  id: ExtraPlanetStyle;
  /** The colours a planet of it may be tinted. */
  tints: readonly string[];
  /**
   * The share of the planets that fit (see the conditions below) which become this style, from 0 to 1. 0, which is the default,
   * is never: the style is only laid by hand (`layoutSector`). It acts only in a match that asks for the style (`WorldStyles`).
   */
  weight: number;
  /** Only a planet that would have been one of these styles may become it; any style when left out. */
  from?: readonly PlanetStyle[];
  /** Only planets in this size range, in field units. */
  radius?: { min?: number; max?: number };
  /** True: only in a Solar System. False: only on an open field. Left out: in both. */
  solar?: boolean;
  /**
   * What the planet weighs per volume. The game draws a density from 0.75 to 1.3 for every planet; this maps it onto
   * the range given instead (the same planet is still the lightest or heaviest of its draws), so the world's layout does not move.
   */
  density?: { min: number; max: number };
  /** How many times as many hits the planet takes under Unstable as its size alone gives (1: as any planet). */
  durability?: number;
}

const definitions = new Map<ExtraPlanetStyle, PlanetStyleDefinition>();

const COLOUR = /^#[0-9a-f]{6}$/i;

/** What is wrong with a definition, as a sentence each; empty when it can be registered. */
export function planetStyleProblems(definition: PlanetStyleDefinition): string[] {
  const problems: string[] = [];
  if (!NAME.test(definition.id ?? '')) problems.push('its name is not well formed (extension:name, lower case, digits and hyphens)');
  if (!Array.isArray(definition.tints) || !definition.tints.length || !definition.tints.every((tint) => COLOUR.test(tint))) problems.push('its tints are a list of colours as #rrggbb, at least one');
  if (!Number.isFinite(definition.weight) || definition.weight < 0 || definition.weight > 1) problems.push('its weight is a number from 0 to 1');
  const { density, durability, radius } = definition;
  if (density && !(density.min > 0 && density.max >= density.min && density.max <= 20)) problems.push('its density is a range above 0: min, max');
  if (durability !== undefined && !(durability > 0 && durability <= 20)) problems.push('its durability is a number above 0');
  if (radius && !((radius.min ?? 0) >= 0 && (radius.max ?? Infinity) >= (radius.min ?? 0))) problems.push('its radius range is min, max in field units');
  return problems;
}

/** Adds a style. False when it is not well formed or its name is taken. */
export function registerPlanetStyle(definition: PlanetStyleDefinition): boolean {
  if (planetStyleProblems(definition).length || definitions.has(definition.id)) return false;
  definitions.set(definition.id, { ...definition, tints: [...definition.tints], from: definition.from && [...definition.from] });
  return true;
}

/** Takes a style away again (a test's, mostly). */
export function unregisterPlanetStyle(id: string): boolean {
  return definitions.delete(id as ExtraPlanetStyle);
}

export const planetStyleDefinition = (id: string): PlanetStyleDefinition | undefined => definitions.get(id as ExtraPlanetStyle);

/** The styles of extensions this build has, in the order they were added. */
export const registeredPlanetStyles = (): ExtraPlanetStyle[] => [...definitions.keys()];

/** The game's own styles that stand in for an unknown one: plain worlds, drawn the same in every look. */
const PLAIN: readonly PlanetStyle[] = ['rocky', 'ice', 'desert', 'gas', 'iron', 'ocean'];

/**
 * A style of the game's own for one that this build does not have (a replay or a snapshot made with an extension that is not
 * here): the same one for the same name everywhere, so every look and every screen draw the same planet, and never an error.
 */
export function fallbackStyle(style: string): PlanetStyle {
  return PLAIN[hashSeed('planet-style', style) % PLAIN.length];
}

/** A style the game draws and tints itself: its own, or the fallback for a name it does not know. */
export function builtinStyle(style: AnyPlanetStyle): PlanetStyle {
  return isExtraPlanetStyle(style) ? fallbackStyle(style) : style;
}

/** A unit-interval roll for one planet and one style, from the planet's seed, so it does not touch the world's own random stream. */
function roll(seed: number, id: string): number {
  return hashSeed('planet-style-roll', id, seed) / 4294967296;
}

/**
 * The style of an extension a planet becomes, if the match asked for any and one fits and wins its roll. The roll comes from the
 * planet's own seed, so the planets after it, and every one that stays as it was, are the same either way.
 */
export function extraStyleFor(asked: readonly string[] | undefined, seed: number, base: PlanetStyle, radius: number, solar: boolean): PlanetStyleDefinition | null {
  if (!asked?.length) return null;
  for (const id of asked) {
    const definition = definitions.get(id as ExtraPlanetStyle);
    if (!definition || definition.weight <= 0) continue;
    if (definition.solar !== undefined && definition.solar !== solar) continue;
    if (definition.from && !definition.from.includes(base)) continue;
    if (definition.radius && (radius < (definition.radius.min ?? 0) || radius > (definition.radius.max ?? Infinity))) continue;
    if (roll(seed, id) < definition.weight) return definition;
  }
  return null;
}

/** The colours a style may be tinted: its own for a style of an extension this build has, those of its stand-in for one it does not. */
export function tintsOf(style: AnyPlanetStyle, builtin: Record<PlanetStyle, readonly string[]>): readonly string[] {
  if (!isExtraPlanetStyle(style)) return builtin[style];
  return definitions.get(style)?.tints ?? builtin[fallbackStyle(style)];
}

const DEFAULT_DENSITY = { min: 0.75, max: 1.3 };

/**
 * Sets what a style of an extension decides about a planet the world just made: its mass from the density range (`weight` is what the
 * planet's mass was divided by to get its density, 1 on an open field, `SOLAR.PLANET_HEAVY` in the Solar System) and its toughness.
 * `weigh` false leaves the mass alone (a planet whose density somebody gave).
 * Does nothing for the game's own styles. Returns the planet.
 */
export function shaped<P extends Planet>(planet: P, heavy = 1, weigh = true): P {
  const definition = isExtraPlanetStyle(planet.style) ? definitions.get(planet.style) : undefined;
  if (!definition) return planet;
  if (definition.density && weigh) {
    const drawn = planet.mass / (planet.radius ** 3 * heavy);
    const along = (drawn - DEFAULT_DENSITY.min) / (DEFAULT_DENSITY.max - DEFAULT_DENSITY.min);
    planet.mass = (definition.density.min + along * (definition.density.max - definition.density.min)) * planet.radius ** 3 * heavy;
  }
  if (definition.durability !== undefined && definition.durability !== 1) planet.tough = definition.durability;
  return planet;
}

/** What a planet placed by hand with a style of an extension weighs when no density is given: the middle of the style's range, or 1. */
export function placedDensity(style: AnyPlanetStyle | undefined): number {
  const range = style && isExtraPlanetStyle(style) ? definitions.get(style)?.density : undefined;
  return range ? (range.min + range.max) / 2 : 1;
}

// --- Suns -----------------------------------------------------------------------------------------------------------------

/**
 * A sun's kind is read from its seed everywhere it is drawn (`render/sun-kinds.ts`), often from nothing but the seed. The game's own
 * suns have seeds below 2^31. A sun of an extension's kind has one from 2^31 up: the top bits name the kind (`sunSlot`, 11 bits from its
 * name), the low 20 keep what the seed was, so the sun is still its own one. A kind that is not in this build reads as one of the game's.
 */
export const EXTRA_SUN_SEED = 2 ** 31;
const SLOT_SHIFT = 20;
const LOW_BITS = 2 ** SLOT_SHIFT - 1;

/** The 11 bits that name an extension's sun kind in a seed. */
export const sunSlot = (id: string): number => hashSeed('sun-kind', id) & 0x7ff;

/** Which slot a seed names, or null for the game's own seeds. */
export const slotOfSeed = (seed: number): number | null => (seed >= EXTRA_SUN_SEED ? Math.floor((seed - EXTRA_SUN_SEED) / 2 ** SLOT_SHIFT) : null);

/** `seed`, made the seed of a sun of kind `id`. */
export const extraSunSeed = (id: string, seed: number): number => EXTRA_SUN_SEED + sunSlot(id) * 2 ** SLOT_SHIFT + (Math.floor(seed) & LOW_BITS);

/** What the world generator needs of a sun kind of an extension. The picture is `registerSunKind` in `render/sun-kinds.ts`. */
export interface SunGeneration {
  id: string;
  /** The share of suns of a Solar System that are of this kind, from 0 to 1; 0 is never by itself. */
  weight: number;
}

const suns = new Map<string, SunGeneration>();
const slots = new Map<number, string>();

/** What is wrong with a sun kind's generation, as sentences; empty when it can be registered. */
export function sunGenerationProblems(sun: SunGeneration): string[] {
  const problems: string[] = [];
  if (!NAME.test(sun.id ?? '')) problems.push('its name is not well formed (extension:name, lower case, digits and hyphens)');
  else if (suns.has(sun.id)) problems.push('its name is taken');
  else if (slots.has(sunSlot(sun.id))) problems.push(`its name reads the same in a seed as ${slots.get(sunSlot(sun.id))}: rename one of them`);
  if (!Number.isFinite(sun.weight) || sun.weight < 0 || sun.weight > 1) problems.push('its weight is a number from 0 to 1');
  return problems;
}

export function registerSunGeneration(sun: SunGeneration): boolean {
  if (sunGenerationProblems(sun).length) return false;
  suns.set(sun.id, { ...sun });
  slots.set(sunSlot(sun.id), sun.id);
  return true;
}

export function unregisterSunGeneration(id: string): boolean {
  const known = suns.get(id);
  if (!known) return false;
  suns.delete(id);
  slots.delete(sunSlot(id));
  return true;
}

/** The kinds of sun of extensions this build has, in the order they were added. */
export const registeredSunKindIds = (): string[] => [...suns.keys()];

/** The kind of sun a seed names, if this build has it. */
export const sunKindOfSeed = (seed: number): string | undefined => {
  const slot = slotOfSeed(seed);
  return slot === null ? undefined : slots.get(slot);
};

/** The seed a sun gets: its own, or one that names an extension's kind, when the match asked for it and the roll (from the seed) says so. */
export function sunSeedFor(asked: readonly string[] | undefined, seed: number): number {
  if (!asked?.length) return seed;
  for (const id of asked) {
    const sun = suns.get(id);
    if (sun && sun.weight > 0 && roll(seed, id) < sun.weight) return extraSunSeed(id, seed);
  }
  return seed;
}
