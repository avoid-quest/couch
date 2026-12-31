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

/**
 * What this browser showed on its own Home, for the house's to take over; undefined once it has. Of an arranged one only
 * the rows it kept: any that Couch got since stands in the house's Home at its own place, not at the end.
 */
export function ownHome(storage: Pick<Storage, "getItem">) {
  if (storage.getItem(storageKey) === moved) return;
  const home = saved(storage, storageKey);
  const discover = saved(storage, discoverKey);
  if (home.length) return { rows: home, arranged: true };
  // Discover's rows followed the house's own, which end with Up next.
  const end = defaultHomeRows.findIndex((row) => row.id === "upNext") + 1;
  const own = defaultHomeRows
    .slice(0, end)
    .filter(({ id }) => !discover.some((row) => row.id === id));
  return discover.length
    ? { rows: [...own, ...discover], arranged: true }
    : { rows: defaultHomeRows, arranged: false };
}
export const ownHomeMoved = (storage: Pick<Storage, "setItem">) =>
  storage.setItem(storageKey, moved);
