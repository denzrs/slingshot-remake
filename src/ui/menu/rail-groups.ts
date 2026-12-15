/** A row of a list that may stand under a heading: its group text, and whether it is out of sight now. */
export interface GroupedRow {
  group?: string;
  hidden: boolean;
}

/**
 * Which rows carry the heading of their group: the first row of each run of rows with the same group text that stand next to each other.
 * A row that is out of sight neither carries a heading nor breaks a run, and a row without a group ends one. The answer is read again
 * whenever a row appears or goes, so a run whose first row is hidden is headed by the next.
 */
export function headedRows(rows: readonly GroupedRow[]): boolean[] {
  let previous: string | undefined;
  return rows.map((row) => {
    if (row.hidden) return false;
    const heads = !!row.group && row.group !== previous;
    previous = row.group;
    return heads;
  });
}
