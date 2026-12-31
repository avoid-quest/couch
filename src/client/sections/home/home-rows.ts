import { useCallback, useState } from "react";
import type { MenuAction } from "@/components/RowMenu";
import { metaLine } from "@/media-caption";
import { undoable } from "@/toasts";
import type { CollectionLink } from "../../../shared/media";
import { isPartOf } from "./newest-list";
import { readSectionRows, saveSectionRows, useSectionRows, type SectionRow } from "../section-rows";

// Home's sections, in the order a fresh device shows them: yours first (what you were watching, saved for later and
// played, which share one board), then the sources (Discover folded into Home). Each device keeps its own choice.
// What plays is not one: it leads Home (its Stage, and Playing now over it), and a saved row of it is dropped as unknown. Source IDs stay
// independent of their availability, contents and display names.
export const homeRowLabels = {
  continue: "Continue",
  later: "For later",
  recent: "Played recently",
  upNext: "Up next",
  radio: "Radio",
  "live-tv": "Live TV",
  twitch: "Twitch",
  streamingcommunity: "StreamingCommunity",
  raiplay: "RaiPlay",
  movies123: "123MoviesFree",
  animesaturn: "AnimeSaturn",
  animeunity: "AnimeUnity",
  sources: "Sources",
} as const;
export type HomeRowId = keyof typeof homeRowLabels;
/** A section a person added is its page's address: a show, a channel, a list. */
export type HomePageId = `https://${string}`;
export const isHomePage = (id: string): id is HomePageId => id.startsWith("https://");
export type HomeRow = SectionRow<HomeRowId | HomePageId>;
/** Your own rows, which Home sets as one board of short lists rather than shelves. */
export const boardRows: readonly HomeRowId[] = ["continue", "later", "recent", "upNext"];
const sourceRows: HomeRow[] = (Object.keys(homeRowLabels) as HomeRowId[])
  .filter((id) => !boardRows.includes(id))
  .map((id) => ({ id, shown: true }));
// A device that ordered or hid Discover's sources before they moved here keeps that choice (couch.discover-rows).
export const defaultHomeRows: HomeRow[] = [
  ...boardRows.map((id) => ({ id, shown: id !== "upNext" })),
  ...readSectionRows("couch.discover-rows", sourceRows),
];
const storageKey = "couch.home-rows";
export const useHomeRows = () => useSectionRows(storageKey, defaultHomeRows);

/** Changes one added section, with an Undo that puts back only that section: what changed since stays. */
function changeSection(
  id: string,
  text: string,
  name: string,
  change: (others: HomeRow[]) => HomeRow[],
) {
  const read = () => readSectionRows(storageKey, defaultHomeRows);
  const others = () => read().filter((row) => row.id !== id);
  const before = read();
  const at = before.findIndex((row) => row.id === id);
  saveSectionRows(storageKey, change(others()));
  undoable(
    text,
    () => saveSectionRows(storageKey, at < 0 ? others() : others().toSpliced(at, 0, before[at]!)),
    { title: name },
  );
}

/** Gives a page's list a section of its own, right after Continue, where it is seen; one hidden there comes back the same way. */
export const addToHome = (id: HomePageId, name: string) =>
  changeSection(id, "Added to Home", name, (others) =>
    others.toSpliced(others.findIndex((row) => row.id === "continue") + 1, 0, {
      id,
      name,
      shown: true,
    }),
  );
export const removeFromHome = (id: string, name: string) =>
  changeSection(id, "Removed from Home", name, (others) => others);

/**
 * A page's verb for Home, in its menus: Add to Home, or Remove from Home once it shows there. A part of the page
 * `within` is named with it ("Blob, Puntate"): on Home, "Season 2" alone says nothing.
 */
export function useHomeVerb() {
  const { rows } = useHomeRows();
  return useCallback(
    ({ url: id, title }: CollectionLink, within?: CollectionLink): MenuAction[] => {
      // A part of a page (RaiPlay's "In Diretta") is that page's; Save doesn't offer it either.
      if (!isHomePage(id) || id.includes("#")) return [];
      const row = rows.find((other) => other.id === id);
      const name = row?.name ?? (isPartOf(id, within) ? metaLine(within?.title, title) : title);
      return [
        row?.shown
          ? { label: "Remove from Home", run: () => removeFromHome(id, name) }
          : { label: "Add to Home", run: () => addToHome(id, name) },
      ];
    },
    [rows],
  );
}

/** Items in the order Home first showed them: known ones keep their place, new ones follow in their own order. */
export function keptOrder<T>(
  order: readonly string[],
  items: readonly T[],
  key: (item: T) => string,
): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return items
    .map((item, index) => ({ item, rank: rank.get(key(item)) ?? order.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

/**
 * A row's order, taken once its data is ready, so nothing moves under the focus while Home stays open.
 * It leaves out the item that led Home then and the one that leads it now (`except`, the hero's): the hero's item is
 * never in a shelf too, so a hero that changes (after Stop) takes its item out of the shelf below.
 */
export function useKeptOrder<T>(
  items: T[],
  key: (item: T) => string,
  ready = true,
  except?: string,
): T[] {
  // State set while rendering, as React suggests for remembering a render: an abandoned render takes its snapshot with it.
  const [kept, setKept] = useState<{ order: string[]; except?: string } | null>(null);
  // An empty first answer takes no order, or the items that arrive later would never be kept.
  const taken =
    kept ??
    (ready && items.some((item) => key(item) !== except)
      ? { order: items.map(key).filter((id) => id !== except), except }
      : null);
  if (taken && !kept) setKept(taken);
  const shown = items.filter(
    (item) => key(item) !== except && (!taken || key(item) !== taken.except),
  );
  return taken ? keptOrder(taken.order, shown, key) : shown;
}
