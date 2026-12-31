import { openDatabase } from "./sqlite";
import type { ProviderItem } from "../shared/providers";

const hour = 60 * 60_000;
// Older than a month, nobody calls it new; a channel that stopped then leaves the row.
const freshFor = 30 * 24 * hour;
// A channel that publishes all day would fill the row by itself.
const perChannel = 3;
// Two shelves' worth, so what is hidden or removed leaves no gap.
const shown = 24;
// Beside what people open meanwhile; a slow site holds up only the ones it is read with.
const atOnce = 4;

// Several pages of a list: what leaves it and comes back isn't new again.
const remembered = 200;

/** A page's latest, in its own order; whole when there is no more of it than this. */
export type Latest = { items: ProviderItem[]; isWhole: boolean };
/** When Core first saw an item, 0 for what a page's first read found, and its real date once its source told it. */
type Seen = { at: number; publishedAt?: string };
/** What a page answered last, and what was ever seen on it; nothing until it answers for the first time. */
type Page = { items: ProviderItem[]; seen?: Record<string, Seen> };
type Row = { id: string; page: string; readAt: number };

const dateOf = ({ publishedAt }: { publishedAt?: string }) => Date.parse(publishedAt ?? "") || 0;

/**
 * What a page's next answer makes of it. An item is new from when it was published, where its source says so, else from
 * when Core first saw it; the first read only remembers, or an old catalogue would all be new. Where a list goes on past
 * what was read, one nobody saw counts as new only above one that is known: at the end an old one moves up when another
 * is taken away.
 */
function withAnswer(before: Page, { items, isWhole }: Latest, now: number): Page {
  const known = before.seen;
  const lastKnown = known ? items.findLastIndex((item) => known[item.id]) : -1;
  const seen = items.map((item, index): [string, Seen] => {
    const old = known?.[item.id];
    const isNew = !!known && (isWhole || index < lastKnown);
    const publishedAt = dateOf(item) ? item.publishedAt : old?.publishedAt;
    return [item.id, { at: old?.at ?? (isNew ? now : 0), ...(publishedAt ? { publishedAt } : {}) }];
  });
  const gone = Object.entries(known ?? {}).filter(([id]) => !items.some((item) => item.id === id));
  return { items, seen: Object.fromEntries([...gone, ...seen].slice(-remembered)) };
}

/**
 * The newest of what people saved: channels, artists and shows. Each is read at most once an hour, and only while
 * somebody looks; one that doesn't answer keeps what it said last.
 */
export function createNewest({
  databasePath,
  followed,
  read,
  onChange,
  now = Date.now,
}: {
  databasePath: string;
  /** The saved pages that can be read for something new. */
  followed: () => ProviderItem[];
  read: (page: ProviderItem, signal: AbortSignal) => Promise<Latest>;
  onChange: () => void;
  now?: () => number;
}) {
  const db = openDatabase(databasePath);
  db.exec(
    "CREATE TABLE IF NOT EXISTS newest (id TEXT PRIMARY KEY, page TEXT NOT NULL, readAt INTEGER NOT NULL)",
  );
  const shutdown = new AbortController();
  let reading: Promise<void> | undefined;
  const rows = () =>
    new Map(
      db
        .query<Row, []>("SELECT id, page, readAt FROM newest")
        .all()
        .map((row) => [row.id, row]),
    );
  const pageOf = (row?: Row): Page => (row ? JSON.parse(row.page) : { items: [] });
  /** What of a page is new, latest first, with a date only where its source gave one. */
  const newOn = ({ items, seen = {} }: Page) =>
    items
      .map((item) => {
        const { at = 0, publishedAt } = seen[item.id] ?? {};
        return { item: { ...item, publishedAt }, at: dateOf({ publishedAt }) || at };
      })
      .filter(({ at }) => at > now() - freshFor && at <= now())
      .toSorted((a, b) => b.at - a.at)
      .slice(0, perChannel);
  /** Whether New says something it didn't. */
  const refresh = async (page: ProviderItem, before?: Row) => {
    const old = pageOf(before);
    const next = await read(page, shutdown.signal).then(
      (answer) => withAnswer(old, answer, now()),
      () => old,
    );
    if (shutdown.signal.aborted) return false;
    db.query(
      "INSERT INTO newest VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET page = excluded.page, readAt = excluded.readAt",
    ).run(page.id, JSON.stringify(next), now());
    return !before || JSON.stringify(newOn(next)) !== JSON.stringify(newOn(old));
  };
  const refreshAll = async () => {
    const before = rows();
    const pages = followed();
    for (const id of before.keys())
      if (!pages.some((page) => page.id === id))
        db.query("DELETE FROM newest WHERE id = ?").run(id);
    const due = pages.filter((page) => now() - (before.get(page.id)?.readAt ?? 0) >= hour);
    for (let start = 0; start < due.length && !shutdown.signal.aborted; start += atOnce) {
      const changed = await Promise.all(
        due.slice(start, start + atOnce).map((page) => refresh(page, before.get(page.id))),
      );
      if (changed.includes(true) && !shutdown.signal.aborted) onChange();
    }
  };
  return {
    handle(request: Request, authorize = () => {}): Response {
      authorize();
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } });
      reading ??= refreshAll()
        .catch((error) => console.error("New couldn't be read", error))
        .finally(() => (reading = undefined));
      const known = rows();
      const newest = followed()
        .flatMap(({ id, title, url }) =>
          newOn(pageOf(known.get(id))).map(({ item, at }) => ({
            // Without a maker of its own it is from the page people saved: RaiPlay's say only "Puntate".
            item: { ...item, creator: item.creator ?? { title, url } },
            at,
          })),
        )
        .toSorted((a, b) => b.at - a.at)
        .map(({ item }) => item);
      return Response.json({
        // One published in two places people saved is new once.
        items: newest
          .filter((item, index) => newest.findIndex((other) => other.id === item.id) === index)
          .slice(0, shown),
        // Something was never read, so more may come.
        isReading: followed().some((page) => !known.has(page.id)),
      });
    },
    close() {
      shutdown.abort();
      db.close();
    },
  };
}
