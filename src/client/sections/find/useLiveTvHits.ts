import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { iptvGuideQuery, iptvSourcesQuery } from "@/api/iptv";
import { errorText } from "@/error-text";
import { metaLine } from "@/media-caption";
import { channelMeta, useChannelActions } from "@/sections/home/live-tv-channels";
import { useSessionGate } from "@/session/session-context";
import type { SearchHit, SearchResultSummary } from "./SearchOnlineResults";

/** The house's Live TV channels by name or group, with what is on; nothing where it has none. */
export function useLiveTvHits(query: string): SearchResultSummary | undefined {
  const { connected, credentials } = useSessionGate();
  const api = credentials ?? { origin: "", token: "" };
  const enabled = connected && !!credentials && !!query;
  const sources = useQuery({ ...iptvSourcesQuery(api), enabled });
  const guide = useQuery({
    // Core takes a hundred letters.
    ...iptvGuideQuery(api, { offset: 0, group: "", q: query.slice(0, 100) }),
    enabled: enabled && !!sources.data?.sources.length,
  });
  const actions = useChannelActions();
  const canPlay = !actions(noChannel).disabled;
  return useMemo(() => {
    if (!sources.data?.sources.length) return undefined;
    const hits = (guide.data?.channels ?? []).map((channel): SearchHit => {
      const { disabled, play, menu } = actions(channel);
      return {
        id: `tv:${channel.id}`,
        source: "Live TV",
        kind: "Stream",
        live: true,
        title: channel.name,
        meta: metaLine(channelMeta(channel)),
        channel,
        primary: { label: "Play", disabled, run: play },
        actions: menu,
      };
    });
    return {
      count: hits.length,
      hits,
      loading: guide.isLoading,
      error: !!guide.error,
      errorMessage: guide.error ? errorText(guide.error) : undefined,
      retry: () => void guide.refetch(),
    };
  }, [sources.data, guide.data, guide.isLoading, guide.error, canPlay]);
}
const noChannel = { id: "", sourceId: "", tvgId: "", name: "", group: "", hasLogo: false };
