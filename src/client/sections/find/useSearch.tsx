import { useDebouncedValue } from "@tanstack/react-pacer";
import { useDeferredValue, useMemo, useState } from "react";

import { unpaired } from "@/api/client";
import { askAfter, askFrom } from "@/search";
import { canReturn, houseSource } from "@/search-route";
import { hasScope, type SearchScope } from "@/search-scope";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import { providerNames, type ProviderId } from "../../../shared/providers";
import { sourceOrder, useSearchGroups, type GroupId } from "./search-groups";
import { pressPlays } from "./search-hits";
import {
  useOnlineSearchSource,
  useSearchAction,
  type SearchHit,
  type SearchResultSummary,
} from "./SearchOnlineResults";
import { useRadioSearchSources } from "./SearchRadioResults";
import { useHouseHits } from "./useHouseHits";
import { useHouseThings } from "./useHouseThings";
import { useLiveSourceHits } from "./useLiveSourceHits";
import { useLiveTvHits } from "./useLiveTvHits";

const emptyHits: SearchHit[] = [];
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
  carried: boolean;
};

function useAsked(
  query: string,
  typing: boolean,
  origin: string,
  token: string
) {
  const text = query.trim();
  const [settled] = useDebouncedValue(query, { wait: askAfter });
  const wanted = typing && text.length < askFrom ? "" : text;
  const isPaused = !typing || settled === query;
  const key = JSON.stringify([wanted, origin, token]);
  const [asked, setAsked] = useState<Asked>({
    key: "",
    query: "",
    carried: false,
  });
  if (asked.key !== key && (isPaused || !wanted)) {
    const carried = typing && !!asked.query && wanted.startsWith(asked.query);
    setAsked({ key, query: wanted, carried });
  }
  return { asked, wanted };
}

const sourcesIn = (scope: SearchScope, hasChannels: boolean) =>
  sourceOrder.filter(
    (source) =>
      (source !== "Live TV" || hasChannels) &&
      (scope.source === "All" || scope.source === source) &&
      canReturn(source, scope.kind)
  );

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
  active?: boolean;
  frozen?: boolean;
  limit?: (group: GroupId) => number;
}) {
  const shell = useShell();
  const { connected, credentials, run, videoQualityPreference } =
    useSessionGate();
  const { origin, token } = credentials ?? unpaired;
  const text = query.trim();
  const { asked, wanted } = useAsked(query, typing, origin, token);
  const isAsked = asked.query === wanted;
  const { hits: house, isReading, catalogs } = useHouseHits(text);
  const shared = useLiveSourceHits(text);
  const channels = useLiveTvHits(asked.query);
  const things = useHouseThings(query, { typing, enabled: !hasScope(scope) });
  const inScope = wanted ? sourcesIn(scope, !!channels) : [];
  const last = asked.query;
  const isTheirTurn = useDeferredValue(last, "") === last;
  const wantedNow = new Set(last && isTheirTurn ? inScope : []);
  const remoteEnabled = !!last && isTheirTurn;
  const actions = useSearchAction({ origin, token, connected });
  const quality = videoQualityPreference?.quality ?? "auto";
  const onlineBase = {
    query: last,
    carried: asked.carried,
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
  const want = (provider: ProviderId) =>
    remoteEnabled && wantedNow.has(providerNames[provider]);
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
    carried: asked.carried,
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
    save: catalogs.save,
    saveError: catalogs.radioSaveError,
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
      "Shared sources": {
        count: shared.length,
        hits: shared,
        loading: false,
        error: false,
      },
    }),
    [remoteSummaries, shared, channels]
  );
  const asking = inScope.filter(
    (source) =>
      source !== "Shared sources" &&
      (!isAsked || !summaries[source] || summaries[source].loading)
  );
  const found = useSearchGroups({
    summaries,
    house,
    query: typing ? query : text,
    asked: connected ? last : "",
    scope,
    typing,
    asking: isReading ? [houseSource, ...asking] : asking,
    frozen,
    carried:
      (asked.carried || !isAsked) && Object.keys(remoteSummaries).length > 0,
    limit,
  });
  return {
    ...found,
    things,
    asking,
    summaries: inScope.flatMap((source): [string, SearchResultSummary][] => {
      const summary = summaries[source];
      return summary ? [[source, summary]] : [];
    }),
  };
}
