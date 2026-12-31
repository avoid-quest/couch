import { providerForUrl } from "./providers";

/** Home's own rows, in the order a new Couch shows them: what was left and saved first, then the sources. */
export const homeRowIds = [
  "continue",
  "new",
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
 * One change to the house's Home. It names its row and carries only what it changes, so that whoever else edits at once
 * keeps what they did, also to the same row. `after` names the rows above it, the nearest first: it goes under the first
 * that is still there. A row somebody removed meanwhile stays removed. What takes a change back says so (`undo`), or what
 * it takes back (`was`: a name, or the order it left): what somebody changed again since stays.
 */
export type HomeChange =
  | { id: string; shown: boolean }
  | { id: string; name: string; was?: string }
  | { id: string; after: string[]; was?: string[] }
  | { add: HomeRow; after: string[] }
  | { remove: string; undo?: true }
  | { order: string[]; was?: string[] };

export type Home = {
  rows: HomeRow[];
  /**
   * What the house ever took off: a show doesn't come back with a device that still had it. Any of Couch's own rows that
   * is neither here nor among `rows` is new, and joins at its place.
   */
  removed: string[];
  /**
   * Whose arrangement it is: nobody's yet, a device's that had none of its own, one's own, or the house's, once somebody
   * edited it here.
   */
  from: "nobody" | "default" | "device" | "house";
};
export const newHome: Home = { rows: defaultHomeRows, removed: [], from: "nobody" };

function place(rows: HomeRow[], row: HomeRow, after: string[]): HomeRow[] {
  const above = after.find((id) => rows.some((other) => other.id === id));
  return rows.toSpliced(rows.findIndex((other) => other.id === above) + 1, 0, row);
}
/** The rows above one, the nearest first. */
export const above = (rows: HomeRow[], id: string) =>
  rows
    .slice(
      0,
      Math.max(
        0,
        rows.findIndex((row) => row.id === id),
      ),
    )
    .map((row) => row.id)
    .toReversed();
/** `rows` with each of `more` that it lacks, under the row it follows in `more`. */
const join = (rows: HomeRow[], more: HomeRow[]): HomeRow[] =>
  more.reduce(
    (all, row) =>
      all.some((other) => other.id === row.id) ? all : place(all, row, above(more, row.id)),
    rows,
  );

/** Every row there is, with those that are new to this arrangement. */
export const homeRows = ({ rows, removed }: Home) =>
  join(
    rows,
    defaultHomeRows.filter(({ id }) => !removed.includes(id)),
  );

/** Whether somebody moved a row since `was`: of the two it stood between, neither is beside it any more. */
function isMoved(rows: HomeRow[], id: string, was: string[] = []) {
  const ids: string[] = rows.map((row) => row.id);
  const now = ids.filter((other) => was.includes(other));
  const then = was.filter((other) => ids.includes(other));
  const [at, before] = [now.indexOf(id), then.indexOf(id)];
  return now[at - 1] !== then[before - 1] && now[at + 1] !== then[before + 1];
}

/** The rows with one change in. */
export function changeRows(rows: HomeRow[], change: HomeChange): HomeRow[] {
  if ("remove" in change) return rows.filter((row) => row.id !== change.remove);
  if ("order" in change) {
    const ordered = change.order
      .filter((id) => !isMoved(rows, id, change.was))
      .flatMap((id) => rows.find((row) => row.id === id) ?? []);
    return join(ordered, rows);
  }
  if ("add" in change)
    return rows.some((row) => row.id === change.add.id)
      ? rows
      : place(rows, change.add, change.after);
  const row = rows.find(({ id }) => id === change.id);
  if (!row) return rows;
  if ("after" in change)
    return isMoved(rows, row.id, change.was)
      ? rows
      : place(
          rows.filter((other) => other !== row),
          row,
          change.after,
        );
  if ("name" in change && change.was !== undefined && change.was !== row.name) return rows;
  const { id: _id, was: _was, ...changed } = { was: undefined, ...change };
  return rows.map((other) => (other === row ? { ...row, ...changed } : other));
}

/** What takes one change back, and nothing that anybody else did. */
function reverse(rows: HomeRow[], change: HomeChange): HomeChange[] {
  const was = changeRows(rows, change).map((row) => row.id);
  if ("order" in change) return [{ order: rows.map((row) => row.id), was }];
  const id = "add" in change ? change.add.id : "remove" in change ? change.remove : change.id;
  const row = rows.find((other) => other.id === id);
  if ("add" in change) return row ? [] : [{ remove: id, undo: true }];
  if (!row) return [];
  if ("remove" in change) return [{ add: row, after: above(rows, id) }];
  if ("after" in change) return [{ id, after: above(rows, id), was }];
  if ("name" in change) return [{ id, name: row.name ?? "", was: change.name }];
  return row.shown === change.shown ? [] : [{ id, shown: row.shown }];
}
/** What takes several changes back, the last one first. */
export function undoOf(rows: HomeRow[], changes: HomeChange[]): HomeChange[] {
  let now = rows;
  return changes
    .map((change) => {
      const back = reverse(now, change);
      now = changeRows(now, change);
      return back;
    })
    .toReversed()
    .flat();
}

export function changeHome(home: Home, change: HomeChange): Home {
  const rows = changeRows(homeRows(home), change);
  const takesOff = "remove" in change && !change.undo && !home.removed.includes(change.remove);
  const removed = takesOff ? [...home.removed, change.remove] : home.removed;
  const comesOrGoes = "add" in change ? change.add.id : "remove" in change && change.remove;
  // Adding or taking off a show says nothing about how the house wants the rest.
  return { rows, removed, from: isHomePage(comesOrGoes) ? home.from : "house" };
}

/**
 * A device brings the Home it had while each kept its own, once. The first that was arranged gives the house its order,
 * and every show anybody added comes along. A row stays hidden only if no device that comes showed it, so nobody misses
 * one they had; once somebody has edited the house's Home, only shows still join it. What the house removed stays removed.
 */
export function bringHome(home: Home, own: { rows: HomeRow[]; arranged: boolean }): Home {
  const brought = { ...own, rows: own.rows.filter(({ id }) => !home.removed.includes(id)) };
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
