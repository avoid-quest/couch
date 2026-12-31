import { defaultHomeRows, isHomePage, isHomeRowId, type HomeRow } from "../../shared/home";

// The Home this browser had while each device kept its own: its rows, and before those the ones of Discover.
const storageKey = "couch.home-rows";
const discoverKey = "couch.discover-rows";
const moved = "moved";

function saved(storage: Pick<Storage, "getItem">, key: string): HomeRow[] {
  let rows: unknown;
  try {
    rows = JSON.parse(storage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const known = rows.flatMap((row): HomeRow[] => {
    const shown = row?.shown !== false;
    if (isHomeRowId(row?.id)) return [{ id: row.id, shown }];
    return isHomePage(row?.id) && typeof row.name === "string"
      ? [{ id: row.id, shown, name: row.name }]
      : [];
  });
  return known.filter((row, index) => known.findIndex((other) => other.id === row.id) === index);
}
const complete = (rows: HomeRow[], others: HomeRow[]) => [
  ...rows,
  ...others.filter((other) => !rows.some((row) => row.id === other.id)),
];

/** What this browser showed on its own Home, for the house's to take over; undefined once it has. */
export function ownHome(storage: Pick<Storage, "getItem">) {
  if (storage.getItem(storageKey) === moved) return;
  const home = saved(storage, storageKey);
  const discover = saved(storage, discoverKey);
  // Discover's rows followed the first four, which weren't its own.
  const defaults = complete([...defaultHomeRows.slice(0, 4), ...discover], defaultHomeRows);
  return { rows: complete(home, defaults), arranged: home.length + discover.length > 0 };
}
export const ownHomeMoved = (storage: Pick<Storage, "setItem">) =>
  storage.setItem(storageKey, moved);
