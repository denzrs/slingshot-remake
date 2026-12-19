import type { MenuItem } from '../menu/menu';

/** What a part of the header of the title screen gives once it is built (`Extension.header`): an element, rows for the navigation, and what to do on refresh and on the way out. */
export interface HeaderBody {
  el: HTMLElement;
  /** Where the part stands on a phone: on a line under the wordmark's (`'line'`), or in the wordmark's line before the icons (`'icons'`). */
  phone: 'line' | 'icons';
  items: MenuItem[];
  update?(): void;
  dispose?(): void;
}

/** A part an extension adds to the header of the title screen, beside the wordmark. */
export interface HeaderPart {
  /** The extension's id: it names the part in the markup (`data-entry`). */
  id: string;
  /** Smaller first; parts with the same number stand in the order of the extensions. */
  order: number;
  /** Builds the part for one build of the title screen; null when it could not be built (named once on the console). */
  build(): HeaderBody | null;
}

/** Where a part stands when its extension gives no `order`. */
export const HEADER_ORDER = 50;

/** The parts in the order they stand in the header: by `order`, those with the same number in the order they were given. */
export const orderedParts = (parts: readonly HeaderPart[]): HeaderPart[] => parts.map((part, index) => ({ part, index })).sort((a, b) => a.part.order - b.part.order || a.index - b.index).map(({ part }) => part);
