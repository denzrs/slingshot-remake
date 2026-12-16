import { describe, expect, it } from 'vitest';
import { cardSpans, compactRail, GRID_COLUMNS, placeSpans, stripSpans } from '../../src/ui/screens/launcher-layout';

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

describe('the cards of a place of a section', () => {
  it('take half the row each when there are one or two, so that a short row is not left empty', () => {
    expect(placeSpans(1)).toEqual([3]);
    expect(placeSpans(2)).toEqual([3, 3]);
    expect(placeSpans(0)).toEqual([]);
  });

  it('are the game’s own beyond that', () => {
    for (const count of [3, 4, 5, 7]) expect(placeSpans(count)).toEqual(cardSpans(count));
  });
});

describe('the size of the rail', () => {
  const entry = (group?: string, utility = false) => ({ group, utility });

  it('is compact when an entry has a group, whatever the count', () => {
    expect(compactRail([entry('Versus'), entry()])).toBe(true);
  });

  it('is compact with more than four entries, the utilities not counted', () => {
    const plain = [entry(), entry(), entry(), entry()];
    expect(compactRail(plain)).toBe(false);
    expect(compactRail([...plain, entry(undefined, true), entry(undefined, true), entry(undefined, true)])).toBe(false);
    expect(compactRail([...plain, entry()])).toBe(true);
  });

  it('is the size it has always had for the halves and the utilities', () => {
    expect(compactRail([entry(), entry(), entry(undefined, true)])).toBe(false);
    expect(compactRail([])).toBe(false);
  });
});

describe('the strips under the cards of a place', () => {
  it('fill the width: one takes all of it, two take half each', () => {
    expect(stripSpans(1)).toEqual([GRID_COLUMNS]);
    expect(stripSpans(2)).toEqual([GRID_COLUMNS / 2, GRID_COLUMNS / 2]);
    expect(stripSpans(0)).toEqual([]);
  });

  it('share the rows evenly beyond that, each row filling the width', () => {
    expect(rowsOf(stripSpans(3)).map((row) => row.length)).toEqual([2, 1]);
    expect(rowsOf(stripSpans(5)).map((row) => row.length)).toEqual([2, 2, 1]);
    for (let count = 1; count <= 12; count++) for (const row of rowsOf(stripSpans(count))) expect(row.reduce((sum, span) => sum + span, 0)).toBe(GRID_COLUMNS);
  });

  it('leave the cards of the place as they were', () => {
    expect(placeSpans(3)).toEqual([2, 2, 2]);
  });
});
