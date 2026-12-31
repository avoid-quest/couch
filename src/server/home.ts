import { Predicate } from "effect";
import { openDatabase } from "./sqlite";
import { ControllerError, failure, settingField } from "./devices";
import {
  bringHome,
  changeHome,
  homeRows,
  isHomePage,
  isHomeRowId,
  newHome,
  type Home,
  type HomeChange,
  type HomeRow,
} from "../shared/home";

// Each added show is a page Home reads when somebody scrolls to it; more than these nobody scrolls through.
const maxRows = 100;
// A hundred addresses with their names, or in the order they had and the one they get back.
const maxBytes = 128 * 1024;

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  !!value.trim() &&
  value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);
function row(value: unknown): HomeRow {
  if (!Predicate.isObject(value) || typeof value.shown !== "boolean" || !isText(value.id, 2048))
    throw new ControllerError("Choose a row of Home.");
  const { id, shown, name } = value;
  if (isHomeRowId(id)) return { id, shown };
  if (!isHomePage(id) || !isText(name, 300))
    throw new ControllerError("Couch can't put this on Home.");
  return { id, shown, name: name.trim() };
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > maxRows || !value.every((id) => isText(id, 2048)))
    throw new ControllerError("Choose a place on Home.");
  return value;
}
function change(value: unknown): HomeChange {
  if (!Predicate.isObject(value)) throw new ControllerError("Choose what to change on Home.");
  const { id, name, shown, was } = value;
  const left = () => (was === undefined ? {} : { was: ids(was) });
  if (value.order !== undefined) return { order: ids(value.order), ...left() };
  if (isText(value.remove, 2048))
    return { remove: value.remove, ...(value.undo === true ? { undo: true } : {}) };
  if (value.add !== undefined) return { add: row(value.add), after: ids(value.after) };
  if (!isText(id, 2048)) throw new ControllerError("Choose a row of Home.");
  if (value.after !== undefined) return { id, after: ids(value.after), ...left() };
  if (typeof shown === "boolean") return { id, shown };
  if (!isHomePage(id) || !isText(name, 300) || (was !== undefined && typeof was !== "string"))
    throw new ControllerError("Choose a name.");
  return { id, name: name.trim(), ...(was === undefined ? {} : { was }) };
}

/** The house's Home: which rows it shows and in what order, the same on every screen. */
export function createHome({
  databasePath,
  onChange,
}: {
  databasePath: string;
  onChange: () => void;
}) {
  const db = openDatabase(databasePath);
  // `since` tells the devices that had a Home of their own from those paired later.
  db.exec(
    "CREATE TABLE IF NOT EXISTS home (id INTEGER PRIMARY KEY CHECK (id = 1), home TEXT NOT NULL, since INTEGER NOT NULL)",
  );
  db.query("INSERT OR IGNORE INTO home VALUES (1, ?, ?)").run(JSON.stringify(newHome), Date.now());
  const stored = () => {
    const row = db
      .query<{ home: string; since: number }, []>("SELECT home, since FROM home WHERE id = 1")
      .get();
    if (!row) throw new Error("Couch's Home is missing from its database.");
    return row;
  };
  const read = (): Home => JSON.parse(stored().home);
  const write = (edit: (home: Home) => Home) => {
    const changed = db.transaction(() => {
      const before = stored().home;
      const home = edit(JSON.parse(before));
      if (home.rows.length > maxRows)
        throw new ControllerError(`Home holds ${maxRows} rows. Remove one first.`);
      const next = JSON.stringify(home);
      db.query("UPDATE home SET home = ? WHERE id = 1").run(next);
      return next !== before;
    })();
    if (changed) onChange();
  };
  const list = (value: unknown) => {
    if (!Array.isArray(value) || !value.length || value.length > 2 * maxRows)
      throw new ControllerError("Choose what to change on Home.");
    return value;
  };
  return {
    /** `pairedAt` is when the device that asks was paired; the app's own window never was. */
    async handle(
      request: Request,
      authorize = () => {},
      pairedAt: number | null = null,
    ): Promise<Response> {
      const path = new URL(request.url).pathname;
      try {
        authorize();
        if (path === "/api/home" && request.method === "GET")
          return Response.json({ rows: homeRows(read()) });
        if (request.method !== "POST")
          return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
        if (path === "/api/home") {
          const changes = list(await settingField(request, "changes", maxBytes)).map(change);
          authorize();
          write((home) => changes.reduce(changeHome, home));
        } else if (path === "/api/home/bring") {
          const brought = await settingField(request, "home", maxBytes);
          authorize();
          if (!Predicate.isObject(brought) || typeof brought.arranged !== "boolean")
            throw new ControllerError("Choose the Home to bring.");
          // What a newer or older page wrote is left out, not refused: the rest still comes.
          const rows = list(brought.rows).flatMap((value) => {
            try {
              return [row(value)];
            } catch {
              return [];
            }
          });
          const { arranged } = brought;
          const hadOne = arranged || pairedAt === null || pairedAt < stored().since;
          if (hadOne) write((home) => bringHome(home, { rows, arranged }));
        } else throw new ControllerError("Home endpoint not found.", 404);
        return Response.json({ rows: homeRows(read()) });
      } catch (error) {
        return failure(error, "Couldn't change Home.");
      }
    },
    close() {
      db.close();
    },
  };
}
