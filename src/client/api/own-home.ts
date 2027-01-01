import {
  defaultHomeRows,
  isHomePage,
  isHomeRowId,
  type HomeRow,
} from "../../shared/home";
import { fieldsOf } from "../fields-of";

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
    const { id, name, shown: isShown } = fieldsOf(row);
    const shown = isShown !== false;
    if (isHomeRowId(id)) return [{ id, shown }];
    return isHomePage(id) && typeof name === "string"
      ? [{ id, shown, name }]
      : [];
  });
  return known.filter(
    (row, index) => known.findIndex((other) => other.id === row.id) === index
  );
}

export function ownHome(storage: Pick<Storage, "getItem">) {
  if (storage.getItem(storageKey) === moved) return;
  const home = saved(storage, storageKey);
  const discover = saved(storage, discoverKey);
  if (home.length) return { rows: home, arranged: true };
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
