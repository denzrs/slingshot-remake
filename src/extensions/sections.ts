import type { Extension, ExtensionSection, LocalText } from './types';

const bothLanguages = (title: unknown): boolean => {
  const text = title as { de?: unknown; en?: unknown } | null | undefined;
  return typeof text?.de === 'string' && !!text.de.trim() && typeof text.en === 'string' && !!text.en.trim();
};

/** What is wrong with the places of a section, as a sentence each. */
function placeProblems(places: unknown): string[] {
  if (!Array.isArray(places)) return ['section.places must be a list'];
  if (!places.length) return ['section.places needs at least one place'];
  const problems: string[] = [];
  const seen = new Set<string>();
  places.forEach((place: unknown, index) => {
    const { id, title, items } = (typeof place === 'object' && place !== null ? place : {}) as Partial<NonNullable<ExtensionSection['places']>[number]>;
    const name = `section.places[${index}]`;
    if (typeof id !== 'string' || !id.trim()) problems.push(`${name}.id must be a text that is not empty`);
    else if (seen.has(id)) problems.push(`${name}.id "${id}" is used by another place`);
    else seen.add(id);
    if (!bothLanguages(title)) problems.push(`${name}.title needs both languages`);
    if (typeof items !== 'function') problems.push(`${name}.items must be a function that returns the cards`);
  });
  return problems;
}

/**
 * The optional texts of a section or a page, as far as they are well formed: a `group` or `description` without both languages is left
 * out, a `badge` that is not a function is left out, each with a sentence in `problems`. The rest of the section stays.
 */
export function railTexts(owner: 'section' | 'page', value: unknown): { group?: LocalText; description?: LocalText; badge?: () => unknown; icon?: () => unknown; problems: string[] } {
  const { group, description, badge, icon } = (typeof value === 'object' && value !== null ? value : {}) as { group?: unknown; description?: unknown; badge?: unknown; icon?: unknown };
  const problems: string[] = [];
  const out: { group?: LocalText; description?: LocalText; badge?: () => unknown; icon?: () => unknown } = {};
  if (group !== undefined) {
    if (bothLanguages(group)) out.group = group as LocalText;
    else problems.push(`${owner}.group needs both languages and was left out`);
  }
  if (owner === 'section' && description !== undefined) {
    if (bothLanguages(description)) out.description = description as LocalText;
    else problems.push('section.description needs both languages and was left out');
  }
  if (owner === 'section' && badge !== undefined) {
    if (typeof badge === 'function') out.badge = badge as () => unknown;
    else problems.push('section.badge must be a function and was left out');
  }
  if (icon !== undefined) {
    if (typeof icon === 'function') out.icon = icon as () => unknown;
    else problems.push(`${owner}.icon must be a function and was left out`);
  }
  return { ...out, problems };
}

/**
 * What is wrong with the `strips` of a section and of its places, as a sentence each. Only the strips are left out for it, the section stays:
 * a `strips` that is no function, and the one of a section that has `places` (each place gives its own).
 */
export function stripProblems(section: unknown): string[] {
  const { strips, places, panel } = (typeof section === 'object' && section !== null ? section : {}) as { strips?: unknown; places?: unknown; panel?: unknown };
  const problems: string[] = [];
  if (strips !== undefined && panel !== undefined) problems.push('section.strips is not read when the section has a panel, so it was left out');
  else if (strips !== undefined && places !== undefined) problems.push('section.strips is not read when the section has places: give strips on each place, so it was left out');
  else if (strips !== undefined && typeof strips !== 'function') problems.push('section.strips must be a function that returns the strips and was left out');
  if (Array.isArray(places)) {
    places.forEach((place: unknown, index) => {
      const own = (place as { strips?: unknown } | null)?.strips;
      if (own !== undefined && typeof own !== 'function') problems.push(`section.places[${index}].strips must be a function that returns the strips and was left out`);
    });
  }
  return problems;
}

/**
 * What a section's `panel` returned, as far as it can be drawn: an `el` that is an element and `items` that is a list (left out it is empty). Else
 * the sentence that says what is wrong, for the console.
 */
export function panelProblem(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return 'section.panel did not return an object';
  const { el, items, update, dispose } = value as { el?: unknown; items?: unknown; update?: unknown; dispose?: unknown };
  if (elementOf(el) === null) return 'section.panel did not return an element as `el`';
  if (items !== undefined && !Array.isArray(items)) return 'section.panel returned `items` that is not a list';
  if (update !== undefined && typeof update !== 'function') return 'section.panel returned an `update` that is not a function';
  if (dispose !== undefined && typeof dispose !== 'function') return 'section.panel returned a `dispose` that is not a function';
  return null;
}

/** An element that can go into the page (an SVG for an icon), else null. */
export const elementOf = (value: unknown): Node | null => (typeof value === 'object' && value !== null && (value as { nodeType?: unknown }).nodeType === 1 ? (value as Node) : null);

/** The text of a badge when it is one (both languages, something to show), else null. */
export const badgeText = (value: unknown): LocalText | null => (bothLanguages(value) ? (value as LocalText) : null);

/** What is wrong with the `section` of an extension, as a sentence each; empty when it is fine or there is none. */
export function sectionProblems(extension: Extension): string[] {
  const section: unknown = extension.section;
  if (section === undefined) return [];
  if (typeof section !== 'object' || section === null) return ['section is not an object'];
  const { title, order, hidden, items, places, panel } = section as Partial<ExtensionSection>;
  const problems: string[] = [];
  if (!bothLanguages(title)) problems.push('section.title needs both languages');
  const given = [items, places, panel].filter((value) => value !== undefined).length;
  if (given > 1) problems.push('section has more than one of items, places and panel: give one of them');
  else if (given === 0) problems.push('section needs items (a function that returns the cards), places (a list) or panel (a function that returns a part of its own)');
  else if (places !== undefined) problems.push(...placeProblems(places));
  else if (panel !== undefined) {
    if (typeof panel !== 'function') problems.push('section.panel must be a function that returns { el, items }');
  } else if (typeof items !== 'function') problems.push('section.items must be a function that returns the cards');
  if (order !== undefined && !(typeof order === 'number' && Number.isFinite(order))) problems.push('section.order must be a finite number');
  if (hidden !== undefined && typeof hidden !== 'function') problems.push('section.hidden must be a function');
  return problems;
}
