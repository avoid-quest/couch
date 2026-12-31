import { Predicate } from "effect";
import { savedKinds, type SavedKind } from "../shared/saved";
import { savedUndoMs, TOO_LATE } from "../shared/undo";
import { ControllerError, failure, settingField, settingFields } from "./devices";
import type { Database } from "./sqlite";

// Every list as long as Core keeps it, 500 at most, by addresses' hashes.
const maxBytes = 256 * 1024;

type Asked = { id: string; revision?: number };
export type Taken = { count: number; putBack: () => void };
/** Takes things out of one of Core's lists, and gives back what puts them in again; nothing when it took none. */
export type Take = (asked: Asked[]) => Taken | undefined;

type Table = "for_later" | "provider_favorites" | "radio_favorites" | "saved_playlists";
type Row = Record<string, string | number | null>;

/**
 * Takes rows out of a table in one go. They go back as they were, or as `fit` makes them, each at its place, unless
 * somebody saved it again since.
 */
export function takeRows(
  db: Database,
  table: Table,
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
    for (const row of taken.toSorted((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))) {
      if (row.position !== undefined) {
        const isHeld = db.query(`SELECT 1 FROM ${table} WHERE position = ?`).get(row.position);
        if (isHeld)
          db.query(`UPDATE ${table} SET position = position + 1 WHERE position >= ?`).run(
            row.position,
          );
      }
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
 * Removes any number of things from Saved at once, whichever of Core's lists holds them, and puts them all back with one
 * Undo. The page that asks names the removal: when an answer got lost it asks again, for the removal or its Undo, and
 * hears what the first time did.
 */
export function createSaved(takes: Record<SavedKind, Take>) {
  const removals = new Map<
    string,
    { removed: number; back: Taken[]; timer: ReturnType<typeof setTimeout> }
  >();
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
  return {
    async handle(request: Request, authorize = () => {}): Promise<Response> {
      const path = new URL(request.url).pathname;
      try {
        authorize();
        if (request.method !== "POST")
          return new Response(null, { status: 405, headers: { Allow: "POST" } });
        if (path === "/api/saved/remove") {
          const { items, token } = await settingFields(request, ["items", "token"], maxBytes);
          authorize();
          if (typeof token !== "string" || !/^[\w-]{16,80}$/.test(token))
            throw new ControllerError("Name the removal.");
          const before = removals.get(token);
          if (before) {
            before.timer.refresh();
            return Response.json({ removed: before.removed });
          }
          if (!Array.isArray(items) || !items.length)
            throw new ControllerError("Choose something to remove.");
          const asked = items.map(read);
          const back: Taken[] = [];
          try {
            for (const kind of savedKinds) {
              const own = asked.filter((item) => item.kind === kind);
              const taken = own.length ? takes[kind](own) : undefined;
              if (taken) back.push(taken);
            }
          } catch (error) {
            // All of it or none.
            for (const { putBack } of back) putBack();
            throw error;
          }
          if (!back.length) throw new ControllerError("Somebody removed it meanwhile.", 404);
          const removed = back.reduce((sum, { count }) => sum + count, 0);
          const timer = setTimeout(() => removals.delete(token), savedUndoMs);
          timer.unref();
          removals.set(token, { removed, back, timer });
          return Response.json({ removed });
        }
        if (path !== "/api/saved/restore")
          throw new ControllerError("Saved endpoint not found.", 404);
        const token = await settingField(request, "token");
        authorize();
        const removal = typeof token === "string" ? removals.get(token) : undefined;
        if (!removal) throw new ControllerError(TOO_LATE, 410);
        for (const { putBack } of removal.back) putBack();
        removal.back = [];
        return Response.json({ ok: true });
      } catch (error) {
        return failure(error, "Couldn't change Saved.");
      }
    },
  };
}
