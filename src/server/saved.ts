import { setImmediate } from "node:timers/promises";
import { Predicate } from "effect";
import { keptKinds, savedKinds, type KeptId, type KeptKind, type SavedKind } from "../shared/saved";
import { savedUndoMs, TOO_LATE } from "../shared/undo";
import { ControllerError, failure, settingField, settingFields } from "./devices";
import { moveSaved, openSaved, type SavedTable } from "./saved-order";
import type { Database } from "./sqlite";

// Every list as long as Core keeps it, 500 at most, by addresses' hashes.
const maxBytes = 256 * 1024;

type Asked = { id: string; revision?: number };
export type Taken = { count: number; putBack: () => void };
/** Takes things out of one of Core's lists, and gives back what puts them in again; nothing when it took none. */
export type Take = (asked: Asked[]) => Taken | undefined;

type Row = Record<string, string | number | null>;

/**
 * Takes rows out of a table in one go. They go back as they were, or as `fit` makes them, each at its place in Saved's
 * order, unless somebody saved it again since.
 */
export function takeRows(
  db: Database,
  table: SavedTable,
  asked: Asked[],
  fit = (row: Row): Row => row,
): Taken | undefined {
  const taken = db.transaction(() =>
    asked.flatMap(({ id, revision }) => {
      const row = db.query<Row, [string]>(`SELECT * FROM ${table} WHERE id = ?`).get(id);
      // A list that somebody changed meanwhile isn't the one that was to go.
      if (!row || (revision !== undefined && row.revision !== revision)) return [];
      db.query(`DELETE FROM ${table} WHERE id = ?`).run(id);
      return [row];
    }),
  )();
  if (!taken.length) return;
  const putBack = db.transaction(() => {
    for (const row of taken) {
      const columns = Object.keys(row);
      // What is there again was saved again.
      db.query(
        `INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ).run(...Object.values(fit(row)));
    }
  });
  return { count: taken.length, putBack };
}

/**
 * Moves a thing in Saved, and removes any number of them at once, whichever of Core's lists holds them, all to come back
 * with one Undo. The page that asks names the removal: when an answer got lost it asks again, for the removal or its
 * Undo, and hears what the first time did.
 */
export function createSaved({
  databasePath,
  takes,
  onMove,
}: {
  databasePath: string;
  takes: Record<SavedKind, Take>;
  onMove: (changed: KeptKind[]) => void;
}) {
  const db = openSaved(databasePath);
  const removals = new Map<
    string,
    { removed: Promise<number>; back: Taken[]; timer: ReturnType<typeof setTimeout> }
  >();
  const kept = (value: unknown): KeptId => {
    const kind = Predicate.isObject(value) && keptKinds.find((kind) => kind === value.kind);
    if (!kind || typeof value.id !== "string")
      throw new ControllerError("Choose something to move.");
    return { kind, id: value.id };
  };
  const read = (value: unknown): Asked & { kind: SavedKind } => {
    const kind = Predicate.isObject(value) && savedKinds.find((kind) => kind === value.kind);
    if (!kind || typeof value.id !== "string" || !value.id || value.id.length > 200)
      throw new ControllerError("Choose something to remove.");
    // A list is deleted as it was seen.
    if (kind === "list" && !Number.isSafeInteger(value.revision))
      throw new ControllerError("Choose the list to delete.");
    return {
      kind,
      id: value.id,
      ...(kind === "list" ? { revision: Number(value.revision) } : {}),
    };
  };
  /** Takes all of it out or none, and says how much went. `back` gets what puts it in again. */
  const takeAll = async (asked: ReturnType<typeof read>[], back: Taken[]) => {
    try {
      for (const kind of savedKinds) {
        const own = asked.filter((item) => item.kind === kind);
        const taken = own.length ? takes[kind](own) : undefined;
        if (taken) back.push(taken);
        // Hundreds of each at once: Live's sound passes in between.
        await setImmediate();
      }
    } catch (error) {
      for (const { putBack } of back) putBack();
      throw error;
    }
    if (!back.length) throw new ControllerError("Somebody removed it meanwhile.", 404);
    return back.reduce((sum, { count }) => sum + count, 0);
  };
  return {
    async handle(request: Request, authorize = () => {}): Promise<Response> {
      const path = new URL(request.url).pathname;
      try {
        authorize();
        if (request.method !== "POST")
          return new Response(null, { status: 405, headers: { Allow: "POST" } });
        if (path === "/api/saved/move") {
          const { item, past, by } = await settingFields(request, ["item", "past", "by"]);
          authorize();
          if (by !== -1 && by !== 1) throw new ControllerError("Choose up or down.");
          const changed = moveSaved(db, { item: kept(item), past: kept(past), by });
          if (changed.length) onMove(changed);
          return Response.json({ ok: true });
        }
        if (path === "/api/saved/remove") {
          const { items, token } = await settingFields(request, ["items", "token"], maxBytes);
          authorize();
          if (typeof token !== "string" || !/^[\w-]{16,80}$/.test(token))
            throw new ControllerError("Name the removal.");
          const before = removals.get(token);
          if (before) {
            before.timer.refresh();
            return Response.json({ removed: await before.removed });
          }
          if (!Array.isArray(items) || !items.length)
            throw new ControllerError("Choose something to remove.");
          const asked = items.map(read);
          const back: Taken[] = [];
          const timer = setTimeout(() => removals.delete(token), savedUndoMs);
          timer.unref();
          // Known before it is done: the same one that comes meanwhile hears the same.
          const removed = takeAll(asked, back);
          removals.set(token, { removed, back, timer });
          return Response.json({
            removed: await removed.catch((error) => {
              clearTimeout(timer);
              removals.delete(token);
              throw error;
            }),
          });
        }
        if (path !== "/api/saved/restore")
          throw new ControllerError("Saved endpoint not found.", 404);
        const token = await settingField(request, "token");
        authorize();
        const removal = typeof token === "string" ? removals.get(token) : undefined;
        if (!removal) throw new ControllerError(TOO_LATE, 410);
        await removal.removed;
        for (let taken = removal.back[0]; taken; taken = removal.back[0]) {
          taken.putBack();
          removal.back.shift();
          await setImmediate();
        }
        return Response.json({ ok: true });
      } catch (error) {
        return failure(error, "Couldn't change Saved.");
      }
    },
    close() {
      db.close();
    },
  };
}
