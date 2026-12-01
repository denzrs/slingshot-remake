import { describe, expect, it } from 'vitest';
import { cardSpans, GRID_COLUMNS } from '../../src/ui/screens/launcher-layout';

/** The cards of each row, as the grid lays them out from the left. */
function rowsOf(spans: number[]): number[][] {
  const rows: number[][] = [[]];
  let used = 0;
  for (const span of spans) {
    if (used + span > GRID_COLUMNS) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push(span);
    used += span;
  }
  return rows;
}

describe('the mode cards of the title screen', () => {
  it('keep the width of a third while they fit in one row', () => {
    expect(cardSpans(3)).toEqual([2, 2, 2]);
    expect(cardSpans(2)).toEqual([2, 2]);
    expect(cardSpans(1)).toEqual([2]);
    expect(cardSpans(0)).toEqual([]);
  });

  it('share the rows evenly beyond that, as 2 and 2, 3 and 2, 3 and 3', () => {
    expect(rowsOf(cardSpans(4)).map((row) => row.length)).toEqual([2, 2]);
    expect(rowsOf(cardSpans(5)).map((row) => row.length)).toEqual([3, 2]);
    expect(rowsOf(cardSpans(6)).map((row) => row.length)).toEqual([3, 3]);
    expect(rowsOf(cardSpans(7)).map((row) => row.length)).toEqual([3, 2, 2]);
  });

  it('fill every row to the edge and never leave a card alone in a row, for any number of cards', () => {
    for (let count = 4; count <= 30; count++) {
      const rows = rowsOf(cardSpans(count));
      for (const row of rows) {
        expect(row.reduce((sum, span) => sum + span, 0)).toBe(GRID_COLUMNS);
        expect(row.length).toBeGreaterThan(1);
      }
      expect(cardSpans(count)).toHaveLength(count);
    }
  });
});
