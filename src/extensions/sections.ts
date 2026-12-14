import type { Extension, ExtensionSection } from './types';

/** What is wrong with the `section` of an extension, as a sentence each; empty when it is fine or there is none. */
export function sectionProblems(extension: Extension): string[] {
  const section: unknown = extension.section;
  if (section === undefined) return [];
  if (typeof section !== 'object' || section === null) return ['section is not an object'];
  const { title, order, hidden, items } = section as Partial<ExtensionSection>;
  const problems: string[] = [];
  if (!title?.de?.trim() || !title?.en?.trim()) problems.push('section.title needs both languages');
  if (typeof items !== 'function') problems.push('section.items must be a function that returns the cards');
  if (order !== undefined && !(typeof order === 'number' && Number.isFinite(order))) problems.push('section.order must be a finite number');
  if (hidden !== undefined && typeof hidden !== 'function') problems.push('section.hidden must be a function');
  return problems;
}
