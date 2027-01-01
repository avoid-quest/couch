import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { unpaired } from "@/api/client";
import { iptvGuideQuery, iptvSourcesQuery } from "@/api/iptv";
import { errorText } from "@/error-text";
import { metaLine } from "@/media-caption";
import {
  channelMeta,
  useChannelActions,
} from "@/sections/home/live-tv-channels";
import { useSessionGate } from "@/session/session-context";

import type { SearchHit, SearchResultSummary } from "./SearchOnlineResults";

export function useLiveTvHits(query: string): SearchResultSummary | undefined {
  const { connected, credentials } = useSessionGate();
  const api = credentials ?? unpaired;
  const enabled = connected && !!credentials && !!query;
  const sources = useQuery({ ...iptvSourcesQuery(api), enabled });
  const guide = useQuery({
    ...iptvGuideQuery(api, { offset: 0, group: "", q: query.slice(0, 100) }),
    enabled: enabled && !!sources.data?.sources.length,
  });
  const actions = useChannelActions();
  const hasSources = !!sources.data?.sources.length;
  const { data, isLoading, error, refetch } = guide;
  return useMemo(() => {
    if (!hasSources) return undefined;
    const hits = (data?.channels ?? []).map((channel): SearchHit => {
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
      loading: isLoading,
      error: !!error,
      errorMessage: error ? errorText(error) : undefined,
      retry: () => void refetch(),
    };
  }, [hasSources, data, isLoading, error, refetch, actions]);
}
