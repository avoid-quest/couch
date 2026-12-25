import { expect, test } from "bun:test";
import { toast } from "sonner";
import {
  addToHome,
  defaultHomeRows,
  removeFromHome,
  type HomeRow,
} from "../src/client/sections/home/home-rows";
import { readSectionRows } from "../src/client/sections/section-rows";
const saved = (value: unknown) => ({ getItem: () => JSON.stringify(value) });
const readHomeRows = (storage: ReturnType<typeof saved>) =>
  readSectionRows("couch.home-rows", defaultHomeRows, storage);

test("reload keeps saved visibility and order, with newly introduced sections appended", () => {
  const rows = [
    { id: "raiplay", shown: false },
    { id: "sources", shown: true },
    { id: "continue", shown: false },
  ];
  const restored = readHomeRows(saved(rows));
  expect(restored.slice(0, 3)).toEqual(rows);
  expect(restored.slice(3)).toEqual(
    defaultHomeRows.filter((row) => !rows.some((saved) => saved.id === row.id)),
  );
  expect(readHomeRows(saved(restored))).toEqual(restored);
});

test("all-hidden choices survive reload, including sources that are currently unavailable", () => {
  const rows = [...defaultHomeRows].reverse().map((row) => ({ ...row, shown: false }));
  expect(readHomeRows(saved(rows))).toEqual(rows);
});

test("invalid preferences recover defaults and duplicate or obsolete sections cannot render twice", () => {
  for (const value of [null, {}, "bad"])
    expect(readHomeRows(saved(value))).toEqual(defaultHomeRows);
  const rows = readHomeRows(
    saved([
      { id: "radio", shown: false },
      { id: "radio", shown: true },
      { id: "old", shown: true },
    ]),
  );
  expect(rows[0]).toEqual({ id: "radio", shown: false });
  expect(rows).toHaveLength(defaultHomeRows.length);
});

// Home as this device keeps it, and the toast's Undo; sonner defers a dismissal to a frame.
const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  },
  window: { dispatchEvent: () => true },
  requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
});
const undo = () => {
  const action = toast.getToasts().at(-1)?.action;
  if (action && typeof action === "object" && "onClick" in action) action.onClick({} as never);
};
const home = () => readSectionRows("couch.home-rows", defaultHomeRows);
const change = (rows: HomeRow[]) => store.set("couch.home-rows", JSON.stringify(rows));
const afterContinue = defaultHomeRows.slice(1).map((row) => row.id);
const arsider = "https://radioblackout.org/shows/arsider/";
const blob = "https://www.raiplay.it/programmi/blob";

test("an added show comes right after Continue and keeps its name, place and visibility on reload", () => {
  store.clear();
  addToHome(arsider, "ARSIDER");
  addToHome(blob, "Blob");
  expect(home().slice(0, 3)).toEqual([
    { id: "continue", shown: true },
    { id: blob, name: "Blob", shown: true },
    { id: arsider, name: "ARSIDER", shown: true },
  ]);
  const others = home().filter((row) => row.id !== blob);
  const moved = [...others, { id: blob, name: "Il Blob", shown: false } as const];
  change(moved);
  expect(home()).toEqual(moved);
});

test("Undo changes only its own section: what was hidden, moved or added since stays", () => {
  store.clear();
  addToHome(arsider, "ARSIDER");
  addToHome(blob, "Blob");
  removeFromHome(arsider, "ARSIDER");
  change(home().map((row) => (row.id === "radio" ? { ...row, shown: false } : row)));
  undo();
  expect(home().map((row) => row.id)).toEqual(["continue", blob, arsider, ...afterContinue]);
  expect(home().find((row) => row.id === "radio")?.shown).toBe(false);

  store.clear();
  addToHome(arsider, "ARSIDER");
  change([{ id: blob, name: "Blob", shown: true }, ...home()]);
  undo();
  expect(home().map((row) => row.id)).toEqual([blob, ...defaultHomeRows.map((r) => r.id)]);
});
