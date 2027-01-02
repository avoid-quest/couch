import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";
import { constVoid } from "effect/Function";

import type { HiddenRule } from "../shared/hidden";
import { ControllerError, settingField, failure } from "./devices";
import { openDatabase } from "./sqlite";

const limit = 1000;
const text = (value: unknown, max: number) =>
  typeof value === "string" && !/[\u0000-\u001f\u007f]/u.test(value)
    ? value.trim().slice(0, max)
    : "";

export function createHidden({
  databasePath,
  onChange,
}: {
  databasePath: string;
  onChange: () => void;
}) {
  const db = openDatabase(databasePath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS hidden (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('item', 'word')), value TEXT NOT NULL, label TEXT NOT NULL, createdAt INTEGER NOT NULL, UNIQUE (kind, value))"
  );
  return {
    async handle(request: Request, authorize = constVoid): Promise<Response> {
      const path = new URL(request.url).pathname;
      try {
        authorize();
        if (path === "/api/hidden") {
          if (request.method === "GET")
            return Response.json({
              rules: db
                .query<HiddenRule, []>(
                  "SELECT id, kind, value, label, createdAt FROM hidden ORDER BY createdAt DESC, id"
                )
                .all(),
            });
          if (request.method !== "POST")
            return new Response(null, {
              status: 405,
              headers: { Allow: "GET, POST" },
            });
          const asked = await settingField(request, "rule");
          authorize();
          const rule = Predicate.isObject(asked) ? asked : {};
          const { kind } = rule;
          const value =
            kind === "word"
              ? text(rule.value, 100).toLowerCase()
              : text(rule.value, 2100);
          if ((kind !== "item" && kind !== "word") || !value)
            throw new ControllerError(
              kind === "word"
                ? "Enter a word to hide."
                : "Choose something to hide."
            );
          const label = text(rule.label, 300) || value;
          const result = db.transaction(() => {
            const existing = db
              .query<HiddenRule, [string, string]>(
                "SELECT id, kind, value, label, createdAt FROM hidden WHERE kind = ? AND value = ?"
              )
              .get(kind, value);
            if (existing) return { rule: existing, changed: false };
            if (
              db
                .query<{ count: number }, []>(
                  "SELECT COUNT(*) AS count FROM hidden"
                )
                .one().count >= limit
            )
              throw new ControllerError(
                `Couch can hide ${limit} things. Remove one before hiding more.`
              );
            const added: HiddenRule = {
              id: SecureRandom.uuidV4Unsafe(),
              kind,
              value,
              label,
              createdAt: Date.now(),
            };
            db.query(
              "INSERT INTO hidden (id, kind, value, label, createdAt) VALUES (?, ?, ?, ?, ?)"
            ).run(
              added.id,
              added.kind,
              added.value,
              added.label,
              added.createdAt
            );
            return { rule: added, changed: true };
          })();
          if (result.changed) onChange();
          return Response.json(
            { rule: result.rule },
            { status: result.changed ? 201 : 200 }
          );
        }
        const id = /^\/api\/hidden\/(?<id>[\w-]{1,80})$/u.exec(path)?.groups
          ?.id;
        if (!id) throw new ControllerError("Hidden endpoint not found.", 404);
        if (request.method !== "DELETE")
          return new Response(null, {
            status: 405,
            headers: { Allow: "DELETE" },
          });
        if (db.query("DELETE FROM hidden WHERE id = ?").run(id).changes)
          onChange();
        return Response.json({ ok: true });
      } catch (error) {
        return failure(error, "Couldn't change what's hidden.");
      }
    },
    close() {
      db.close();
    },
  };
}
