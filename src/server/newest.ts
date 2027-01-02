import { Predicate } from "effect";
import { constVoid } from "effect/Function";

import type { ProviderItem } from "../shared/providers";
import { seriesOf } from "../shared/series";
import { logFailure } from "./log";
import { savedJson } from "./saved-state";
import { openDatabase } from "./sqlite";

const hour = 60 * 60_000;
const freshFor = 30 * 24 * hour;
const perChannel = 3;
const shown = 24;
const atOnce = 4;

const remembered = 200;

export type Latest = { items: ProviderItem[]; isWhole: boolean };
type Seen = { at: number; publishedAt?: string };
type Fresh = { item: ProviderItem; at: number };

const isSeen = (value: unknown): value is Seen =>
  Predicate.isObject(value) && typeof value.at === "number";
const hasLink = (value: unknown): value is Record<string, unknown> =>
  Predicate.isObject(value) && typeof value.url === "string";
const isFresh = (value: unknown): value is Fresh =>
  Predicate.isObject(value) &&
  typeof value.at === "number" &&
  Predicate.isObject(value.item) &&
  typeof value.item.id === "string" &&
  typeof value.item.url === "string" &&
  (value.item.collection === undefined ||
    (hasLink(value.item.collection) &&
      (value.item.collection.parent === undefined ||
        hasLink(value.item.collection.parent))));

function savedSeen(
  text: string | null | undefined
): Record<string, Seen> | undefined {
  const value = savedJson(text);
  if (!Predicate.isObject(value)) return;
  const all = Object.entries(value);
  const seen = all.flatMap(([id, item]): [string, Seen][] =>
    isSeen(item) ? [[id, item]] : []
  );
  return all.length && !seen.length ? undefined : Object.fromEntries(seen);
}

function savedFresh(text: string): Fresh[] {
  const value = savedJson(text);
  return Array.isArray(value) ? value.filter(isFresh) : [];
}

const placeOf = ({ id, url, collection }: ProviderItem) =>
  seriesOf(url, collection) ?? id;
const dateOf = ({ publishedAt }: { publishedAt?: string }) =>
  Date.parse(publishedAt ?? "") || 0;

function remember(
  known: Record<string, Seen> | undefined,
  { items, isWhole }: Latest,
  now: number
): Record<string, Seen> {
  const lastKnown = known ? items.findLastIndex((item) => known[item.id]) : -1;
  const seen = items.map((item, index): [string, Seen] => {
    const old = known?.[item.id];
    const isNew = !!known && (isWhole || index < lastKnown);
    const publishedAt = dateOf(item) ? item.publishedAt : old?.publishedAt;
    return [
      item.id,
      {
        at: old?.at ?? (isNew ? now : 0),
        ...(publishedAt ? { publishedAt } : {}),
      },
    ];
  });
  const listed = new Set(items.map((item) => item.id));
  const gone = Object.entries(known ?? {}).filter(([id]) => !listed.has(id));
  return Object.fromEntries(
    [...gone, ...seen].slice(-Math.max(remembered, seen.length))
  );
}

function once(items: ProviderItem[]) {
  const all = new Map<string, ProviderItem>();
  for (const item of items) {
    const other = all.get(item.id);
    if (!other || (dateOf(item) && !dateOf(other))) all.set(item.id, item);
  }
  return [...all.values()];
}

function freshIn(
  { items }: Latest,
  seen: Record<string, Seen>,
  now: number
): Fresh[] {
  return items
    .map((item) => {
      const { at = 0, publishedAt } = seen[item.id] ?? {};
      return {
        item: { ...item, publishedAt },
        at: dateOf({ publishedAt }) || Math.min(at, now),
      };
    })
    .filter(({ at }) => at > now - freshFor && at <= now)
    .toSorted((a, b) => b.at - a.at)
    .slice(0, perChannel);
}

