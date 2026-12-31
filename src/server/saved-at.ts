import type { Database } from "./sqlite";

/** When each row of a list of saved things was saved. Those from before Couch remembered it have no time. */
export function rememberSavedAt(db: Database, table: "provider_favorites" | "radio_favorites") {
  const columns = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!columns.some((column) => column.name === "savedAt"))
    db.exec(`ALTER TABLE ${table} ADD COLUMN savedAt INTEGER`);
}
export const savedTimes = (
  db: Database,
  table: "provider_favorites" | "radio_favorites" | "for_later",
): Record<string, number> =>
  Object.fromEntries(
    db
      .query<{ id: string; savedAt: number }, []>(
        `SELECT id, savedAt FROM ${table} WHERE savedAt IS NOT NULL`,
      )
      .all()
      .map((row) => [row.id, row.savedAt]),
  );
/** The time Undo gives back with what it saves again; anything else is saved now. */
export const savedTime = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= Date.now()
    ? value
    : Date.now();
