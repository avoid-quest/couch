import { Predicate } from "effect";
import { constVoid } from "effect/Function";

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
import { oneOf } from "../shared/one-of";
import { ControllerError, failure, settingField } from "./devices";
import { savedJson } from "./saved-state";
import { openDatabase } from "./sqlite";

const maxRows = 100;
const maxBytes = 128 * 1024;

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  !!value.trim() &&
  value.length <= max &&
  !/[\u0000-\u001f\u007f]/u.test(value);
const isId = (value: unknown): value is string => isText(value, 2048);
function row(value: unknown): HomeRow {
  if (
    !Predicate.isObject(value) ||
    typeof value.shown !== "boolean" ||
    !isId(value.id)
  )
    throw new ControllerError("Choose a row of Home.");
  const { id, shown, name } = value;
  if (isHomeRowId(id)) return { id, shown };
  if (!isHomePage(id) || !isText(name, 300))
    throw new ControllerError("Couch can't put this on Home.");
  return { id, shown, name: name.trim() };
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > maxRows || !value.every(isId))
    throw new ControllerError("Choose a place on Home.");
  return value;
}
function change(value: unknown): HomeChange {
  if (!Predicate.isObject(value))
    throw new ControllerError("Choose what to change on Home.");
  const { id, name, shown, was } = value;
  const left = () => (was === undefined ? {} : { was: ids(was) });
  if (value.order !== undefined) return { order: ids(value.order), ...left() };
  if (isId(value.remove))
    return {
      remove: value.remove,
      ...(value.undo === true ? { undo: true } : {}),
    };
  if (value.add !== undefined)
    return { add: row(value.add), after: ids(value.after) };
  if (!isId(id)) throw new ControllerError("Choose a row of Home.");
  if (value.after !== undefined)
    return { id, after: ids(value.after), ...left() };
  if (typeof shown === "boolean") return { id, shown };
  if (
    !isHomePage(id) ||
    !isText(name, 300) ||
    (was !== undefined && typeof was !== "string")
  )
    throw new ControllerError("Choose a name.");
  return { id, name: name.trim(), ...(was === undefined ? {} : { was }) };
}

const isSavedRow = (value: unknown): value is HomeRow =>
  Predicate.isObject(value) &&
  typeof value.id === "string" &&
  typeof value.shown === "boolean" &&
  (value.name === undefined || typeof value.name === "string");
const isKnownRow = ({ id }: HomeRow) => isHomeRowId(id) || isHomePage(id);
const isArranger = oneOf(["nobody", "default", "device", "house"]);
function savedHome(text: string): Home {
  const value = savedJson(text);
  if (
    !Predicate.isObject(value) ||
    !Array.isArray(value.rows) ||
    !Array.isArray(value.removed) ||
    !isArranger(value.from)
  )
    throw new Error("Couch's Home can't be read.");
  return {
    rows: value.rows.filter(isSavedRow),
    removed: value.removed.filter((id) => typeof id === "string"),
    from: value.from,
  };
}

const askedList = (value: unknown): unknown[] => {
  if (!Array.isArray(value) || !value.length || value.length > 2 * maxRows)
    throw new ControllerError("Choose what to change on Home.");
  return value;
};

export function createHome({
  databasePath,
  onChange,
}: {
  databasePath: string;
  onChange: () => void;
}) {
  const db = openDatabase(databasePath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS home (id INTEGER PRIMARY KEY CHECK (id = 1), home TEXT NOT NULL, since INTEGER NOT NULL)"
  );
  db.query("INSERT OR IGNORE INTO home VALUES (1, ?, ?)").run(
    JSON.stringify(newHome),
    Date.now()
  );
  const stored = () => {
    const saved = db
      .query<{ home: string; since: number }, []>(
        "SELECT home, since FROM home WHERE id = 1"
      )
      .get();
    if (!saved) throw new Error("Couch's Home is missing from its database.");
    return saved;
  };
  const readRows = () => homeRows(savedHome(stored().home)).filter(isKnownRow);
  const write = (edit: (home: Home) => Home) => {
    const changed = db.transaction(() => {
      const before = stored().home;
      const home = edit(savedHome(before));
      if (home.rows.length > maxRows)
        throw new ControllerError(
          `Home holds ${maxRows} rows. Remove one first.`
        );
      const next = JSON.stringify(home);
      db.query("UPDATE home SET home = ? WHERE id = 1").run(next);
      return next !== before;
    })();
    if (changed) onChange();
  };
  return {
    async handle(
      request: Request,
      authorize = constVoid,
      pairedAt: number | null = null
    ): Promise<Response> {
      const path = new URL(request.url).pathname;
      try {
        authorize();
        if (path === "/api/home" && request.method === "GET")
          return Response.json({ rows: readRows() });
        if (request.method !== "POST")
          return new Response(null, {
            status: 405,
            headers: { Allow: "GET, POST" },
          });
        if (path === "/api/home") {
          const changes = askedList(
            await settingField(request, "changes", maxBytes)
          ).map(change);
          authorize();
          write((home) => {
            let changed = home;
            for (const one of changes) changed = changeHome(changed, one);
            return changed;
          });
        } else if (path === "/api/home/bring") {
          const brought = await settingField(request, "home", maxBytes);
          authorize();
          if (
            !Predicate.isObject(brought) ||
            typeof brought.arranged !== "boolean"
          )
            throw new ControllerError("Choose the Home to bring.");
          const rows = askedList(brought.rows).flatMap((value) => {
            try {
              return [row(value)];
            } catch {
              return [];
            }
          });
          const { arranged } = brought;
          const hadOne =
            arranged || pairedAt === null || pairedAt < stored().since;
          if (hadOne) write((home) => bringHome(home, { rows, arranged }));
        } else throw new ControllerError("Home endpoint not found.", 404);
        return Response.json({ rows: readRows() });
      } catch (error) {
        return failure(error, "Couldn't change Home.");
      }
    },
    close() {
      db.close();
    },
  };
}
