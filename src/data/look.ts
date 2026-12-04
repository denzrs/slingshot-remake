import { pick, t, type Key, type LocalizedText } from '../platform/i18n';

/**
 * Which graphics the field is drawn with. `classic` is the original engraved plate; `forged` draws light instead of ink and
 * puts renders of the ships, planets and more under it; `holo` projects the field in thin lines and hexagons. It is a device preference: it changes pixels only, never the game, and only the field: the menus,
 * the HUD and the tutorial stay as they are. It is never sent to the relay or to the other players, and no rule depends on it:
 * two players at one table may each see a different look.
 *
 * How a look draws lives in `render/looks/`; this list is the one place that names the built-in ones for the data layer. A built-in look also
 * needs a name in the settings, `settings.look<Name>`, in both languages (`lookLabelKey`, checked by the type).
 *
 * An extension adds looks of its own, named `<extension id>:<name>` (`registerLook` in `render/looks/`, which tells this file the
 * name and the title). The build that has them lists them after the built-in ones (`allLooks`); a build that does not has them not,
 * and a saved choice of one is played as the built-in `FALLBACK_LOOK` until the extension is back (`resolveLook`).
 */
export const LOOKS = ['classic', 'forged', 'holo'] as const;
export type BuiltInLook = (typeof LOOKS)[number];
/** A look an extension adds: the extension's id, a colon and a name of its own. */
export type ExtraLook = `${string}:${string}`;
export type Look = BuiltInLook | ExtraLook;

/** The first-run picker starts with the rendered field. Existing device settings keep their look. */
export const RECOMMENDED_LOOK: BuiltInLook = 'forged';

/** The look played when the chosen one is not in this build. */
export const FALLBACK_LOOK: BuiltInLook = 'classic';

/** The shape of an extension look's name: `extension-id:name`, both lower case, digits and hyphens. */
const EXTRA_LOOK = /^[a-z][a-z0-9-]*:[a-z0-9]+(-[a-z0-9]+)*$/;

/** A look's name in both languages, as an extension gives it. */
export type LookTitle = LocalizedText;

const titles = new Map<ExtraLook, LookTitle>();

let wanted: Look = FALLBACK_LOOK;
let current: Look = FALLBACK_LOOK;

export const isBuiltInLook = (value: unknown): value is BuiltInLook => (LOOKS as readonly unknown[]).includes(value);

/** Whether `value` is shaped like the name of an extension's look (it need not be in this build). */
export const isExtraLookName = (value: unknown): value is ExtraLook => typeof value === 'string' && EXTRA_LOOK.test(value);

/** Whether this build has the look: a built-in one, or one an extension registered. */
export const isLook = (value: unknown): value is Look => isBuiltInLook(value) || (isExtraLookName(value) && titles.has(value));

/** The look to draw `look` with in this build: itself when this build has it, `FALLBACK_LOOK` when it does not. */
export const resolveLook = (look: unknown): Look => (isLook(look) ? look : FALLBACK_LOOK);

/** The built-in look that stands in for `look`: itself when it is one, `FALLBACK_LOOK` otherwise (for the first-run picker, which offers only the built-in looks). */
export const builtInLookOf = (look: unknown): BuiltInLook => (isBuiltInLook(look) ? look : FALLBACK_LOOK);

/** The look the field is drawn in now. A saved choice that this build does not have is not drawn: see `resolveLook`. */
export const getLook = (): Look => current;

/** Sets the look. The choice is kept, so one that arrives before its extension does is taken up when it registers. */
export function setLook(look: Look): void {
  wanted = look;
  current = resolveLook(look);
}

/**
 * Tells the data layer that an extension's look exists and what it is called. False when its name is not well formed or is
 * taken. A choice that was waiting for it takes effect. `render/looks/registerLook` is the one caller.
 */
export function addLookName(look: string, title: LookTitle): boolean {
  if (!isExtraLookName(look) || titles.has(look)) return false;
  titles.set(look, title);
  current = resolveLook(wanted);
  return true;
}

/** Every look this build has: the built-in ones, then those extensions added in the order they were added. */
export const allLooks = (): Look[] => [...LOOKS, ...titles.keys()];

/** The look a stored value names, if it names one: `luminous` (taken out) and `refined` (its old name) carry over to `forged`, which is built on it. A well-formed extension look is kept even when this build does not have it, so the choice survives a visit without the extension. */
export const lookFrom = (value: unknown): Look | undefined =>
  value === 'refined' || value === 'luminous' ? 'forged' : isBuiltInLook(value) || isExtraLookName(value) ? value : undefined;

/** The text of a built-in look's name in the settings: `settings.lookClassic` for `classic`. Every built-in look must have one, which the type checks. */
export const lookLabelKey = (look: BuiltInLook): Key => `settings.look${look[0].toUpperCase()}${look.slice(1)}` as `settings.look${Capitalize<BuiltInLook>}`;

/** The name of a look in the player's language: the settings' text for a built-in one, the extension's own title for another. */
export function lookName(look: Look): string {
  if (isBuiltInLook(look)) return t(lookLabelKey(look));
  const title = titles.get(look);
  return title ? pick(title) : look;
}
