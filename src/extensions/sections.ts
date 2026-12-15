import type { Extension, ExtensionSection } from './types';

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

/** What is wrong with the `section` of an extension, as a sentence each; empty when it is fine or there is none. */
export function sectionProblems(extension: Extension): string[] {
  const section: unknown = extension.section;
  if (section === undefined) return [];
  if (typeof section !== 'object' || section === null) return ['section is not an object'];
  const { title, order, hidden, items, places } = section as Partial<ExtensionSection>;
  const problems: string[] = [];
  if (!bothLanguages(title)) problems.push('section.title needs both languages');
  if (items !== undefined && places !== undefined) problems.push('section has both items and places: give one of them');
  else if (items === undefined && places === undefined) problems.push('section needs items (a function that returns the cards) or places (a list)');
  else if (places !== undefined) problems.push(...placeProblems(places));
  else if (typeof items !== 'function') problems.push('section.items must be a function that returns the cards');
  if (order !== undefined && !(typeof order === 'number' && Number.isFinite(order))) problems.push('section.order must be a finite number');
  if (hidden !== undefined && typeof hidden !== 'function') problems.push('section.hidden must be a function');
  return problems;
}
