import { useQuery } from "@tanstack/react-query";
import { forLaterQuery } from "@/api/for-later";
import { iptvSourcesQuery } from "@/api/iptv";
import { playlistsQuery } from "@/api/playlists";
import { historyQuery } from "@/api/progress";
import { newestQuery, providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery, radioSearchQuery } from "@/api/radio";
import { isOnHome } from "@/sections/saved/kept";
import { useShell } from "@/sections/shell/shell-context";
import { playbackControls } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import type { HomeRow } from "../../../shared/home";
import { pageSection } from "../../../shared/providers";
import type { useContinue } from "./continue";
import { sourceHomes } from "./HomeSources";

/** Whether each row has something to show; undefined while nobody knows. */
export function useFilledRows(
  shown: HomeRow[],
  continued: Pick<ReturnType<typeof useContinue>, "items" | "isPending">,
) {
  const { credentials, recentRadio } = useShell();
  const { state, connected } = useSessionGate();
  const has = (...ids: HomeRow["id"][]) => connected && shown.some((row) => ids.includes(row.id));
  // These results are read lazily by row id, so name their tracked props explicitly; an unread query proxy otherwise
  // re-renders Home whenever staleTime expires or background refetches start.
  const kept = [
    useQuery({
      ...forLaterQuery(credentials),
      enabled: has("later"),
      select: ({ items }) => items.some((item) => isOnHome({ kind: "later", item })),
      notifyOnChangeProps: ["data", "isPending"],
    }),
    useQuery({
      ...providerFavoritesQuery(credentials),
      enabled: has("later"),
      select: ({ favorites }) => favorites.some((item) => isOnHome({ kind: "provider", item })),
      notifyOnChangeProps: ["data", "isPending"],
    }),
    useQuery({
      ...playlistsQuery(credentials),
      enabled: has("later"),
      select: ({ playlists }) => playlists.length > 0,
      notifyOnChangeProps: ["data", "isPending"],
    }),
  ];
  const recent = useQuery({
    ...historyQuery(credentials),
    enabled: has("recent"),
    select: ({ items }) => items.length > 0,
    notifyOnChangeProps: ["data"],
  });
  const favorites = useQuery({
    ...providerFavoritesQuery(credentials),
    enabled: has(...sourceHomes),
    select: ({ favorites }) =>
      sourceHomes.filter((provider) =>
        favorites.some((item) => item.provider === provider && !pageSection(item)),
      ),
    notifyOnChangeProps: ["data"],
  });
  const newest = useQuery({
    ...newestQuery(credentials),
    enabled: has("new"),
    select: ({ items, isReading }) => items.length > 0 || (isReading ? undefined : false),
    notifyOnChangeProps: ["data"],
  });
  const channels = useQuery({
    ...iptvSourcesQuery(credentials),
    enabled: has("live-tv"),
    select: ({ sources }) => sources.some((source) => source.channelCount),
    notifyOnChangeProps: ["data"],
  });
  const stations = { enabled: has("radio") };
  const saved = useQuery({
    ...radioFavoritesListQuery(credentials),
    ...stations,
    select: ({ favorites }) => favorites.length > 0,
    notifyOnChangeProps: ["data", "isPending"],
  });
  const builtIn = useQuery({
    ...radioSearchQuery(credentials, "avoid radio", ""),
    ...stations,
    select: ({ stations }) => stations.length > 0,
    notifyOnChangeProps: ["data"],
  });
  return (id: HomeRow["id"]): boolean | undefined => {
    if (id === "continue") return continued.isPending ? undefined : continued.items.length > 0;
    if (id === "new") return newest.data;
    if (id === "later")
      return (
        kept.some(({ data }) => data) ||
        (kept.some(({ isPending }) => isPending) ? undefined : false)
      );
    if (id === "recent") return recent.data;
    if (id === "live-tv") return channels.data;
    if (id === "upNext") {
      const next = state?.queue.at(-1)?.id;
      return !!next && next !== state?.currentEntryId && playbackControls(state).queue;
    }
    if (id === "radio")
      return recentRadio.length > 0 || saved.data || (saved.isPending ? undefined : builtIn.data);
    const provider = sourceHomes.find((home) => home === id);
    return provider ? favorites.data?.includes(provider) : true;
  };
}