export function createNewest({
  databasePath,
  followed,
  read,
  onChange,
  now = Date.now,
}: {
  databasePath: string;
  followed: () => ProviderItem[] | Promise<ProviderItem[]>;
  read: (page: ProviderItem, signal: AbortSignal) => Promise<Latest>;
  onChange: () => void;
  now?: () => number;
}) {
  const db = openDatabase(databasePath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS newest (id TEXT PRIMARY KEY, fresh TEXT NOT NULL, seen TEXT, readAt INTEGER NOT NULL)"
  );
  const shutdown = new AbortController();
  let reading: Promise<void> | undefined;
  const left = new Map<string, number>();
  const pages = () =>
    new Map(
      db
        .query<{ id: string; fresh: string; readAt: number }, []>(
          "SELECT id, fresh, readAt FROM newest"
        )
        .all()
        .map((row) => [row.id, row])
    );
  const refresh = async (page: ProviderItem) => {
    const before = db
      .query<{ fresh: string; seen: string | null }, [string]>(
        "SELECT fresh, seen FROM newest WHERE id = ?"
      )
      .get(page.id);
    const answer = await read(page, shutdown.signal).then(
      (latest) => ({ ...latest, items: once(latest.items) }),
      () => undefined
    );
    if (shutdown.signal.aborted) return false;
    let { fresh = "[]", seen = null } = before ?? {};
    if (answer) {
      const known = remember(savedSeen(seen), answer, now());
      seen = JSON.stringify(known);
      fresh = JSON.stringify(freshIn(answer, known, now()));
    }
    db.query(
      "INSERT INTO newest VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET fresh = excluded.fresh, seen = excluded.seen, readAt = excluded.readAt"
    ).run(page.id, fresh, seen, now());
    return !before || fresh !== before.fresh;
  };
  const isDue = (readAt?: number) =>
    readAt === undefined || readAt > now() || now() - readAt >= hour;
  const refreshAll = async (
    followed: ProviderItem[],
    known: ReturnType<typeof pages>
  ) => {
    for (const id of known.keys()) {
      const since = left.get(id) ?? now();
      if (followed.some((page) => page.id === id)) left.delete(id);
      else if (isDue(since)) {
        db.query("DELETE FROM newest WHERE id = ?").run(id);
        left.delete(id);
      } else left.set(id, since);
    }
    const due = followed.filter((page) => isDue(known.get(page.id)?.readAt));
    for (
      let start = 0;
      start < due.length && !shutdown.signal.aborted;
      start += atOnce
    ) {
      // oxlint-disable-next-line no-await-in-loop -- reads four pages at a time
      const changed = await Promise.all(
        due.slice(start, start + atOnce).map(refresh)
      );
      if (changed.includes(true) && !shutdown.signal.aborted) onChange();
    }
  };
  const readAll = async (...asked: Parameters<typeof refreshAll>) => {
    try {
      await refreshAll(...asked);
    } catch (error) {
      logFailure("New couldn't be read", error);
    } finally {
      reading = undefined;
    }
  };
  return {
    async handle(request: Request, authorize = constVoid): Promise<Response> {
      authorize();
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } });
      const follows = await followed();
      if (shutdown.signal.aborted) return new Response(null, { status: 503 });
      const known = pages();
      reading ??= readAll(follows, known);
      const newest = follows
        .flatMap(({ id, title, url }) => {
          return savedFresh(known.get(id)?.fresh ?? "[]")
            .filter(({ at }) => at > now() - freshFor)
            .map(({ item, at }) => ({
              item: { ...item, creator: item.creator ?? { title, url } },
              at,
            }));
        })
        .toSorted((a, b) => b.at - a.at)
        .map(({ item }) => item);
      const places = newest.map(placeOf);
      return Response.json({
        items: newest
          .filter((item, index) => places.indexOf(placeOf(item)) === index)
          .slice(0, shown),
        isReading: follows.some((page) => !known.has(page.id)),
      });
    },
    close() {
      shutdown.abort();
      db.close();
    },
  };
}
