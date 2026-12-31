import { aboutStation } from "@/toasts";
import { errorText } from "@/error-text";
import { browserActions } from "@/original-page";
import { useLayoutEffect, useMemo, useRef } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import {
  avoidRadioPlaylistId,
  radioNow,
  radioNext,
  radioMatches,
  radioShowLabels,
  type RadioGuide,
  type RadioStation,
} from "../../../shared/radio";
import { radioFavoritesListQuery, radioProgrammesQuery, radioSearchQuery } from "@/api/radio";
import { useRadioBoundaryClock } from "@/radio-clock";
import { useRemovals } from "@/sections/saved/removals";
import { createId } from "../../session/session";
import type { Action } from "../../../shared/protocol";
import {
  readSearch,
  useSearchAction,
  type SearchPlaybackProps,
  type SearchHit,
  type SearchResultSummary,
} from "./SearchOnlineResults";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";

export type RadioSource = "avoid radio" | "Radio playlists" | "Radio directory";
const emptyHits: SearchHit[] = [];
const emptyStations: RadioStation[] = [];

type RadioActs = {
  play: (station: RadioStation, playNow: boolean, on?: PlayOutput[], placement?: "next") => void;
  save: (station: RadioStation, saved: boolean) => void;
  open: (href: string) => void;
};

function createRadioCommands({
  client,
  credentials,
  removals,
  onCommand,
  start,
  action,
}: {
  client: QueryClient;
  credentials: Pick<SearchPlaybackProps, "origin" | "token">;
  removals: ReturnType<typeof useRemovals>;
  onCommand?: (action: Action) => Promise<boolean>;
  start: ReturnType<typeof useSearchAction>["start"];
  action: ReturnType<typeof useSearchAction>["action"];
}) {
  function play(station: RadioStation, playNow: boolean, on?: PlayOutput[], placement?: "next") {
    const how = {
      playNow,
      ...(on ? { outputs: on } : {}),
      ...(placement ? { placement } : {}),
    };
    const about = aboutStation(station);
    const send = async () =>
      (await onCommand?.(
        station.sourceId
          ? { type: "enqueueRadio", stationId: station.id, entryId: createId(), ...how }
          : {
              type: "enqueue",
              entry: { id: createId(), title: station.name, source: station.url, kind: "radio" },
              ...how,
            },
      )) ?? false;
    if (playNow)
      void start(`${station.id} ${playOnQuery(on)}`, { what: "Couldn't play", about }, send);
    else void action({ what: "Couldn't queue", about }, send);
  }
  function save(station: RadioStation, saved: boolean) {
    const about = aboutStation(station);
    void action({ what: saved ? "Couldn't remove" : "Couldn't save", about }, async (signal) => {
      if (saved) return removals.fromFavorites({ kind: "radio", item: station });
      await readSearch(credentials, "/api/radio/favorites", signal, {
        method: "POST",
        body: JSON.stringify({ station }),
      });
      if (!signal.aborted) await client.invalidateQueries({ queryKey: ["radio", "favorites"] });
    });
  }
  return { play, save };
}

function filterRadioStations({
  directory,
  avoid,
  stations,
  favorites,
  query,
  programmes,
  now,
}: {
  directory: boolean;
  avoid: boolean;
  stations: RadioStation[];
  favorites: RadioStation[] | null;
  query: string;
  programmes: Record<string, RadioGuide> | undefined;
  now: number;
}) {
  const matches = (station: RadioStation) =>
    !!station.sourceId && station.sourceId !== avoidRadioPlaylistId;
  const stationIds = new Set(stations.map((station) => station.id));
  return (
    directory || avoid
      ? stations
      : [
          ...stations,
          ...(favorites ?? []).filter((station) => matches(station) && !stationIds.has(station.id)),
        ]
  ).filter((station) =>
    radioMatches(station, query, radioNow(programmes?.[station.id], station.id, now)),
  );
}

