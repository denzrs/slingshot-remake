import { addLookName, getLook, isExtraLookName, type BuiltInLook, type Look, type LookTitle } from '../../data/look';
import { classic } from './classic';
import { forged } from './forged';
import { holo } from './holo';
import type { LookPainter } from './painter';

export type { LookPainter } from './painter';

/** Every look this build draws, found by name: the built-in ones, then the painters extensions registered (a `Map`, so no name can reach into `Object`). */
const painters = new Map<string, LookPainter>(Object.entries({ classic, forged, holo } satisfies Record<BuiltInLook, LookPainter>));

/** The painter of `look`: how every element of the field is drawn in it. A look this build does not have is drawn as the fallback is. */
export const painterFor = (look: Look): LookPainter => painters.get(look) ?? classic;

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
