import { useDeferredValue, useMemo, useState } from "react";
import { askAfter, askFrom, canReturn, houseSource } from "@/search";
import { hasScope, type SearchScope } from "@/search-palette";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useSessionGate } from "@/session/session-context";
import { useShell } from "@/sections/shell/shell-context";
import { providerNames, type ProviderId } from "../../../shared/providers";
import { pressPlays } from "./search-hits";
import { sourceOrder, useSearchGroups, type GroupId } from "./search-groups";
import {
  useOnlineSearchSource,
  useSearchAction,
  type SearchHit,
  type SearchResultSummary,
} from "./SearchOnlineResults";
import { useRadioSearchSources } from "./SearchRadioResults";
import { useHouseHits } from "./useHouseHits";
import { useHouseThings } from "./useHouseThings";
import { useLiveTvHits } from "./useLiveTvHits";
import { useLiveSourceHits } from "./useLiveSourceHits";

const emptyHits: SearchHit[] = [];
// Reuse wrapped hits when a source reports the same array, keeping search's WeakMap caches warm.
const pressedLists = new WeakMap<SearchHit[], SearchHit[]>();
function pressList(hits?: SearchHit[]) {
  if (!hits) return undefined;
  if (!hits.length) return emptyHits;
  const cached = pressedLists.get(hits);
  if (cached) return cached;
  const pressed = hits.map(pressPlays);
  pressedLists.set(hits, pressed);
  return pressed;
}
function withPressedHits(summary: SearchResultSummary | undefined) {
  if (!summary) return undefined;
  const hits = pressList(summary.hits);
  return hits === summary.hits ? summary : { ...summary, hits };
}

type Asked = {
  key: string;
  query: string;
  /** The hits of a shorter text stand in for sources that haven't answered this one. */
  carried: boolean;
};

