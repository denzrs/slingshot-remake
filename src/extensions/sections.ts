import type { Extension, ExtensionHeader, ExtensionSection, LocalText } from './types';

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
    const { id, title, items, blocks } = (typeof place === 'object' && place !== null ? place : {}) as Partial<NonNullable<ExtensionSection['places']>[number]>;
    const name = `section.places[${index}]`;
    if (typeof id !== 'string' || !id.trim()) problems.push(`${name}.id must be a text that is not empty`);
    else if (seen.has(id)) problems.push(`${name}.id "${id}" is used by another place`);
    else seen.add(id);
    if (!bothLanguages(title)) problems.push(`${name}.title needs both languages`);
    if (items !== undefined && blocks !== undefined) problems.push(`${name} has both items and blocks: give one of them`);
    else if (blocks !== undefined) problems.push(...blockProblems(blocks, `${name}.blocks`));
    else if (typeof items !== 'function') problems.push(`${name}.items must be a function that returns the cards`);
  });
  return problems;
}

/** What is wrong with the `blocks` of a section or a place, as a sentence each; the section is left out for any of them, as for its places. */
export function blockProblems(blocks: unknown, name: string): string[] {
  if (!Array.isArray(blocks)) return [`${name} must be a list`];
  if (!blocks.length) return [`${name} needs at least one block`];
  const problems: string[] = [];
  blocks.forEach((block: unknown, index) => {
    const { title, layout, items } = (typeof block === 'object' && block !== null ? block : {}) as { title?: unknown; layout?: unknown; items?: unknown };
    const at = `${name}[${index}]`;
    if (title !== undefined && !bothLanguages(title)) problems.push(`${at}.title needs both languages`);
    if (layout !== undefined && layout !== 'cards' && layout !== 'strips') problems.push(`${at}.layout must be 'cards' or 'strips'`);
    if (typeof items !== 'function') problems.push(`${at}.items must be a function that returns the cards`);
  });
  return problems;
}

/**
 * The optional texts of a section or a page, as far as they are well formed: a `group` or `description` without both languages is left
 * out, a `badge` that is not a function is left out, each with a sentence in `problems`. The rest of the section stays.
 */
export function railTexts(owner: 'section' | 'page', value: unknown): { group?: LocalText; description?: LocalText; badge?: () => unknown; icon?: () => unknown; small?: true; problems: string[] } {
  const { group, description, badge, icon, size } = (typeof value === 'object' && value !== null ? value : {}) as { group?: unknown; description?: unknown; badge?: unknown; icon?: unknown; size?: unknown };
  const problems: string[] = [];
  const out: { group?: LocalText; description?: LocalText; badge?: () => unknown; icon?: () => unknown; small?: true } = {};
  if (size !== undefined) {
    if (size === 'small') out.small = true;
    else problems.push(`${owner}.size must be 'small' and was left out`);
  }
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
  const { strips, places, panel, blocks } = (typeof section === 'object' && section !== null ? section : {}) as { strips?: unknown; places?: unknown; panel?: unknown; blocks?: unknown };
  const problems: string[] = [];
  if (strips !== undefined && panel !== undefined) problems.push('section.strips is not read when the section has a panel, so it was left out');
  else if (strips !== undefined && blocks !== undefined) problems.push('section.strips is not read when the section has blocks: give a block with layout \'strips\', so it was left out');
  else if (strips !== undefined && places !== undefined) problems.push('section.strips is not read when the section has places: give strips on each place, so it was left out');
  else if (strips !== undefined && typeof strips !== 'function') problems.push('section.strips must be a function that returns the strips and was left out');
  if (Array.isArray(places)) {
    places.forEach((place: unknown, index) => {
      const { strips: own, blocks: placeBlocks } = (place ?? {}) as { strips?: unknown; blocks?: unknown };
      if (own !== undefined && placeBlocks !== undefined) problems.push(`section.places[${index}].strips is not read when the place has blocks: give a block with layout 'strips', so it was left out`);
      else if (own !== undefined && typeof own !== 'function') problems.push(`section.places[${index}].strips must be a function that returns the strips and was left out`);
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
  const { title, order, hidden, items, places, panel, blocks } = section as Partial<ExtensionSection>;
  const problems: string[] = [];
  if (!bothLanguages(title)) problems.push('section.title needs both languages');
  const given = [items, places, panel, blocks].filter((value) => value !== undefined).length;
  if (given > 1) {
    const names = ['items', 'places', ...(panel !== undefined ? ['panel'] : []), ...(blocks !== undefined ? ['blocks'] : [])];
    problems.push(panel === undefined && blocks === undefined ? 'section has both items and places: give one of them' : `section has more than one of ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}: give one of them`);
  }
  else if (given === 0) problems.push('section needs items (a function that returns the cards), places (a list), blocks (a list) or panel (a function that returns a part of its own)');
  else if (places !== undefined) problems.push(...placeProblems(places));
  else if (blocks !== undefined) problems.push(...blockProblems(blocks, 'section.blocks'));
  else if (panel !== undefined) {
    if (typeof panel !== 'function') problems.push('section.panel must be a function that returns { el, items }');
  } else if (typeof items !== 'function') problems.push('section.items must be a function that returns the cards');
  if (order !== undefined && !(typeof order === 'number' && Number.isFinite(order))) problems.push('section.order must be a finite number');
  if (hidden !== undefined && typeof hidden !== 'function') problems.push('section.hidden must be a function');
  return problems;
}

/** What is wrong with the `header` of an extension, as a sentence each; the part is left out for any of them. Empty when it is fine or there is none. */
export function headerProblems(extension: Extension): string[] {
  const header: unknown = extension.header;
  if (header === undefined) return [];
  if (typeof header !== 'object' || header === null) return ['header is not an object'];
  const { part, order } = header as Partial<ExtensionHeader>;
  const problems: string[] = [];
  if (typeof part !== 'function') problems.push('header.part must be a function that returns { el, items?, update?, dispose? }');
  if (order !== undefined && !(typeof order === 'number' && Number.isFinite(order))) problems.push('header.order must be a finite number');
  return problems;
}
