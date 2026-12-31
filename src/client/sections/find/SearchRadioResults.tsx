import { aboutStation } from "@/toasts";
import { errorText } from "@/error-text";
import { browserActions } from "@/original-page";
import { useLayoutEffect, useMemo, useRef } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { useSave, type Save } from "@/sections/saved/save";
import { createId } from "../../session/session";
import type { Action } from "../../../shared/protocol";
import {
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
  open: (href: string) => void;
};

function createRadioPlay({
  onCommand,
  start,
  action,
}: {
  onCommand?: (action: Action) => Promise<boolean>;
  start: ReturnType<typeof useSearchAction>["start"];
  action: ReturnType<typeof useSearchAction>["action"];
}) {
  return function play(
    station: RadioStation,
    playNow: boolean,
    on?: PlayOutput[],
    placement?: "next",
  ) {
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
  };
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
  save,
  programmes,
  now,
  title,
  browse,
  canPlay,
  hasCommand,
  busy,
  acts,
}: {
  results: RadioStation[];
  save: Save;
  programmes: Record<string, RadioGuide> | undefined;
  now: number;
  title: RadioSource;
  browse: boolean;
  canPlay: boolean;
  hasCommand: boolean;
  busy: boolean;
  acts: { current: RadioActs };
}): SearchHit[] {
  if (!results.length) return emptyHits;
  return results.map((station) => {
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
        save({ kind: "station", item: station }),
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
  save,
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
  save: Save;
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
        save,
        programmes,
        now,
        title: source,
        browse: false,
        canPlay,
        hasCommand,
        busy,
        acts,
      }),
    [results, save, programmes, now, source, canPlay, hasCommand, busy],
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
  save,
  saveError,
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
  save: Save;
  saveError: string;
  actions: ReturnType<typeof useSearchAction>;
}): Partial<Record<RadioSource, SearchResultSummary>> {
  const navigation = useDetailNavigation();
  const credentials = useMemo(() => ({ origin, token }), [origin, token]);
  const programmes = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: enabled && connected && active && (wantAvoid || wantPlaylists),
    refetchInterval: 60_000,
  });
  const guides = useMemo(() => Object.values(programmes.data ?? {}), [programmes.data]);
  const now = useRadioBoundaryClock(guides);
  const play = createRadioPlay({
    onCommand,
    start: actions.start,
    action: actions.action,
  });
  const acts = useRef<RadioActs>({ play, open: navigation.open });
  useLayoutEffect(() => {
    acts.current = { play, open: navigation.open };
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
    save,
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
  const save = useSave(props);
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
  const play = createRadioPlay({
    onCommand: props.onCommand,
    start,
    action,
  });
  const acts = useRef<RadioActs>({ play, open: navigation.open });
  useLayoutEffect(() => {
    acts.current = { play, open: navigation.open };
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
        save,
        programmes: programmes.data,
        now,
        title,
        browse: !!props.browse,
        canPlay: props.canPlay,
        hasCommand,
        busy,
        acts,
      }),
    [results, save, programmes.data, now, title, props.browse, props.canPlay, hasCommand, busy],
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
