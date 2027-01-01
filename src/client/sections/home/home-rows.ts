import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { homeQuery, useChangeHome } from "@/api/home";
import type { MenuAction } from "@/components/RowMenu";
import { metaLine } from "@/media-caption";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { undoable } from "@/toasts";
import {
  isHomePage,
  isHomeRowId,
  undoOf,
  type HomeChange,
  type HomeRow,
  type HomeRowId,
} from "../../../shared/home";
import type { CollectionLink } from "../../../shared/media";
import { isPartOf } from "../../../shared/newest-list";

export const homeRowLabels = {
  continue: "Continue",
  new: "New",
  later: "Saved",
  recent: "Played",
  upNext: "Up next",
  radio: "Live radio",
  "live-tv": "Live TV",
  twitch: "Twitch",
  streamingcommunity: "StreamingCommunity",
  raiplay: "RaiPlay",
  movies123: "123MoviesFree",
  animesaturn: "AnimeSaturn",
  animeunity: "AnimeUnity",
  sources: "Sources",
} as const satisfies Record<HomeRowId, string>;
export const rowName = ({ id, name = "" }: HomeRow) => (isHomeRowId(id) ? homeRowLabels[id] : name);

/** The house's Home. */
export function useHomeRows() {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  return useQuery({ ...homeQuery(credentials), enabled: connected });
}

/**
 * A page's verb for Home, in its menus: Add to Home, or Remove from Home once it shows there. A part of the page
 * `within` is named with it ("Blob, Puntate"): on Home, "Season 2" alone says nothing.
 */
export function useHomeVerb() {
  const { credentials } = useShell();
  const rows = useHomeRows().data?.rows;
  const change = useChangeHome(credentials);
  return useCallback(
    ({ url: id, title }: CollectionLink, within?: CollectionLink): MenuAction[] => {
      if (!rows || !isHomePage(id)) return [];
      const row = rows.find((other) => other.id === id);
      const name = row?.name ?? (isPartOf(id, within) ? metaLine(within?.title, title) : title);
      const act = (text: string, changes: HomeChange[]) => {
        change(changes);
        undoable(text, () => change(undoOf(rows, changes)));
      };
      // Right under Continue, where it is seen; one hidden there comes back the same way.
      const after = ["continue"];
      return [
        row?.shown
          ? { label: "Remove from Home", run: () => act("Removed from Home", [{ remove: id }]) }
          : {
              label: "Add to Home",
              run: () =>
                act(
                  "Added to Home",
                  row
                    ? [
                        { id, shown: true },
                        { id, after },
                      ]
                    : [{ add: { id, name, shown: true }, after }],
                ),
            },
      ];
    },
    [rows, change],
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

/** A row's order, taken once its data is ready, so nothing moves under the focus while Home stays open. */
export function useKeptOrder<T>(items: T[], key: (item: T) => string, ready = true): T[] {
  // State set while rendering, as React suggests for remembering a render: an abandoned render takes its snapshot with it.
  const [kept, setKept] = useState<string[] | null>(null);
  // An empty first answer takes no order, or the items that arrive later would never be kept.
  const order = kept ?? (ready && items.length ? items.map(key) : null);
  if (order && !kept) setKept(order);
  return order ? keptOrder(order, items, key) : items;
}

/**
 * Home's rows in order, and which one leads: the first that has something, or may still have (`isFilled` doesn't know yet),
 * so that nothing jumps to the top later. On a first visit something to play leads, and what one follows shows under it.
 */
export function arrangeHome(
  rows: readonly HomeRow[],
  isFilled: (id: HomeRow["id"]) => boolean | undefined,
  isFirstVisit: boolean,
) {
  const first: HomeRow["id"][] = isFirstVisit ? ["radio", "new"] : [];
  const placeOf = ({ id }: HomeRow) => (first.includes(id) ? first.indexOf(id) : first.length);
  const arranged = rows.toSorted((a, b) => placeOf(a) - placeOf(b));
  return {
    rows: arranged,
    lead: arranged.find(({ id }) => first.includes(id) || isFilled(id) !== false)?.id,
  };
}
