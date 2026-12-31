import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSend } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { playlistsQuery } from "@/api/playlists";
import { historyQuery } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { applyIdOrder } from "@/lib/dnd";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import type { Kept } from "./kept";

type Ordered = "later" | "provider" | "radio";
const paths = {
  later: "/api/for-later",
  provider: "/api/providers/favorites",
  radio: "/api/radio/favorites",
} as const satisfies Record<Ordered, string>;

/** Everything Saved holds, from each of Core's lists in its own order, and a way to change that order. */
export function useKept() {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const client = useQueryClient();
  const enabled = { enabled: connected };
  const later = useQuery({ ...forLaterQuery(credentials), ...enabled });
  const favorites = useQuery({ ...providerFavoritesQuery(credentials), ...enabled });
  const stations = useQuery({ ...radioFavoritesListQuery(credentials), ...enabled });
  const lists = useQuery({ ...playlistsQuery(credentials), ...enabled });
  const played = useQuery({ ...historyQuery(credentials), ...enabled });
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
      ...(played.data?.items ?? []).map((item): Kept => ({
        key: `played:${item.mediaId}`,
        kind: "played",
        item,
        at: item.lastPlayedAt ?? undefined,
      })),
    ];
  }, [later.data, favorites.data, stations.data, lists.data, played.data, moving]);
  /** One up or down among its own kind; undefined where it can't go. */
  const move = ({ kind, item }: Kept, by: -1 | 1) => {
    if (kind === "list" || kind === "played" || !connected || moving) return;
    const order = all.flatMap((other) => (other.kind === kind ? [other.item.id] : []));
    const from = order.indexOf(item.id);
    const other = order[from + by];
    if (from < 0 || other === undefined) return;
    return () => reorder.mutate({ kind, order: order.with(from, other).with(from + by, item.id) });
  };
  const named = [
    { what: "What you saved", query: later },
    { what: "Your channels", query: favorites },
    { what: "Your stations", query: stations },
    { what: "Your lists", query: lists },
    { what: "Played", query: played },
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
