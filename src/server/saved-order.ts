import {
  keptKinds,
  moved,
  type KeptId,
  type KeptKind,
  type SavedMove,
} from "../shared/saved";
import { ControllerError } from "./devices";
import { openDatabase, type Database } from "./sqlite";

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

function mergeLists(db: Database) {
  const all = keptKinds.flatMap((kind) => {
    const { table, places, own, time } = lists[kind];
    const columns = columnsOf(db, table);
    const rows = db
      .query<{ id: string; at: number }, []>(
        `SELECT id, ${columns.includes(time) ? `coalesce(${time}, 0)` : "0"} AS at FROM ${table}
        ORDER BY ${columns.includes("position") ? "position, rowid" : own}`
      )
      .all();
    let newest = 0;
    return rows
      .toReversed()
      .map(({ id, at }) => ({
        places,
        id,
        at: (newest = Math.max(newest, at)),
      }))
      .toReversed();
  });
  for (const { table, places } of Object.values(lists))
    if (table === places && !columnsOf(db, table).includes("position"))
      db.exec(
        `ALTER TABLE ${table} ADD COLUMN position INTEGER NOT NULL DEFAULT 0`
      );
  db.exec(`
    CREATE TABLE saved_list_places (id TEXT PRIMARY KEY, position INTEGER NOT NULL);
    INSERT INTO saved_list_places SELECT id, 0 FROM saved_playlists;
  `);
  for (const [index, { places, id }] of all
    .toSorted((a, b) => b.at - a.at)
    .entries())
    db.query(`UPDATE ${places} SET position = ? WHERE id = ?`).run(
      index + 1,
      id
    );
}

export function openSaved(databasePath: string, timeout = 2_000) {
  const db = openDatabase(databasePath, { timeout });
  db.transaction(() => {
    for (const { table, columns } of Object.values(lists))
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${columns})`);
    if (!columnsOf(db, "for_later").includes("watched"))
      db.exec("ALTER TABLE for_later ADD COLUMN watched INTEGER DEFAULT 0");
    if (!columnsOf(db, "saved_playlists").includes("source"))
      db.exec("ALTER TABLE saved_playlists ADD COLUMN source TEXT");
    if (
      !db
        .query("SELECT 1 FROM sqlite_master WHERE name = 'saved_list_places'")
        .get()
    )
      mergeLists(db);
    db.exec(
      "DELETE FROM saved_list_places WHERE id NOT IN (SELECT id FROM saved_playlists)"
    );
    const saved = db
      .query<{ id: string }, []>(
        "SELECT id FROM saved_playlists WHERE id NOT IN (SELECT id FROM saved_list_places) ORDER BY updatedAt"
      )
      .all();
    for (const { id } of saved) placeList(db, id);
  }).immediate();
  return db;
}

const savedOrder = (db: Database) =>
  keptKinds
    .flatMap((kind) =>
      db
        .query<{ id: string; position: number }, []>(
          `SELECT id, position FROM ${lists[kind].places} WHERE id IN (SELECT id FROM ${lists[kind].table}) ORDER BY position, id`
        )
        .all()
        .map((row): KeptId & { position: number } => ({ kind, ...row }))
    )
    .toSorted((a, b) => a.position - b.position);

export const placesIn = (
  db: Database,
  kind: KeptKind
): Record<string, number> =>
  Object.fromEntries(
    db
      .query<{ id: string; position: number }, []>(
        `SELECT id, position FROM ${lists[kind].places}`
      )
      .all()
      .map(({ id, position }) => [id, position])
  );

const topOf = `SELECT min(position) AS top FROM (${Object.values(lists)
  .map(({ places }) => `SELECT min(position) AS position FROM ${places}`)
  .join(" UNION ALL ")})`;
export const topPlace = (db: Database) =>
  Math.min(
    (db.query<{ top: number | null }, []>(topOf).get()?.top ?? 0) - 1,
    -Date.now()
  );

export const placeList = (db: Database, id: string) =>
  db.query("INSERT INTO saved_list_places VALUES (?, ?)").run(id, topPlace(db));

export function moveSaved(db: Database, move: SavedMove) {
  return db
    .transaction(() => {
      const before = savedOrder(db);
      const after = moved(before, move, (one) => one);
      if (!after)
        throw new ControllerError("Somebody removed it meanwhile.", 404);
      let above = -Infinity;
      const changed = new Set<KeptKind>();
      for (const [index, { kind, id, position }] of after.entries()) {
        above = Math.max(before[index]?.position ?? above, above + 1);
        if (above === position) continue;
        db.query(
          `UPDATE ${lists[kind].places} SET position = ? WHERE id = ?`
        ).run(above, id);
        changed.add(kind);
      }
      return [...changed];
    })
    .immediate();
}
