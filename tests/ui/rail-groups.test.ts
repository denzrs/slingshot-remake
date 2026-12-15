import { describe, expect, it } from 'vitest';
import { headedRows } from '../../src/ui/menu/rail-groups';

const row = (group?: string, hidden = false) => ({ group, hidden });

describe('the group headings of the rail', () => {
  it('stand over the first row of each run of one group, and nowhere else', () => {
    expect(headedRows([row('Versus'), row('Versus'), row('Solo'), row('Solo'), row('Solo')])).toEqual([true, false, true, false, false]);
  });

  it('give a row without a group no heading, and let it end a run', () => {
    expect(headedRows([row(), row('Versus'), row(), row('Versus')])).toEqual([false, true, false, true]);
  });

  it('skip a row that is out of sight, so the next of its run takes the heading, and let a run go on past it', () => {
    expect(headedRows([row('Versus', true), row('Versus'), row('Versus')])).toEqual([false, true, false]);
    expect(headedRows([row('Versus'), row('Versus', true), row('Versus')])).toEqual([true, false, false]);
    expect(headedRows([row('Versus'), row('Solo', true), row('Versus')])).toEqual([true, false, false]);
  });

  it('are none for a list without groups', () => {
    expect(headedRows([row(), row()])).toEqual([false, false]);
    expect(headedRows([])).toEqual([]);
  });
});