function buildRadioHits({
  results,
  favoriteIds,
  programmes,
  now,
  title,
  browse,
  canPlay,
  hasCommand,
  busy,
  connected,
  acts,
}: {
  results: RadioStation[];
  favoriteIds: Set<string> | null;
  programmes: Record<string, RadioGuide> | undefined;
  now: number;
  title: RadioSource;
  browse: boolean;
  canPlay: boolean;
  hasCommand: boolean;
  busy: boolean;
  connected: boolean;
  acts: { current: RadioActs };
}): SearchHit[] {
  if (!results.length) return emptyHits;
  return results.map((station) => {
    const saved = !!favoriteIds?.has(station.id);
    const value = programmes?.[station.id];
    const programme = radioNow(value, station.id, now);
    const next = radioNext(value, now);
    // A row says what it plays: the show and its categories, else the station's tags and group; the next show has a line of its own.
    return {
      id: `${title}:${station.id}`,
      source: title,
      radio: {
        id: station.id,
        title: station.name,
        url: station.url,
        tags: station.tags,
        categories: radioShowLabels(programme),
        host: programme?.artist,
        group: station.groupTitle,
        next: next && { start: next.start, title: next.title },
      },
      title: station.name,
      meta: [
        ...new Set(
          [
            ...(programme
              ? [programme.title, ...radioShowLabels(programme)]
              : [...(station.tags ?? []), station.groupTitle]),
            title,
          ].filter(Boolean),
        ),
      ].join(" · "),
      description: programme?.description,
      kind: "Radio",
      live: true,
      thumbnail: programme?.artworkUrl ?? station.logoUrl,
      images: programme?.images,
      primary: browse
        ? {
            label: "Open",
            href: itemLocation("radio", station.id),
            run: () => acts.current.open(itemLocation("radio", station.id)),
          }
        : {
            label: "Play",
            disabled: !canPlay || !hasCommand,
            run: () => acts.current.play(station, true),
          },
      actions: [
        ...(browse
          ? []
          : [
              {
                label: "Details",
                run: () => acts.current.open(itemLocation("radio", station.id)),
              },
            ]),
        {
          label: "Play",
          disabled: !canPlay || !hasCommand,
          run: () => acts.current.play(station, true),
        },
        {
          label: "Play on",
          disabled: !canPlay || busy || !hasCommand,
          soundOnly: true,
          playOn: (on: PlayOutput[]) => acts.current.play(station, true, on),
        },
        {
          label: "Play next",
          disabled: busy || !hasCommand,
          run: () => acts.current.play(station, false, undefined, "next"),
        },
        {
          label: "Queue",
          disabled: busy || !hasCommand,
          run: () => acts.current.play(station, false),
        },
        ...browserActions(station.homepage),
        {
          label: saved ? "Saved" : "Save",
          pressed: saved,
          disabled: !connected || busy || favoriteIds === null,
          run: () => acts.current.save(station, saved),
        },
      ],
    };
  });
}

