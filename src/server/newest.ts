import { openDatabase } from "./sqlite";
import type { ProviderItem } from "../shared/providers";
import { seriesOf } from "../shared/series";

const hour = 60 * 60_000;
// Older than a month, nobody calls it new; a channel that stopped then leaves the row.
const freshFor = 30 * 24 * hour;
// A channel that publishes all day would fill the row by itself.
const perChannel = 3;
// Two shelves' worth, so what is hidden or removed leaves no gap.
const shown = 24;
// Beside what people open meanwhile; a slow site holds up only the ones it is read with.
const atOnce = 4;

// Several pages of a list, or all of a longer one: what leaves it and comes back isn't new again.
const remembered = 200;

/** A page's latest, in its own order; whole when there is no more of it than this. */
export type Latest = { items: ProviderItem[]; isWhole: boolean };
/** When Core first saw an item, 0 for what a page's first read found, and its real date once its source told it. */
type Seen = { at: number; publishedAt?: string };
/** What a page has for New, latest first, each from when it is new. */
type Fresh = { item: ProviderItem; at: number };

const placeOf = ({ id, url, collection }: ProviderItem) => seriesOf(url, collection) ?? id;
const dateOf = ({ publishedAt }: { publishedAt?: string }) => Date.parse(publishedAt ?? "") || 0;

/**
 * What was ever seen on a page, once it answered again. An item is new from when it was published, where its source says
 * so, else from when Core first saw it; the first read (nothing `known`) only remembers, or an old catalogue would all be
 * new. Where a list goes on past what was read, one nobody saw counts as new only above one that is known: at the end an
 * old one moves up when another is taken away.
 */
function remember(
  known: Record<string, Seen> | undefined,
  { items, isWhole }: Latest,
  now: number,
): Record<string, Seen> {
  const lastKnown = known ? items.findLastIndex((item) => known[item.id]) : -1;
  const seen = items.map((item, index): [string, Seen] => {
    const old = known?.[item.id];
    const isNew = !!known && (isWhole || index < lastKnown);
    const publishedAt = dateOf(item) ? item.publishedAt : old?.publishedAt;
    return [item.id, { at: old?.at ?? (isNew ? now : 0), ...(publishedAt ? { publishedAt } : {}) }];
  });
  const listed = new Set(items.map((item) => item.id));
  const gone = Object.entries(known ?? {}).filter(([id]) => !listed.has(id));
  return Object.fromEntries([...gone, ...seen].slice(-Math.max(remembered, seen.length)));
}

/** A list with each item once, dated if any of its places says when. */
function once(items: ProviderItem[]) {
  const all = new Map<string, ProviderItem>();
  for (const item of items) {
    const other = all.get(item.id);
    if (!other || (dateOf(item) && !dateOf(other))) all.set(item.id, item);
  }
  return [...all.values()];
}

/** The few of an answer that New can show, with a date only where the source gave one. */
function freshIn({ items }: Latest, seen: Record<string, Seen>, now: number): Fresh[] {
  return items
    .map((item) => {
      const { at = 0, publishedAt } = seen[item.id] ?? {};
      // Seen before the computer's clock was put back, it is as new as can be.
      return { item: { ...item, publishedAt }, at: dateOf({ publishedAt }) || Math.min(at, now) };
    })
    .filter(({ at }) => at > now - freshFor && at <= now)
    .toSorted((a, b) => b.at - a.at)
    .slice(0, perChannel);
}

