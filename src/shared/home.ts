import { providerForUrl } from "./providers";

/** Home's own rows, in the order a new Couch shows them: what was left and saved first, then the sources. */
export const homeRowIds = [
  "continue",
  "later",
  "recent",
  "upNext",
  "radio",
  "live-tv",
  "twitch",
  "streamingcommunity",
  "raiplay",
  "movies123",
  "animesaturn",
  "animeunity",
  "sources",
] as const;
export type HomeRowId = (typeof homeRowIds)[number];
/** A row somebody added is its page's address: a show, a channel, a list. It has a name of its own. */
export type HomePageId = `https://${string}`;
export type HomeRow = { id: HomeRowId | HomePageId; shown: boolean; name?: string };
export const isHomeRowId = (id: unknown): id is HomeRowId => homeRowIds.some((own) => own === id);
export const isHomePage = (id: unknown): id is HomePageId =>
  typeof id === "string" &&
  id.startsWith("https://") &&
  // A part of a page (RaiPlay's "In Diretta") is that page's.
  !id.includes("#") &&
  !!providerForUrl(id);
export const defaultHomeRows: HomeRow[] = homeRowIds.map((id) => ({ id, shown: id !== "upNext" }));

/**
 * One change to the house's Home, named by the row it is about, so that two people who edit at once each keep theirs.
 * `put` adds the row or replaces it; `after` names the row above it (null: it comes first), and without it the row stays
 * where it is. Undo is a change like any other.
 */
export type HomeChange = { put: HomeRow; after?: string | null } | { remove: string };

export type Home = {
  rows: HomeRow[];
  /** Couch's own rows that somebody took off; any other that isn't among `rows` is new and joins at its place. */
  removed: HomeRowId[];
  /**
   * Whose arrangement it is: nobody's yet, a device's that had none of its own, one's own, or the house's, once somebody
   * edited it here.
   */
  from: "nobody" | "default" | "device" | "house";
};
export const newHome: Home = { rows: defaultHomeRows, removed: [], from: "nobody" };

/** `row` after `after` in `rows`: first when that is null, last when it isn't there any more. */
function place(rows: HomeRow[], row: HomeRow, after: string | null): HomeRow[] {
  const above = rows.findIndex((other) => other.id === after);
  return rows.toSpliced(after === null ? 0 : above < 0 ? rows.length : above + 1, 0, row);
}
/** `rows` with each of `more` that it lacks, after the row it follows in `more`. */
function join(rows: HomeRow[], more: HomeRow[]): HomeRow[] {
  return more.reduce((all, row, index) => {
    if (all.some((other) => other.id === row.id)) return all;
    const above = more.slice(0, index).findLast(({ id }) => all.some((other) => other.id === id));
    return place(all, row, above?.id ?? null);
  }, rows);
}

/** Every row there is, with those that are new to this arrangement. */
export const homeRows = ({ rows, removed }: Home) =>
  join(
    rows,
    defaultHomeRows.filter(({ id }) => !removed.some((gone) => gone === id)),
  );

const rowOf = (change: HomeChange) => ("put" in change ? change.put.id : change.remove);

/** The rows with one change in. */
export function changeRows(rows: HomeRow[], change: HomeChange): HomeRow[] {
  const id = rowOf(change);
  const others = rows.filter((row) => row.id !== id);
  if ("remove" in change) return others;
  if (change.after !== undefined) return place(others, change.put, change.after);
  const at = rows.findIndex((row) => row.id === id);
  return others.toSpliced(at < 0 ? others.length : at, 0, change.put);
}

/** What takes changes back: each row they are about as it stood in `rows`, and no other. */
export function undoOf(rows: HomeRow[], changes: HomeChange[]): HomeChange[] {
  const ids = [...new Set(changes.map(rowOf))];
  const back = rows.flatMap((row, index): HomeChange[] =>
    ids.includes(row.id) ? [{ put: row, after: rows[index - 1]?.id ?? null }] : [],
  );
  const added = ids.filter((id) => !rows.some((row) => row.id === id));
  return [...back, ...added.map((id) => ({ remove: id }))];
}

export function changeHome(home: Home, change: HomeChange): Home {
  const id = rowOf(change);
  const removed = home.removed.filter((gone) => gone !== id);
  const rows = changeRows(homeRows(home), change);
  // Adding or taking off a show says nothing about how the house wants the rest.
  if (!isHomeRowId(id)) return { ...home, rows };
  return { rows, removed: "remove" in change ? [...removed, id] : removed, from: "house" };
}

/**
 * A device brings the Home it had while each kept its own, once. The first that was arranged gives the house its order,
 * and every show anybody added comes along. A row stays hidden only if no device that comes showed it, so nobody misses
 * one they had; once somebody has edited the house's Home, only shows still join it.
 */
export function bringHome(home: Home, brought: { rows: HomeRow[]; arranged: boolean }): Home {
  const pages = brought.rows.filter((row) => isHomePage(row.id));
  if (home.from === "house") {
    const missing = brought.rows.filter(
      (row) => pages.includes(row) || home.rows.some((other) => other.id === row.id),
    );
    return { ...home, rows: join(home.rows, missing) };
  }
  if (home.from === "nobody")
    return {
      ...home,
      // A show added here before anybody came stays.
      rows: join(brought.rows, homeRows(home)),
      from: brought.arranged ? "device" : "default",
    };
  const isShown = (id: string) =>
    [...home.rows, ...brought.rows].some((row) => row.id === id && row.shown);
  const leads = brought.arranged && home.from === "default";
  const rows = leads ? join(brought.rows, home.rows) : join(home.rows, brought.rows);
  return {
    ...home,
    rows: rows.map((row) => ({ ...row, shown: isShown(row.id) })),
    from: leads ? "device" : home.from,
  };
}