function useRadioSearchSource({
  source,
  query,
  enabled,
  carried,
  credentials,
  connected,
  canPlay,
  hasCommand,
  busy,
  favorites,
  favoriteIds,
  saveError,
  programmes,
  now,
  acts,
}: {
  source: RadioSource;
  query: string;
  enabled: boolean;
  carried: boolean;
  credentials: Pick<SearchPlaybackProps, "origin" | "token">;
  connected: boolean;
  canPlay: boolean;
  hasCommand: boolean;
  busy: boolean;
  favorites: RadioStation[] | null;
  favoriteIds: Set<string> | null;
  saveError: string;
  programmes: Record<string, RadioGuide> | undefined;
  now: number;
  acts: { current: RadioActs };
}): SearchResultSummary | undefined {
  const client = useQueryClient();
  const directory = source === "Radio directory",
    avoid = source === "avoid radio";
  const options = radioSearchQuery(credentials, source, query);
  const search = useQuery({
    ...options,
    enabled: enabled && connected,
    placeholderData: carried ? keepPreviousData : undefined,
    refetchOnMount: true,
  });
  const stations = enabled ? (search.data?.stations ?? emptyStations) : emptyStations;
  const loading =
    enabled && connected && (search.isPending || (search.isPlaceholderData && search.isFetching));
  const error = enabled
    ? search.error
      ? errorText(search.error)
      : (search.data?.error ?? "")
    : "";
  const results = useMemo(
    () =>
      enabled
        ? filterRadioStations({ directory, avoid, stations, favorites, query, programmes, now })
        : emptyStations,
    [enabled, directory, avoid, stations, favorites, query, programmes, now],
  );
  const hits = useMemo(
    () =>
      buildRadioHits({
        results,
        favoriteIds,
        programmes,
        now,
        title: source,
        browse: false,
        canPlay,
        hasCommand,
        busy,
        connected,
        acts,
      }),
    [results, favoriteIds, programmes, now, source, canPlay, hasCommand, busy, connected],
  );
  const retryRef = useRef(async () => {});
  useLayoutEffect(() => {
    retryRef.current = async () => {
      await client.invalidateQueries({
        queryKey: options.queryKey,
        exact: true,
        refetchType: "none",
      });
      await client
        .fetchQuery({ ...radioSearchQuery(credentials, source, query, avoid), staleTime: 0 })
        .catch(() => {});
    };
  });
  return useMemo<SearchResultSummary | undefined>(() => {
    if (!enabled || (!connected && !search.data)) return undefined;
    if (loading && !hits.length && !error && !saveError) return undefined;
    return {
      count: results.length,
      loading,
      error: !!error,
      errorMessage: error,
      retry: () => void retryRef.current(),
      warning: saveError || undefined,
      hits,
    };
  }, [enabled, connected, search.data, results.length, hits, loading, error, saveError]);
}

/**
 * All three radio search sources for `useSearch`, sharing one programmes read, boundary clock, favorites set, and
 * action state instead of mounting three separate components.
 */
export function useRadioSearchSources({
  query,
  enabled,
  carried,
  wantAvoid,
  wantPlaylists,
  wantDirectory,
  origin,
  token,
  connected,
  canPlay,
  active,
  onCommand,
  favorites,
  favoriteIds,
  saveError,
  removals,
  actions,
}: {
  query: string;
  enabled: boolean;
  carried: boolean;
  wantAvoid: boolean;
  wantPlaylists: boolean;
  wantDirectory: boolean;
  origin: string;
  token: string;
  connected: boolean;
  canPlay: boolean;
  active: boolean;
  onCommand?: (action: Action) => Promise<boolean>;
  favorites: RadioStation[] | null;
  favoriteIds: Set<string> | null;
  saveError: string;
  removals: ReturnType<typeof useRemovals>;
  actions: ReturnType<typeof useSearchAction>;
}): Partial<Record<RadioSource, SearchResultSummary>> {
  const client = useQueryClient();
  const navigation = useDetailNavigation();
  const credentials = useMemo(() => ({ origin, token }), [origin, token]);
  const programmes = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: enabled && connected && active && (wantAvoid || wantPlaylists),
    refetchInterval: 60_000,
  });
  const guides = useMemo(() => Object.values(programmes.data ?? {}), [programmes.data]);
  const now = useRadioBoundaryClock(guides);
  const { play, save } = createRadioCommands({
    client,
    credentials,
    removals,
    onCommand,
    start: actions.start,
    action: actions.action,
  });
  const acts = useRef<RadioActs>({ play, save, open: navigation.open });
  useLayoutEffect(() => {
    acts.current = { play, save, open: navigation.open };
  });
  const shared = {
    query,
    carried,
    credentials,
    connected,
    canPlay,
    hasCommand: !!onCommand,
    busy: actions.busy,
    favorites,
    favoriteIds,
    saveError,
    programmes: programmes.data,
    now,
    acts,
  };
  const avoidSummary = useRadioSearchSource({
    ...shared,
    source: "avoid radio",
    enabled: enabled && wantAvoid,
  });
  const playlistsSummary = useRadioSearchSource({
    ...shared,
    source: "Radio playlists",
    enabled: enabled && wantPlaylists,
  });
  const directorySummary = useRadioSearchSource({
    ...shared,
    source: "Radio directory",
    enabled: enabled && wantDirectory,
  });
  return useMemo(
    () => ({
      ...(avoidSummary ? { "avoid radio": avoidSummary } : {}),
      ...(playlistsSummary ? { "Radio playlists": playlistsSummary } : {}),
      ...(directorySummary ? { "Radio directory": directorySummary } : {}),
    }),
    [avoidSummary, playlistsSummary, directorySummary],
  );
}

