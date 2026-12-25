import { useEffect, useMemo, useState } from "react";

/** A section a person added has a `name` of its own; the others are the page's. */
export type SectionRow<Id extends string = string> = { id: Id; shown: boolean; name?: string };
const sessionRows = new Map<string, SectionRow[]>();

export function readSectionRows<Id extends string>(
  storageKey: string,
  defaults: SectionRow<Id>[],
  storage?: Pick<Storage, "getItem">,
): SectionRow<Id>[] {
  if (!storage && sessionRows.has(storageKey))
    return sessionRows.get(storageKey) as SectionRow<Id>[];
  try {
    const saved = JSON.parse(
      (storage ?? localStorage).getItem(storageKey) ?? "[]",
    ) as SectionRow<Id>[];
    const known = saved
      .filter(
        (row, index) =>
          (row?.name || defaults.some((item) => item.id === row?.id)) &&
          saved.findIndex((other) => other.id === row.id) === index,
      )
      .map((row) => ({ ...row, shown: row.shown !== false }));
    // Rows added after the choice was saved join at their default place at the end.
    return [...known, ...defaults.filter((row) => !known.some((other) => other.id === row.id))];
  } catch {
    return defaults;
  }
}

export function saveSectionRows(storageKey: string, rows: SectionRow[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(rows));
    sessionRows.delete(storageKey);
  } catch {
    sessionRows.set(storageKey, rows);
  }
  window.dispatchEvent(new Event(storageKey));
}

export function useSectionRows<Id extends string>(storageKey: string, defaults: SectionRow<Id>[]) {
  const [rows, setRows] = useState(() => readSectionRows(storageKey, defaults));
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        sessionRows.delete(storageKey);
        setRows(readSectionRows(storageKey, defaults));
      }
    };
    const refresh = () => setRows(readSectionRows(storageKey, defaults));
    window.addEventListener("storage", update);
    window.addEventListener(storageKey, refresh);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener(storageKey, refresh);
    };
  }, [storageKey, defaults]);
  return useMemo(() => {
    const save = (next: SectionRow<Id>[]) => saveSectionRows(storageKey, next);
    return {
      rows,
      toggle: (id: Id, shown: boolean) =>
        save(rows.map((row) => (row.id === id ? { ...row, shown } : row))),
      rename: (id: Id, name: string) =>
        save(rows.map((row) => (row.id === id ? { ...row, name } : row))),
      move: (id: Id, by: -1 | 1) => {
        const from = rows.findIndex((row) => row.id === id),
          to = from + by;
        if (from < 0 || to < 0 || to >= rows.length) return;
        const next = [...rows];
        [next[from], next[to]] = [next[to]!, next[from]!];
        save(next);
      },
      // The sections a person added stay, after the page's first as when they were added.
      reset: () => save(defaults.toSpliced(1, 0, ...rows.filter((row) => row.name))),
    };
  }, [rows, storageKey, defaults]);
}
