import { keptKinds, moved, type KeptId, type KeptKind, type SavedMove } from "../shared/saved";
import { ControllerError } from "./devices";
import { openDatabase, type Database } from "./sqlite";

/**
 * Core's four lists of saved things, and the one order they stand in: the lowest `position` first, whichever list holds
 * it. `places` is the table that keeps it: an older Couch writes whole rows of `saved_playlists`, so that one can't get
 * a column more. `own` is how a list was ordered before it had positions.
 */
const lists = {
  later: {
    table: "for_later",
    places: "for_later",
    columns:
      "id TEXT PRIMARY KEY, source TEXT NOT NULL UNIQUE, entry TEXT NOT NULL, savedAt INTEGER NOT NULL",
    own: "savedAt DESC, id",
    time: "savedAt",
  },
  provider: {
    table: "provider_favorites",
    places: "provider_favorites",
    columns: "id TEXT PRIMARY KEY, item TEXT NOT NULL",
    own: "rowid DESC",
    time: "savedAt",
  },
  radio: {
    table: "radio_favorites",
    places: "radio_favorites",
    columns: "id TEXT PRIMARY KEY, station TEXT NOT NULL",
    // A row nobody can read has no name.
    own: "iif(json_valid(station), json_extract(station, '$.name'), NULL) COLLATE NOCASE",
    time: "savedAt",
  },
  list: {
    table: "saved_playlists",
    places: "saved_list_places",
    columns:
      "id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, updatedAt INTEGER NOT NULL, entries TEXT NOT NULL, source TEXT",
    own: "updatedAt DESC, name_key",
    time: "updatedAt",
  },
} as const satisfies Record<
  KeptKind,
  { table: string; places: string; columns: string; own: string; time: string }
>;
export type SavedTable = (typeof lists)[KeptKind]["table"];

const columnsOf = (db: Database, table: SavedTable) =>
  db
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .map(({ name }) => name);

/**
 * Merges the lists of an older Couch, newest first. Each keeps its own order: what somebody put above something newer
 * stays above it. What has no time, from before Couch remembered it, comes last.
 */
function mergeLists(db: Database) {
  const all = keptKinds.flatMap((kind) => {
    const { table, places, own, time } = lists[kind];
    const columns = columnsOf(db, table);
    const rows = db
      .query<{ id: string; at: number }, []>(
        `SELECT id, ${columns.includes(time) ? `coalesce(${time}, 0)` : "0"} AS at FROM ${table}
        ORDER BY ${columns.includes("position") ? "position, rowid" : own}`,
      )
      .all();
    let newest = 0;
    return rows
      .toReversed()
      .map(({ id, at }) => ({ places, id, at: (newest = Math.max(newest, at)) }))
      .toReversed();
  });
  for (const { table, places } of Object.values(lists))
    if (table === places && !columnsOf(db, table).includes("position"))
      db.exec(`ALTER TABLE ${table} ADD COLUMN position INTEGER NOT NULL DEFAULT 0`);
  db.exec(`
    CREATE TABLE saved_list_places (id TEXT PRIMARY KEY, position INTEGER NOT NULL);
    INSERT INTO saved_list_places SELECT id, 0 FROM saved_playlists;
  `);
  for (const [index, { places, id }] of all.toSorted((a, b) => b.at - a.at).entries())
    db.query(`UPDATE ${places} SET position = ? WHERE id = ?`).run(index + 1, id);
}

/** Couch's database with the lists of saved things in it. */
export function openSaved(databasePath: string, timeout = 2_000) {
  const db = openDatabase(databasePath, { timeout });
  db.transaction(() => {
    for (const { table, columns } of Object.values(lists))
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${columns})`);
    // Whether a film was seen to the end since it was saved: 0 is not yet, 1 is watched, and NULL is for what somebody
    // saved as it played or after it was seen. They liked it, so it stays where it is.
    if (!columnsOf(db, "for_later").includes("watched"))
      db.exec("ALTER TABLE for_later ADD COLUMN watched INTEGER DEFAULT 0");
    if (!columnsOf(db, "saved_playlists").includes("source"))
      db.exec("ALTER TABLE saved_playlists ADD COLUMN source TEXT");
    // The one order began with the lists' places in it.
    if (!db.query("SELECT 1 FROM sqlite_master WHERE name = 'saved_list_places'").get())
      mergeLists(db);
    // An older Couch that ran in between knows nothing of these: what it removed goes, what it saved stands on top.
    db.exec("DELETE FROM saved_list_places WHERE id NOT IN (SELECT id FROM saved_playlists)");
    const saved = db
      .query<{ id: string }, []>(
        "SELECT id FROM saved_playlists WHERE id NOT IN (SELECT id FROM saved_list_places) ORDER BY updatedAt",
      )
      .all();
    for (const { id } of saved) placeList(db, id);
  }).immediate();
  return db;
}

/** Everything saved, in its order. */
const savedOrder = (db: Database) =>
  keptKinds
    .flatMap((kind) =>
      db
        .query<{ id: string; position: number }, []>(
          // A list that was removed leaves its place, for Undo.
          `SELECT id, position FROM ${lists[kind].places} WHERE id IN (SELECT id FROM ${lists[kind].table}) ORDER BY position, id`,
        )
        .all()
        .map((row): KeptId & { position: number } => ({ kind, ...row })),
    )
    .toSorted((a, b) => a.position - b.position);

/** Where each thing of a list stands in the one order. */
export const placesIn = (db: Database, kind: KeptKind): Record<string, number> =>
  Object.fromEntries(
    db
      .query<{ id: string; position: number }, []>(`SELECT id, position FROM ${lists[kind].places}`)
      .all()
      .map(({ id, position }) => [id, position]),
  );

const topOf = `SELECT min(position) AS top FROM (${Object.values(lists)
  .map(({ places }) => `SELECT min(position) AS position FROM ${places}`)
  .join(" UNION ALL ")})`;
/**
 * The place of what is saved now: on top, whatever the clock says. It is the time, so that nothing gets the place of
 * what was on top and can still come back with Undo.
 */
export const topPlace = (db: Database) =>
  Math.min((db.query<{ top: number | null }, []>(topOf).get()?.top ?? 0) - 1, -Date.now());

/** A list's own place, on top. */
export const placeList = (db: Database, id: string) =>
  db.query("INSERT INTO saved_list_places VALUES (?, ?)").run(id, topPlace(db));

/** Moves one thing. Those it went past take each other's places, so whatever is out for Undo still has its own. */
export function moveSaved(db: Database, move: SavedMove) {
  return db
    .transaction(() => {
      const before = savedOrder(db);
      const after = moved(before, move, (one) => one);
      if (!after) throw new ControllerError("Somebody removed it meanwhile.", 404);
      let above = -Infinity;
      const changed = new Set<KeptKind>();
      for (const [index, { kind, id, position }] of after.entries()) {
        above = Math.max(before[index]?.position ?? above, above + 1);
        if (above === position) continue;
        db.query(`UPDATE ${lists[kind].places} SET position = ? WHERE id = ?`).run(above, id);
        changed.add(kind);
      }
      return [...changed];
    })
    .immediate();
}
