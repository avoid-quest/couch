import { useCallback, useMemo, useState } from "react";
import { askAfter, askFrom, canReturn } from "@/search";
import { hasScope, type SearchScope } from "@/search-palette";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useSessionGate } from "@/session/session-context";
import { useShell } from "@/sections/shell/shell-context";
import { providerNames, type ProviderId } from "../../../shared/providers";
import { pressPlays } from "./search-hits";
import { sourceOrder, useSearchGroups, type GroupId } from "./search-groups";
import { SearchOnlineResults, type SearchResultSummary } from "./SearchOnlineResults";
import { SearchRadioResults } from "./SearchRadioResults";
import { useHouseHits } from "./useHouseHits";
import { useHouseThings } from "./useHouseThings";
import { useLiveTvHits } from "./useLiveTvHits";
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
 * A search of what the house has and of every source in `scope`, for the page and the palette alike: what it found
 * (`useSearchGroups`), who is still asked and who failed. `sources` asks them, so it has to be rendered. While `typing`
 * the last word may be unfinished.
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
  const text = query.trim();
  const [settled] = useDebouncedValue(text, { wait: askAfter });
  const wanted = typing && text.length < askFrom ? "" : text;
  const isPaused = !typing || settled === text;
  const key = JSON.stringify([wanted, origin, token]);
  const [reports, setReports] = useState<Reports>({
    key: "",
    query: "",
    summaries: {},
    carried: false,
  });
  // A word in progress keeps what the last one found, and its sources.
  if (reports.key !== key && (isPaused || !wanted)) {
    // What answered "khru" answers "khruang" too, so typing on never empties what shows.
    const carried = typing && !!reports.query && wanted.startsWith(reports.query);
    setReports({ key, query: wanted, summaries: carried ? reports.summaries : {}, carried });
  }
  const isAsked = reports.query === wanted;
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
  const house = useHouseHits(text);
  const shared = useLiveSourceHits(text);
  const channels = useLiveTvHits(reports.query);
  const things = useHouseThings(query, { typing, enabled: !hasScope(scope) });
  const summaries = useMemo<Record<string, SearchResultSummary>>(
    () => ({
      ...reports.summaries,
      ...(channels ? { "Live TV": channels } : {}),
      "Shared sources": { count: shared.length, hits: shared, loading: false, error: false },
    }),
    [reports.summaries, shared, channels],
  );
  // Only the sources that can return the kind are asked, waited on, or report a problem.
  const inScope = sourceOrder.filter(
    (source) =>
      !!wanted &&
      // A house without a channel list has no Live TV to ask.
      (source !== "Live TV" || !!channels) &&
      (scope.source === "All" || scope.source === source) &&
      canReturn(source, scope.kind),
  );
  const asking = inScope.filter(
    (source) =>
      source !== "Shared sources" && (!isAsked || !summaries[source] || summaries[source].loading),
  );
  const found = useSearchGroups({
    summaries,
    house,
    query: typing ? query : text,
    asked: reports.query,
    scope,
    typing,
    asking,
    frozen,
    carried: (reports.carried || !isAsked) && Object.keys(reports.summaries).length > 0,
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
  const sources = credentials &&
    reports.query && [
      ...providerIds
        .filter((provider) => inScope.includes(providerNames[provider]))
        .map((provider) => (
          <SearchOnlineResults
            key={`${provider}:${reports.query}`}
            {...props}
            provider={provider}
            query={reports.query}
            quality={videoQualityPreference?.quality ?? "auto"}
            onOpenCollection={shell.openProvider}
            onEnqueued={() => {}}
          />
        )),
      ...radioSources
        .filter((source) => inScope.includes(source))
        .map((source) => (
          <SearchRadioResults
            key={`${source}:${reports.query}`}
            {...props}
            source={source}
            query={reports.query}
          />
        )),
    ];
  return {
    ...found,
    things,
    asking,
    /** Every source in scope with what it said, for its problems and for more of it. */
    summaries: inScope.flatMap((source): [string, SearchResultSummary][] => {
      const summary = summaries[source];
      return summary ? [[source, summary]] : [];
    }),
    sources,
  };
}
