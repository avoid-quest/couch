import { useCallback, useMemo, useState } from "react";
import { canReturn } from "@/search";
import type { SearchScope } from "@/search-palette";
import { useSessionGate } from "@/session/session-context";
import { useShell } from "@/sections/shell/shell-context";
import { providerNames, type ProviderId } from "../../../shared/providers";
import { pressPlays } from "./search-hits";
import { sourceOrder, useSearchGroups, type GroupId } from "./search-groups";
import { SearchOnlineResults, type SearchResultSummary } from "./SearchOnlineResults";
import { SearchRadioResults } from "./SearchRadioResults";
import { useLiveSourceHits } from "./useLiveSourceHits";

// A browser reads about six at a time from Core, so the ones that take a second or more stand first and last: YouTube
// takes one place meanwhile, and Radio archives waits for nobody but itself.
const providerIds: ProviderId[] = [
  "youtube",
  "bandcamp",
  "spotify",
  "soundcloud",
  "mixcloud",
  "twitch",
  "raiplay",
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
  "archives",
];
const radioSources = ["avoid radio", "Radio playlists", "Radio directory"] as const;

type Reports = {
  key: string;
  query: string;
  summaries: Record<string, SearchResultSummary>;
  /** The hits of a shorter text stand in for sources that haven't answered this one. */
  carried: boolean;
};

/**
 * A search of every source in `scope`, for the page and the palette alike: what it found (`useSearchGroups`), who is
 * still asked and who failed. `sources` asks them, so it has to be rendered. While `typing` the last word may be
 * unfinished, and an empty query asks nobody.
 */
export function useSearch({
  query,
  scope,
  typing = false,
  active = false,
  frozen,
  limit,
}: {
  query: string;
  scope: SearchScope;
  typing?: boolean;
  /** The page keeps its live channels current; a glance doesn't. */
  active?: boolean;
  /** Somebody is choosing while the text is still answered: the best match stays. */
  frozen?: boolean;
  limit?: (group: GroupId) => number;
}) {
  const shell = useShell();
  const { connected, credentials, run, videoQualityPreference } = useSessionGate();
  const origin = credentials?.origin ?? "",
    token = credentials?.token ?? "";
  const asked = query.trim();
  const key = JSON.stringify([asked, origin, token]);
  const [reports, setReports] = useState<Reports>({
    key,
    query: asked,
    summaries: {},
    carried: false,
  });
  if (reports.key !== key) {
    // What answered "khru" answers "khruang" too, so typing on never empties what shows.
    const carried = typing && !!reports.query && asked.startsWith(reports.query);
    setReports({ key, query: asked, summaries: carried ? reports.summaries : {}, carried });
  }
  const report = useCallback(
    (source: string, summary: SearchResultSummary) => {
      // Offline nobody is asked, which isn't an answer.
      if (!connected) return;
      setReports((current) => {
        const before = current.summaries[source];
        const next =
          summary.loading && !summary.hits?.length && before?.hits?.length
            ? { ...before, loading: true }
            : { ...summary, hits: summary.hits?.map(pressPlays) };
        return { ...current, summaries: { ...current.summaries, [source]: next } };
      });
    },
    [connected],
  );
  const shared = useLiveSourceHits(asked);
  const summaries = useMemo<Record<string, SearchResultSummary>>(
    () => ({
      ...reports.summaries,
      "Shared sources": { count: shared.length, hits: shared, loading: false, error: false },
    }),
    [reports.summaries, shared],
  );
  // Only the sources that can return the kind are asked, waited on, or report a problem.
  const inScope = sourceOrder.filter(
    (source) =>
      !!asked &&
      (scope.source === "All" || scope.source === source) &&
      canReturn(source, scope.kind),
  );
  const asking = inScope.filter((source) => !summaries[source] || summaries[source].loading);
  const found = useSearchGroups({
    summaries,
    query: typing ? query : asked,
    scope,
    typing,
    asking,
    frozen,
    carried: reports.carried,
    limit,
  });
  const props = {
    origin,
    token,
    connected,
    canPlay: shell.available,
    active,
    onCommand: run,
    onResults: report,
  };
  const sources = credentials && [
    ...providerIds
      .filter((provider) => inScope.includes(providerNames[provider]))
      .map((provider) => (
        <SearchOnlineResults
          key={`${provider}:${asked}`}
          {...props}
          provider={provider}
          query={asked}
          quality={videoQualityPreference?.quality ?? "auto"}
          onOpenCollection={shell.openProvider}
          onEnqueued={() => {}}
        />
      )),
    ...radioSources
      .filter((source) => inScope.includes(source))
      .map((source) => (
        <SearchRadioResults key={`${source}:${asked}`} {...props} source={source} query={asked} />
      )),
  ];
  return {
    ...found,
    asking,
    /** Every source in scope with what it said, for its problems and for more of it. */
    summaries: inScope.flatMap((source): [string, SearchResultSummary][] => {
      const summary = summaries[source];
      return summary ? [[source, summary]] : [];
    }),
    sources,
  };
}
