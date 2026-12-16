/** Cards that stand side by side in a row of the mode cards. */
export const CARDS_PER_ROW = 3;

/** The row is drawn on a grid of this many columns, so that rows of one, two or three cards each fill it. */
export const GRID_COLUMNS = 6;

/**
 * How many grid columns each of `count` cards takes. Up to a row's worth the cards keep the width they have with three;
 * beyond that the rows are as even as they can be (4 are 2 and 2, 5 are 3 and 2, 7 are 3, 2 and 2) and each fills the whole
 * width, so no row ends in one lonely card or a gap.
 */
export function cardSpans(count: number, perRow = CARDS_PER_ROW): number[] {
  if (count <= 0) return [];
  const card = GRID_COLUMNS / perRow;
  if (count <= perRow) return Array.from({ length: count }, () => card);
  const rows = Math.ceil(count / perRow);
  const base = Math.floor(count / rows);
  const wider = count % rows;
  const spans: number[] = [];
  for (let row = 0; row < rows; row++) {
    const size = base + (row < wider ? 1 : 0);
    spans.push(...Array.from({ length: size }, () => GRID_COLUMNS / size));
  }
  return spans;
}

/**
 * How many grid columns each of `count` cards of a place of a section takes. Like the game's own rows, except that one or two cards take half
 * the row each instead of a third: a row that is short is not left a third or two thirds empty. Three and more are `cardSpans`.
 */
export function placeSpans(count: number): number[] {
  return count > 0 && count < CARDS_PER_ROW ? Array.from({ length: count }, () => GRID_COLUMNS / 2) : cardSpans(count);
}

/** Strips that stand side by side in a row under the cards of a place. */
export const STRIPS_PER_ROW = 2;

/**
 * How many grid columns each of `count` strips takes: the rows are as even as they can be with at most two to a row (one is a row, two are a
 * row, three are 2 and 1), and each row fills the whole width, so a lone strip takes all of it.
 */
export function stripSpans(count: number): number[] {
  if (count <= 0) return [];
  const rows = Math.ceil(count / STRIPS_PER_ROW);
  const base = Math.floor(count / rows);
  const wider = count % rows;
  const spans: number[] = [];
  for (let row = 0; row < rows; row++) {
    const size = base + (row < wider ? 1 : 0);
    spans.push(...Array.from({ length: size }, () => GRID_COLUMNS / size));
  }
  return spans;
}

/** More entries than this (not counting the utilities at the foot) make the rail compact, whether or not it has groups. */
export const COMPACT_RAIL_ENTRIES = 4;

/**
 * Whether the rail is set in the compact size: when it has groups, or more entries than `COMPACT_RAIL_ENTRIES`, so that it fits a laptop's
 * window with the wordmark above it. The utilities (statistics, help, settings) count for neither. A rail of the halves alone, or of a section
 * or two without groups, keeps the size the game has always had.
 */
export function compactRail(rail: readonly { group?: unknown; utility: boolean }[]): boolean {
  const entries = rail.filter((entry) => !entry.utility);
  return entries.some((entry) => !!entry.group) || entries.length > COMPACT_RAIL_ENTRIES;
}
