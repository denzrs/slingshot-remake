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
