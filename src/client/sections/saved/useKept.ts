import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSend } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { playlistsQuery } from "@/api/playlists";
import { historyQuery } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { applyIdOrder } from "@/lib/order";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { orderPast, type Kept } from "./kept";
import type { SavedTab } from "./saved-tabs";

type Ordered = "later" | "provider" | "radio";
const paths = {
  later: "/api/for-later",
  provider: "/api/providers/favorites",
  radio: "/api/radio/favorites",
} as const satisfies Record<Ordered, string>;

/** Everything Saved holds, from each of Core's lists in its own order, and a way to change that order. */
export function useKept(tab?: SavedTab) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const client = useQueryClient();
  const needsPlayed = tab === "played";
  const enabled = { enabled: connected };
  const later = useQuery({ ...forLaterQuery(credentials), ...enabled });
  const favorites = useQuery({ ...providerFavoritesQuery(credentials), ...enabled });
  const stations = useQuery({ ...radioFavoritesListQuery(credentials), ...enabled });
  const lists = useQuery({ ...playlistsQuery(credentials), ...enabled });
  // Only the Played tab shows history; leaving it disabled elsewhere avoids refetching and re-rendering on progress saves.
  const played = useQuery({ ...historyQuery(credentials), enabled: connected && needsPlayed });
  const keys = {
    later: forLaterQuery(credentials).queryKey,
    provider: providerFavoritesQuery(credentials).queryKey,
    radio: radioFavoritesListQuery(credentials).queryKey,
  };
  const reorder = useMutation({
    mutationFn: ({ kind, order }: { kind: Ordered; order: string[] }) =>
      apiSend(credentials, `${paths[kind]}/reorder`, { order }, "POST", 10_000),
    onSettled: (_, __, { kind }) => client.invalidateQueries({ queryKey: keys[kind] }),
  });
  // A move on its way shows at once.
  const moving = reorder.isPending ? reorder.variables : undefined;
  const all = useMemo(() => {
    const ordered = <T extends { id: string }>(kind: Ordered, items: T[] = []) =>
      applyIdOrder(items, moving?.kind === kind ? moving.order : undefined, (item) => item.id);
    return [
      ...ordered("later", later.data?.items).map((item): Kept => ({
        key: `later:${item.id}`,
        kind: "later",
        item,
        at: later.data?.savedAt?.[item.id],
      })),
      ...ordered("provider", favorites.data?.favorites).map((item): Kept => ({
        key: `provider:${item.id}`,
        kind: "provider",
        item,
        at: favorites.data?.savedAt?.[item.id],
      })),
      ...ordered("radio", stations.data?.favorites).map((item): Kept => ({
        key: `radio:${item.id}`,
        kind: "radio",
        item,
        at: stations.data?.savedAt?.[item.id],
      })),
      ...(lists.data?.playlists ?? []).map((item): Kept => ({
        key: `list:${item.id}`,
        kind: "list",
        item,
        at: item.updatedAt,
      })),
      ...(needsPlayed ? (played.data?.items ?? []) : []).map((item): Kept => ({
        key: `played:${item.mediaId}`,
        kind: "played",
        item,
        at: item.lastPlayedAt ?? undefined,
      })),
    ];
  }, [later.data, favorites.data, stations.data, lists.data, needsPlayed, played.data, moving]);
  /** Past the next one of its kind that is `shown`, up or down; undefined where it can't go. */
  const move = (kept: Kept, by: -1 | 1, shown: Kept[]) => {
    const { kind } = kept;
    if (kind === "list" || kind === "played" || !connected || moving) return;
    const order = orderPast(all, shown, kept, by);
    return order && (() => reorder.mutate({ kind, order }));
  };
  const named = needsPlayed
    ? [{ what: "Played", query: played }]
    : [
        { what: "What you saved", query: later },
        { what: "Your channels", query: favorites },
        { what: "Your stations", query: stations },
        { what: "Your lists", query: lists },
      ];
  return {
    all,
    move,
    moveError: reorder.error,
    isPending: named.some(({ query }) => query.isPending),
    failed: named.filter(({ query }) => query.error && !query.data),
    listCount: lists.data?.playlists.length ?? 0,
  };
}
