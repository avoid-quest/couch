import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiSend } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { playlistsQuery } from "@/api/playlists";
import { playedQuery } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { moved, type SavedMove } from "../../../shared/saved";
import { isWatched, keptId, type Kept } from "./kept";
import type { SavedTab } from "./saved-tabs";

/** Everything somebody saved, from Core's lists in their one order, and a way to change that order. */
export function useSaved() {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const enabled = { enabled: connected };
  const later = useQuery({ ...forLaterQuery(credentials), ...enabled });
  const favorites = useQuery({ ...providerFavoritesQuery(credentials), ...enabled });
  const stations = useQuery({ ...radioFavoritesListQuery(credentials), ...enabled });
  const lists = useQuery({ ...playlistsQuery(credentials), ...enabled });
  const reorder = useMutation({
    mutationFn: (move: SavedMove) => apiSend(credentials, "/api/saved/move", move, "POST", 10_000),
    onSettled: () =>
      Promise.all([later, favorites, stations, lists].map((query) => query.refetch())),
  });
  // A move on its way shows at once.
  const moving = reorder.isPending ? reorder.variables : undefined;
  const saved = useMemo(() => {
    const all = [
      ...(later.data?.items ?? []).map((item): Kept => ({
        key: `later:${item.id}`,
        kind: "later",
        item,
        place: later.data?.places[item.id] ?? 0,
      })),
      ...(favorites.data?.favorites ?? []).map((item): Kept => ({
        key: `provider:${item.id}`,
        kind: "provider",
        item,
        place: favorites.data?.places[item.id] ?? 0,
      })),
      ...(stations.data?.favorites ?? []).map((item): Kept => ({
        key: `radio:${item.id}`,
        kind: "radio",
        item,
        place: stations.data?.places[item.id] ?? 0,
      })),
      ...(lists.data?.playlists ?? []).map((item): Kept => ({
        key: `list:${item.id}`,
        kind: "list",
        item,
        place: lists.data?.places[item.id] ?? 0,
      })),
    ].sort((a, b) => a.place - b.place);
    return (moving && moved(all, moving, keptId)) ?? all;
  }, [later.data, favorites.data, stations.data, lists.data, moving]);
  /** Past the next one that is `shown`, up or down, whatever a filter or a search leaves out in between; undefined where it can't go. */
  const move = (kept: Kept, by: -1 | 1, shown = saved) => {
    if (isWatched(kept) || !connected || moving) return;
    const waiting = shown.filter((other) => !isWatched(other));
    const next = waiting[waiting.findIndex((other) => other.key === kept.key) + by];
    const item = keptId(kept);
    const past = next && keptId(next);
    if (!item || !past) return;
    return () => reorder.mutateAsync({ item, past, by });
  };
  return {
    saved,
    move,
    moveError: reorder.error,
    queries: [
      { what: "What you saved", query: later },
      { what: "Your channels", query: favorites },
      { what: "Your stations", query: stations },
      { what: "Your lists", query: lists },
    ],
    listCount: lists.data?.playlists.length ?? 0,
  };
}

/** Everything a tab of the Saved page shows: what somebody saved, or what was played. */
export function useKept(tab?: SavedTab) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const { saved, queries, ...rest } = useSaved();
  const needsPlayed = tab === "played";
  // Only the Played tab shows history; leaving it disabled elsewhere avoids refetching and re-rendering on progress saves.
  const played = useQuery({ ...playedQuery(credentials), enabled: connected && needsPlayed });
  const all = useMemo(
    () => [
      ...saved,
      ...(needsPlayed ? (played.data?.items ?? []) : []).map((item): Kept => ({
        key: `played:${item.mediaId}`,
        kind: "played",
        item,
        place: -(item.lastPlayedAt ?? 0),
      })),
    ],
    [saved, needsPlayed, played.data],
  );
  const named = needsPlayed ? [{ what: "Played", query: played }] : queries;
  return {
    ...rest,
    all,
    /** How much is saved, whatever the tab; undefined while that isn't known. */
    savedCount: queries.some(({ query }) => query.isPending) ? undefined : saved.length,
    isPending: named.some(({ query }) => query.isPending),
    failed: named.filter(({ query }) => query.error && !query.data),
  };
}
