/**
 * Whether a change of `changed` devices that failed is told at this row. One device has its own row; several are
 * "Older duplicates", whose row goes once a single one is left: then that one tells it.
 */
export function isToldAt(row: string[], changed: string[] = [], stale: string[]) {
  if (changed.length === 1) return row.length === 1 && row[0] === changed[0];
  if (stale.length > 1) return row.length > 1 && changed.length > 1;
  return row.length === 1 && changed.includes(row[0]!);
}