type Props = SearchPlaybackProps & {
  query: string;
  retry?: number;
  browse?: boolean;
  source: RadioSource;
};
export function SearchRadioResults(props: Props) {
  return (
    <RadioResults
      key={JSON.stringify([props.origin, props.token, props.source, props.query])}
      {...props}
    />
  );
}
function RadioResults(props: Props) {
  const client = useQueryClient();
  const navigation = useDetailNavigation();
  const { busy, action, start } = useSearchAction(props);
  const removals = useRemovals(props);
  const title = props.source;
  const directory = title === "Radio directory",
    avoid = title === "avoid radio";
  const programmes = useQuery({
    ...radioProgrammesQuery(props),
    enabled: props.connected && props.active && !directory,
    refetchInterval: 60_000,
  });
  const now = useRadioBoundaryClock(Object.values(programmes.data ?? {}));
  const options = radioSearchQuery(props, title, props.query);
  const search = useQuery({
    ...options,
    enabled: props.connected,
    refetchOnMount: props.retry ? "always" : true,
  });
  const kept = useQuery({
    ...radioFavoritesListQuery(props),
    enabled: props.connected,
    retry: false,
  });
  const stations = useMemo(() => search.data?.stations ?? [], [search.data?.stations]);
  const favorites = useMemo(
    () => (kept.error ? null : (kept.data?.favorites ?? null)),
    [kept.error, kept.data?.favorites],
  );
  const favoriteIds = useMemo(
    () => (favorites ? new Set(favorites.map((item) => item.id)) : null),
    [favorites],
  );
  const loading = props.connected && search.isPending;
  const error = search.error ? errorText(search.error) : (search.data?.error ?? "");
  const saveError = kept.error ? errorText(kept.error) : "";

  async function retry() {
    await client.invalidateQueries({
      queryKey: options.queryKey,
      exact: true,
      refetchType: "none",
    });
    await client
      .fetchQuery({ ...radioSearchQuery(props, title, props.query, avoid), staleTime: 0 })
      .catch(() => {});
  }
  const { play, save } = createRadioCommands({
    client,
    credentials: props,
    removals,
    onCommand: props.onCommand,
    start,
    action,
  });
  const acts = useRef<RadioActs>({ play, save, open: navigation.open });
  useLayoutEffect(() => {
    acts.current = { play, save, open: navigation.open };
  });
  const results = useMemo(
    () =>
      filterRadioStations({
        directory,
        avoid,
        stations,
        favorites,
        query: props.query,
        programmes: programmes.data,
        now,
      }),
    [directory, avoid, stations, favorites, props.query, programmes.data, now],
  );
  const hasCommand = !!props.onCommand;
  const hits = useMemo(
    () =>
      buildRadioHits({
        results,
        favoriteIds,
        programmes: programmes.data,
        now,
        title,
        browse: !!props.browse,
        canPlay: props.canPlay,
        hasCommand,
        busy,
        connected: props.connected,
        acts,
      }),
    [
      results,
      favoriteIds,
      programmes.data,
      now,
      title,
      props.browse,
      props.canPlay,
      hasCommand,
      busy,
      props.connected,
    ],
  );
  useLayoutEffect(() => {
    props.onResults?.(title, {
      count: results.length,
      loading,
      error: !!error,
      errorMessage: error,
      retry: () => void retry(),
      warning: saveError || undefined,
      hits,
    });
  }, [title, results.length, hits, loading, error, saveError, props.onResults]);
  return null;
}
