export function isToldAt(
  row: string[],
  changed: string[] = [],
  stale: string[]
) {
  if (changed.length === 1) return row.length === 1 && row[0] === changed[0];
  if (stale.length > 1) return row.length > 1 && changed.length > 1;
  return row.length === 1 && row.every((name) => changed.includes(name));
}