/**
 * The newest of what people follow: the channels, artists, shows and series they saved or often play. Each is read at most once an hour, and only while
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
  /** The pages that can be read for something new. */
  followed: () => ProviderItem[] | Promise<ProviderItem[]>;
  read: (page: ProviderItem, signal: AbortSignal) => Promise<Latest>;
  onChange: () => void;
  now?: () => number;
}) {
  const db = openDatabase(databasePath);
  // `seen` stands apart from what a request reads: it is long, and only the next answer needs it.
  db.exec(
    "CREATE TABLE IF NOT EXISTS newest (id TEXT PRIMARY KEY, fresh TEXT NOT NULL, seen TEXT, readAt INTEGER NOT NULL)",
  );
  const shutdown = new AbortController();
  let reading: Promise<void> | undefined;
  // Since when nobody follows a page. It is forgotten an hour later, so that Undo in Saved brings back what New had of it.
  const left = new Map<string, number>();
  const pages = () =>
    new Map(
      db
        .query<{ id: string; fresh: string; readAt: number }, []>(
          "SELECT id, fresh, readAt FROM newest",
        )
        .all()
        .map((row) => [row.id, row]),
    );
  /** Whether New says something it didn't. */
  const refresh = async (page: ProviderItem) => {
    const before = db
      .query<{ fresh: string; seen: string | null }, [string]>(
        "SELECT fresh, seen FROM newest WHERE id = ?",
      )
      .get(page.id);
    const answer = await read(page, shutdown.signal).then(
      (latest) => ({ ...latest, items: once(latest.items) }),
      () => undefined,
    );
    if (shutdown.signal.aborted) return false;
    const known: Record<string, Seen> | undefined = JSON.parse(before?.seen ?? "null") ?? undefined;
    const seen = answer ? remember(known, answer, now()) : known;
    const fresh = answer && seen ? JSON.stringify(freshIn(answer, seen, now())) : before?.fresh;
    db.query(
      "INSERT INTO newest VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET fresh = excluded.fresh, seen = excluded.seen, readAt = excluded.readAt",
    ).run(page.id, fresh ?? "[]", seen ? JSON.stringify(seen) : null, now());
    return !before || fresh !== before.fresh;
  };
  /** Whether an hour went by. A time still to come is from before the clock was put back. */
  const isDue = (readAt?: number) =>
    readAt === undefined || readAt > now() || now() - readAt >= hour;
  const refreshAll = async (followed: ProviderItem[], known: ReturnType<typeof pages>) => {
    for (const id of known.keys()) {
      const since = left.get(id) ?? now();
      if (followed.some((page) => page.id === id)) left.delete(id);
      else if (isDue(since)) {
        db.query("DELETE FROM newest WHERE id = ?").run(id);
        left.delete(id);
      } else left.set(id, since);
    }
    const due = followed.filter((page) => isDue(known.get(page.id)?.readAt));
    for (let start = 0; start < due.length && !shutdown.signal.aborted; start += atOnce) {
      const changed = await Promise.all(due.slice(start, start + atOnce).map(refresh));
      if (changed.includes(true) && !shutdown.signal.aborted) onChange();
    }
  };
  return {
    async handle(request: Request, authorize = () => {}): Promise<Response> {
      authorize();
      if (request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET" } });
      const follows = await followed();
      if (shutdown.signal.aborted) return new Response(null, { status: 503 });
      const known = pages();
      reading ??= refreshAll(follows, known)
        .catch((error) => console.error("New couldn't be read", error))
        .finally(() => (reading = undefined));
      const newest = follows
        .flatMap(({ id, title, url }) => {
          const fresh: Fresh[] = JSON.parse(known.get(id)?.fresh ?? "[]");
          return fresh
            .filter(({ at }) => at > now() - freshFor)
            .map(({ item, at }) => ({
              // Without a maker of its own it is from the page people follow: RaiPlay's say only "Puntate".
              item: { ...item, creator: item.creator ?? { title, url } },
              at,
            }));
        })
        .toSorted((a, b) => b.at - a.at)
        .map(({ item }) => item);
      const places = newest.map(placeOf);
      return Response.json({
        // One published in two places people follow is new once, and so is a series, at its newest episode.
        items: newest
          .filter((item, index) => places.indexOf(placeOf(item)) === index)
          .slice(0, shown),
        // Something was never read, so more may come.
        isReading: follows.some((page) => !known.has(page.id)),
      });
    },
    close() {
      shutdown.abort();
      db.close();
    },
  };
}