/**
 * A search of what the house has and of every source in `scope`, for the page and the palette alike: what it found
 * (`useSearchGroups`), who is still asked and who failed. While `typing` the last word may be unfinished.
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
  // As typed: the space between two words is a letter like any other, or slow typists would ask at each word.
  const [settled] = useDebouncedValue(query, { wait: askAfter });
  const wanted = typing && text.length < askFrom ? "" : text;
  const isPaused = !typing || settled === query;
  const key = JSON.stringify([wanted, origin, token]);
  const [askedState, setAskedState] = useState<Asked>({
    key: "",
    query: "",
    carried: false,
  });
  // A word in progress keeps what the last one found, and its sources.
  if (askedState.key !== key && (isPaused || !wanted)) {
    // What answered "khru" answers "khruang" too, so typing on never empties what shows.
    const carried = typing && !!askedState.query && wanted.startsWith(askedState.query);
    setAskedState({ key, query: wanted, carried });
  }
  const isAsked = askedState.query === wanted;
  const { hits: house, isReading, catalogs } = useHouseHits(text);
  const shared = useLiveSourceHits(text);
  const channels = useLiveTvHits(askedState.query);
  const things = useHouseThings(query, { typing, enabled: !hasScope(scope) });
  // Only the sources that can return the kind are asked, waited on, or report a problem.
  const inScope = sourceOrder.filter(
    (source) =>
      !!wanted &&
      // A house without a channel list has no Live TV to ask.
      (source !== "Live TV" || !!channels) &&
      (scope.source === "All" || scope.source === source) &&
      canReturn(source, scope.kind),
  );
  const last = askedState.query;
  // A browser reads about six things at a time, so what the house has is read a moment before the sources are asked.
  const isTheirTurn = useDeferredValue(last, "") === last;
  const wantedNow = new Set(last && isTheirTurn ? inScope : []);
  // While the connection is gone nobody is asked, and what was found stays.
  const remoteEnabled = !!last && isTheirTurn;
  const actions = useSearchAction({ origin, token, connected });
  const quality = videoQualityPreference?.quality ?? "auto";
  const onlineBase = {
    query: last,
    carried: askedState.carried,
    origin,
    token,
    connected,
    canPlay: shell.available,
    active,
    quality,
    onCommand: run,
    onOpenCollection: shell.openProvider,
    catalogs,
    actions,
  };
  const want = (provider: ProviderId) => remoteEnabled && wantedNow.has(providerNames[provider]);
  // A browser reads about six at a time from Core, and Core about a dozen from the sources, for everybody. So whoever
  // can have the best match stands first (`canOutrank`, all quick), with YouTube, which takes a second; Radio archives
  // takes two and waits for nobody but itself.
  const spotify = useOnlineSearchSource({
    ...onlineBase,
    provider: "spotify",
    enabled: want("spotify"),
  });
  const streamingcommunity = useOnlineSearchSource({
    ...onlineBase,
    provider: "streamingcommunity",
    enabled: want("streamingcommunity"),
  });
  const movies123 = useOnlineSearchSource({
    ...onlineBase,
    provider: "movies123",
    enabled: want("movies123"),
  });
  const youtube = useOnlineSearchSource({
    ...onlineBase,
    provider: "youtube",
    enabled: want("youtube"),
  });
  const animesaturn = useOnlineSearchSource({
    ...onlineBase,
    provider: "animesaturn",
    enabled: want("animesaturn"),
  });
  const animeunity = useOnlineSearchSource({
    ...onlineBase,
    provider: "animeunity",
    enabled: want("animeunity"),
  });
  const raiplay = useOnlineSearchSource({
    ...onlineBase,
    provider: "raiplay",
    enabled: want("raiplay"),
  });
  const bandcamp = useOnlineSearchSource({
    ...onlineBase,
    provider: "bandcamp",
    enabled: want("bandcamp"),
  });
  const soundcloud = useOnlineSearchSource({
    ...onlineBase,
    provider: "soundcloud",
    enabled: want("soundcloud"),
  });
  const mixcloud = useOnlineSearchSource({
    ...onlineBase,
    provider: "mixcloud",
    enabled: want("mixcloud"),
  });
  const twitch = useOnlineSearchSource({
    ...onlineBase,
    provider: "twitch",
    enabled: want("twitch"),
  });
  const archives = useOnlineSearchSource({
    ...onlineBase,
    provider: "archives",
    enabled: want("archives"),
  });
  const radio = useRadioSearchSources({
    query: last,
    enabled: remoteEnabled,
    carried: askedState.carried,
    wantAvoid: wantedNow.has("avoid radio"),
    wantPlaylists: wantedNow.has("Radio playlists"),
    wantDirectory: wantedNow.has("Radio directory"),
    origin,
    token,
    connected,
    canPlay: shell.available,
    active,
    onCommand: run,
    favorites: catalogs.radioFavorites,
    favoriteIds: catalogs.radioFavoriteIds,
    saveError: catalogs.radioSaveError,
    removals: catalogs.removals,
    actions,
  });
  const remoteSummaries = useMemo<Record<string, SearchResultSummary>>(() => {
    const entries: [string, SearchResultSummary | undefined][] = [
      [providerNames.spotify, withPressedHits(spotify)],
      [providerNames.streamingcommunity, withPressedHits(streamingcommunity)],
      [providerNames.movies123, withPressedHits(movies123)],
      [providerNames.youtube, withPressedHits(youtube)],
      [providerNames.animesaturn, withPressedHits(animesaturn)],
      [providerNames.animeunity, withPressedHits(animeunity)],
      [providerNames.raiplay, withPressedHits(raiplay)],
      [providerNames.bandcamp, withPressedHits(bandcamp)],
      [providerNames.soundcloud, withPressedHits(soundcloud)],
      [providerNames.mixcloud, withPressedHits(mixcloud)],
      [providerNames.twitch, withPressedHits(twitch)],
      [providerNames.archives, withPressedHits(archives)],
      ["avoid radio", withPressedHits(radio["avoid radio"])],
      ["Radio playlists", withPressedHits(radio["Radio playlists"])],
      ["Radio directory", withPressedHits(radio["Radio directory"])],
    ];
    const next: Record<string, SearchResultSummary> = {};
    for (const [source, summary] of entries) {
      if (summary) next[source] = summary;
    }
    return next;
  }, [
    spotify,
    streamingcommunity,
    movies123,
    youtube,
    animesaturn,
    animeunity,
    raiplay,
    bandcamp,
    soundcloud,
    mixcloud,
    twitch,
    archives,
    radio,
  ]);
  const summaries = useMemo<Record<string, SearchResultSummary>>(
    () => ({
      ...remoteSummaries,
      ...(channels ? { "Live TV": channels } : {}),
      "Shared sources": { count: shared.length, hits: shared, loading: false, error: false },
    }),
    [remoteSummaries, shared, channels],
  );
  const asking = inScope.filter(
    (source) =>
      source !== "Shared sources" && (!isAsked || !summaries[source] || summaries[source].loading),
  );
  const found = useSearchGroups({
    summaries,
    house,
    query: typing ? query : text,
    // Offline nobody is asked, so no time to answer passes.
    asked: connected ? askedState.query : "",
    scope,
    typing,
    asking: isReading ? [houseSource, ...asking] : asking,
    frozen,
    carried: (askedState.carried || !isAsked) && Object.keys(remoteSummaries).length > 0,
    limit,
  });
  return {
    ...found,
    things,
    asking,
    /** Every source in scope with what it said, for its problems and for more of it. */
    summaries: inScope.flatMap((source): [string, SearchResultSummary][] => {
      const summary = summaries[source];
      return summary ? [[source, summary]] : [];
    }),
  };
}
