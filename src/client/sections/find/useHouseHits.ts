import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";

import { apiSend, unpaired } from "@/api/client";
import { forLaterQuery, loadForLater } from "@/api/for-later";
import { useHidden } from "@/api/hidden";
import { identifiedSongsQuery } from "@/api/identified-songs";
import { playlistsQuery } from "@/api/playlists";
import { historySearchQuery } from "@/api/progress";
import { providerFavoritesQuery, providerPageQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { hasOnlySound } from "@/art-shape";
import { FROM_START, usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import {
  collectionLocation,
  itemLocation,
  queueItemLocation,
  useDetailNavigation,
} from "@/detail-navigation";
import { errorText } from "@/error-text";
import { ignore } from "@/ignore";
import { useLatest } from "@/latest";
import { mediaCaption, metaLine } from "@/media-caption";
import { browserActions, queuePageUrl } from "@/original-page";
import { savedSourceLabel } from "@/saved-source";
import { searchLocation } from "@/search-route";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useRemovals } from "@/sections/saved/removals";
import { useSave } from "@/sections/saved/save";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { sourceLabel } from "@/source-label";
import { failed } from "@/toasts";

import type { ForLaterItem } from "../../../shared/for-later";
import type { IdentifiedSong } from "../../../shared/identified-song";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import type {
  PlaylistLoadMode,
  SavedPlaylistSummary,
} from "../../../shared/playlists";
import {
  providerForUrl,
  providerNames,
  type ProviderItem,
} from "../../../shared/providers";
import { queueCursorIndex } from "../../../shared/queue";
import type { RadioStation } from "../../../shared/radio";
import { continueFrom, type HistoryItem } from "../../../shared/viewing";
import { identityOf } from "../../search";
import { collectionLabel } from "./collection-label";
import { pressPlays, watchedChannel } from "./search-hits";
import type { SearchHit, SharedOnlineCatalogs } from "./SearchOnlineResults";

const pause = 120;

type Ways = {
  verb: "Play" | "Play all" | "Continue";
  disabled: boolean;
  soundOnly?: boolean;
  play: (on?: PlayOutput[]) => void;
  queue?: (placement?: "next") => void;
};
const waysToPlay = ({
  verb,
  disabled,
  soundOnly,
  play,
  queue,
}: Ways): MenuAction[] => [
  { label: verb, disabled, run: () => play() },
  { label: "Play on", disabled, soundOnly, playOn: play },
  ...(queue
    ? [
        { label: "Play next", disabled, run: () => queue("next") },
        {
          label: verb === "Play all" ? "Queue all" : "Queue",
          disabled,
          run: () => queue(),
        },
      ]
    : []),
];

const byline = (...parts: (string | undefined)[]) =>
  parts.filter(Boolean).join(" · ");

type Held = Partial<SearchHit> &
  Pick<SearchHit, "id" | "source" | "title" | "actions">;
const heldHit = (hit: Held): SearchHit => ({
  kind: hasOnlySound(hit.source) ? "Music" : "Video",
  meta: "",
  primary: { label: "Details", run: ignore },
  ...hit,
  held: true,
});

function useActs() {
  const { connected, credentials, state, run, queue } = useSessionGate();
  const shell = useShell();
  const details = useDetailNavigation();
  const navigate = useNavigate();
  const { play } = usePlayOn();
  const api = credentials ?? unpaired;
  const removals = useRemovals(api);
  const { isHidden, hide } = useHidden(api, connected);
  const now = {
    shell,
    state,
    run,
    queue,
    play,
    details,
    navigate,
    removals,
    api,
    hide,
  };
  const latest = useLatest(now);
  return {
    ...now,
    latest,
    connected,
    isHidden,
    canPlay: connected && shell.available,
  };
}
type Latest = ReturnType<typeof useActs>["latest"];

const attempt = (what: string, work: () => Promise<unknown>) =>
  void work().catch((reason: unknown) => failed(what, reason));
const opens = (latest: Latest, href: string) => ({
  label: "Details",
  href,
  run: () => latest.current.details.open(href),
});

function fromHistory(
  item: HistoryItem,
  latest: Latest,
  canPlay: boolean,
  isInContinue = false
): SearchHit {
  const { title, lead, subtitle } = mediaCaption(item);
  const isLeft =
    !item.watched && item.position >= (isInContinue ? 1 : continueFrom);
  return heldHit({
    id: `played:${item.mediaId}`,
    source: item.sourceLabel ?? "",
    title,
    isEpisode: !!lead,
    url: item.url,
    meta: byline(lead, subtitle),
    creator: item.creator,
    context: item.collection,
    duration: item.duration,
    position: isLeft ? item.position : undefined,
    thumbnail: item.thumbnail,
    images: item.images,
    primary: opens(latest, itemLocation("history", item.mediaId)),
    actions: [
      ...waysToPlay({
        verb: isLeft ? "Continue" : "Play",
        disabled: !canPlay || !(item.playable || item.queueEntryId),
        soundOnly: hasOnlySound(item.sourceLabel),
        play: (on) =>
          void latest.current.play(
            (where) =>
              latest.current.shell.playHistory(item, {
                fromStart: !isLeft,
                on: where,
              }),
            on
          ),
        queue: (placement) =>
          attempt("Couldn't queue", () =>
            latest.current.queue(() =>
              apiSend(
                latest.current.api,
                `/api/progress/${encodeURIComponent(item.mediaId)}/queue`,
                { profileId: latest.current.state?.activeProfile.id, placement }
              )
            )
          ),
      }),
      ...(isLeft
        ? [
            {
              label: FROM_START,
              disabled: !canPlay || !item.playable,
              run: () =>
                void latest.current.play((on) =>
                  latest.current.shell.playHistory(item, {
                    fromStart: true,
                    on,
                  })
                ),
            },
          ]
        : []),
      ...browserActions(item.url),
    ],
  });
}

export function useHistoryHits(items: HistoryItem[] | undefined) {
  const { latest, canPlay } = useActs();
  return useMemo(
    () =>
      (items ?? []).map((item) => {
        const hit = fromHistory(item, latest, canPlay, true);
        const [first] = hit.actions;
        if (!first?.run) return hit;
        return {
          ...hit,
          primary: {
            label: first.label,
            run: first.run,
            disabled: first.disabled,
          },
          actions: [...hit.actions, hit.primary],
        };
      }),
    [items, latest, canPlay]
  );
}

export type HouseSearchCatalogs = SharedOnlineCatalogs & {
  radioFavorites: RadioStation[] | null;
  radioSaveError: string;
};

function useHeld(asked: string) {
  const { connected, credentials } = useSessionGate();
  const api = credentials ?? unpaired;
  const [settled] = useDebouncedValue(asked, { wait: pause });
  const isAsked = connected && !!credentials && !!asked;
  const held = { enabled: isAsked };
  const later = useQuery({ ...forLaterQuery(api), ...held, retry: false });
  const pages = useQuery({
    ...providerFavoritesQuery(api),
    ...held,
    retry: false,
  });
  const stations = useQuery({
    ...radioFavoritesListQuery(api),
    ...held,
    retry: false,
  });
  const lists = useQuery({ ...playlistsQuery(api), ...held });
  const songs = useQuery({ ...identifiedSongsQuery(api), ...held });
  const history = useQuery({
    ...historySearchQuery(api, settled),
    enabled: isAsked && !!settled,
    placeholderData: keepPreviousData,
  });
  const reads = [later, pages, stations, lists, songs, history];
  return {
    later: later.data?.items,
    kept: pages.data?.favorites,
    stations: stations.data?.favorites,
    radioFavorites: stations.error ? null : (stations.data?.favorites ?? null),
    radioSaveError: stations.error ? errorText(stations.error) : "",
    lists: lists.data?.playlists,
    songs: songs.data?.items,
    played: history.data?.items,
    settled,
    isAsked,
    isReading:
      isAsked &&
      (settled !== asked ||
        history.isPlaceholderData ||
        reads.some((read) => read.isLoading)),
  };
}

const pageOf = <Item extends { url?: string }>(item: Item) => {
  const url = item.url ?? "";
  return { ...item, url, provider: providerForUrl(url) ?? "" };
};

export function useHouseHits(query: string): {
  hits: SearchHit[];
  isReading: boolean;
  catalogs: HouseSearchCatalogs;
} {
  const { latest, api, state, connected, isHidden, hide, canPlay } = useActs();
  const homeVerb = useHomeVerb();
  const asked = query.trim();
  const {
    later,
    kept,
    stations,
    radioFavorites,
    radioSaveError,
    lists,
    songs,
    played,
    settled,
    isAsked,
    isReading,
  } = useHeld(asked);
  const save = useSave(api, !!asked);
  const catalogs = useMemo<HouseSearchCatalogs>(
    () => ({
      save,
      isHidden,
      hide,
      homeVerb,
      radioFavorites,
      radioSaveError,
    }),
    [save, isHidden, hide, homeVerb, radioFavorites, radioSaveError]
  );
  const cursor = state ? queueCursorIndex(state) : -1;
  const upcoming = useMemo(
    () => state?.queue.slice(cursor + 1) ?? [],
    [state?.queue, cursor]
  );
  const hasQuery = asked !== "";
  const upcomingHits = useMemo(() => {
    if (!hasQuery) return [];
    return upcoming.map((entry): SearchHit => {
      const { title, lead, subtitle } = mediaCaption(entry);
      const url = queuePageUrl(entry);
      return pressPlays(
        heldHit({
          id: `up-next:${entry.id}`,
          source: sourceLabel(entry.source),
          title,
          isEpisode: !!lead,
          url,
          meta: byline("Up next", lead, subtitle),
          creator: entry.creator,
          context: entry.collection,
          duration: entry.duration,
          live: entry.endless,
          thumbnail: entry.thumbnail,
          images: entry.images,
          ...(entry.kind === "radio" ? { kind: "Radio" } : {}),
          primary: opens(latest, queueItemLocation(entry)),
          actions: [
            {
              label: "Play",
              disabled: !canPlay,
              run: () =>
                void latest.current.run({ type: "play", entryId: entry.id }),
            },
            ...browserActions(url),
            {
              label: "Remove from Up next",
              disabled: !connected,
              run: () =>
                void latest.current.run({
                  type: "unqueue",
                  entryIds: [entry.id],
                }),
            },
          ],
        })
      );
    });
  }, [hasQuery, upcoming, canPlay, connected, latest]);

  const watched = useMemo(
    () => watchedChannel(settled, played ?? []),
    [settled, played]
  );
  const channel = useQuery({
    ...providerPageQuery(api, "youtube", { url: watched?.url ?? "" }),
    enabled: isAsked && !!watched,
  });
  const watchedHit = useMemo(
    (): SearchHit[] =>
      watched && hasQuery
        ? [
            heldHit({
              id: `channel:${watched.url}`,
              source: "YouTube",
              kind: "Channels",
              collection: "Channel",
              isWatched: true,
              title: watched.title,
              url: watched.url,
              meta: "",
              thumbnail: channel.data?.item?.thumbnail,
              images: channel.data?.item?.images,
              primary: {
                ...opens(
                  latest,
                  collectionLocation({ provider: "youtube", url: watched.url })
                ),
                label: "Open",
              },
              actions: browserActions(watched.url),
            }),
          ]
        : [],
    [watched, channel.data, hasQuery, latest]
  );

  const savedHits = useMemo<{ middle: SearchHit[]; songs: SearchHit[] }>(() => {
    if (!hasQuery) return { middle: [], songs: [] };
    const fromLater = (item: ForLaterItem): SearchHit => {
      const { title, lead, subtitle } = mediaCaption(item);
      return heldHit({
        id: `saved:${item.id}`,
        source: savedSourceLabel(item),
        title,
        isEpisode: !!lead,
        url: item.url,
        meta: byline(lead, subtitle),
        creator: item.creator,
        context: item.collection,
        duration: item.duration,
        live: item.endless,
        thumbnail: item.thumbnail,
        images: item.images,
        ...(item.kind === "radio" ? { kind: "Radio" } : {}),
        primary: opens(latest, itemLocation("saved", item.id)),
        actions: [
          ...waysToPlay({
            verb: "Play",
            disabled: !canPlay,
            soundOnly: hasOnlySound(savedSourceLabel(item)),
            play: (on) =>
              attempt("Couldn't play", () =>
                latest.current.play(
                  (where) =>
                    loadForLater(latest.current.api, item.id, "play", where),
                  on
                )
              ),
            queue: (placement) =>
              attempt("Couldn't queue", () =>
                latest.current.queue(() =>
                  loadForLater(
                    latest.current.api,
                    item.id,
                    placement ?? "append"
                  )
                )
              ),
          }),
          {
            label: "Remove from Saved",
            disabled: !connected,
            run: () =>
              attempt("Couldn't remove", () =>
                latest.current.removals.fromSaved([{ kind: "later", item }])
              ),
          },
          ...browserActions(item.url),
        ],
      });
    };

    const fromKept = (item: ProviderItem): SearchHit => {
      const collection = collectionLabel(item);
      const isWhole = collection === "List" || collection === "Album";
      const source = providerNames[item.provider];
      return heldHit({
        id: `kept:${item.id}`,
        source,
        title: item.title,
        url: item.url,
        meta: item.subtitle ?? "",
        creator: item.creator,
        collection,
        ...(item.kind === "media" || hasOnlySound(source)
          ? {}
          : { kind: "Channels" }),
        thumbnail: item.thumbnail,
        images: item.images,
        primary: { ...opens(latest, collectionLocation(item)), label: "Open" },
        actions: [
          ...(isWhole || item.kind === "media"
            ? waysToPlay({
                verb: isWhole ? "Play all" : "Play",
                disabled: !canPlay,
                soundOnly: hasOnlySound(source),
                play: (on) =>
                  void latest.current.play(
                    (where) =>
                      latest.current.shell.enqueueProvider(item, true, {
                        on: where,
                      }),
                    on
                  ),
                queue: (placement) =>
                  void latest.current.shell.enqueueProvider(item, false, {
                    placement,
                  }),
              })
            : []),
          {
            label: "Remove from Saved",
            disabled: !connected,
            run: () =>
              attempt("Couldn't remove", () =>
                latest.current.removals.fromSaved([{ kind: "provider", item }])
              ),
          },
          ...(item.kind === "media" ? [] : homeVerb(item)),
          ...browserActions(item.url),
        ],
      });
    };

    const fromStation = (station: RadioStation): SearchHit => {
      return heldHit({
        id: `station:${station.id}`,
        source: "Radio",
        kind: "Radio",
        live: true,
        title: station.name,
        meta: metaLine("Station", station.groupTitle),
        radio: {
          id: station.id,
          title: station.name,
          url: station.url,
          tags: station.tags,
        },
        thumbnail: station.logoUrl,
        primary: opens(latest, itemLocation("radio", station.id)),
        actions: [
          ...waysToPlay({
            verb: "Play",
            disabled: !canPlay,
            soundOnly: true,
            play: (on) =>
              void latest.current.play(
                (where) =>
                  latest.current.shell.enqueueRadio(station, true, {
                    on: where,
                  }),
                on
              ),
            queue: (placement) =>
              void latest.current.shell.enqueueRadio(station, false, {
                placement,
              }),
          }),
          {
            label: "Remove from Saved",
            disabled: !connected,
            run: () =>
              attempt("Couldn't remove", () =>
                latest.current.removals.fromSaved([
                  { kind: "radio", item: station },
                ])
              ),
          },
          ...browserActions(station.homepage),
        ],
      });
    };

    const fromList = (list: SavedPlaylistSummary): SearchHit => {
      const load = (mode: PlaylistLoadMode, on?: PlayOutput[]) =>
        apiSend(
          latest.current.api,
          `/api/playlists/${encodeURIComponent(list.id)}/load${playOnQuery(on)}`,
          {
            revision: list.revision,
            mode,
          }
        );
      return heldHit({
        id: `list:${list.id}`,
        source: "",
        kind: "Music",
        collection: "List",
        title: list.name,
        meta: `${list.entryCount} ${list.entryCount === 1 ? "item" : "items"}`,
        primary: {
          label: "Open",
          run: () => void latest.current.navigate({ href: "/saved?tab=lists" }),
        },
        actions: waysToPlay({
          verb: "Play all",
          disabled: !canPlay || !list.entryCount,
          play: (on) =>
            attempt("Couldn't play", () =>
              latest.current.play((where) => load("play", where), on)
            ),
          queue: (placement) =>
            attempt("Couldn't queue", () =>
              latest.current.queue(() => load(placement ?? "append"))
            ),
        }),
      });
    };

    const fromSong = ({ id, track, heardIn }: IdentifiedSong): SearchHit[] => {
      if (!track) return [];
      const { mediaId, position } = heardIn;
      const song = [track.artist, track.title].filter(Boolean).join(" ");
      const href = searchLocation({
        query: song,
        source: "All",
        kind: "audio",
      });
      return [
        pressPlays(
          heldHit({
            id: `identified:${id}`,
            source: "",
            kind: "Music",
            title: track.title,
            meta: `heard in ${heardIn.title}`,
            creator: track.artist
              ? { title: track.artist, url: "" }
              : undefined,
            identified: true,
            thumbnail: track.artworkUrl,
            primary: {
              label: "Find",
              href,
              run: () => void latest.current.navigate({ href }),
            },
            actions:
              mediaId && position !== undefined
                ? [
                    {
                      label: "Play where it was heard",
                      disabled: !canPlay,
                      run: () =>
                        void latest.current.shell.playHistory(
                          { mediaId, playable: true },
                          { position }
                        ),
                    },
                  ]
                : [],
          })
        ),
      ];
    };

    const laterHits: SearchHit[] = [];
    for (const item of later ?? []) {
      const page = pageOf(item);
      if (isHidden(page)) continue;
      const hit = fromLater(item);
      laterHits.push(
        pressPlays(
          page.provider
            ? {
                ...hit,
                actions: [
                  ...hit.actions,
                  {
                    label: "Hide",
                    disabled: !connected,
                    run: () => void latest.current.hide(page),
                  },
                ],
              }
            : hit
        )
      );
    }

    return {
      middle: [
        ...laterHits,
        ...(kept ?? [])
          .filter((item) => !isHidden(item))
          .map((item) => pressPlays(fromKept(item))),
        ...(stations ?? []).map((station) => pressPlays(fromStation(station))),
        ...(lists ?? []).map((list) => pressPlays(fromList(list))),
      ],
      songs: (songs ?? []).flatMap(fromSong),
    };
  }, [
    hasQuery,
    later,
    kept,
    stations,
    lists,
    songs,
    canPlay,
    connected,
    homeVerb,
    isHidden,
    latest,
  ]);

  const pastHits = useMemo<{ left: SearchHit[]; done: SearchHit[] }>(() => {
    if (!hasQuery) return { left: [], done: [] };
    const left: SearchHit[] = [];
    const done: SearchHit[] = [];
    for (const item of played ?? []) {
      const page = pageOf(item);
      if (isHidden(page)) continue;
      const base = fromHistory(item, latest, canPlay);
      const hit = pressPlays(
        page.provider
          ? {
              ...base,
              actions: [
                ...base.actions,
                {
                  label: "Hide",
                  disabled: !connected,
                  run: () => void latest.current.hide(page),
                },
              ],
            }
          : base
      );
      if (hit.position) left.push(hit);
      else done.push(hit);
    }
    return { left, done };
  }, [hasQuery, played, canPlay, connected, isHidden, latest]);

  const hits = useMemo(() => {
    if (!hasQuery) return [];
    const all = [
      ...watchedHit,
      ...upcomingHits,
      ...pastHits.left,
      ...savedHits.middle,
      ...pastHits.done,
      ...savedHits.songs,
    ];
    const seen = new Set<string>();
    return all.filter((hit) => {
      const key = identityOf(hit);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [hasQuery, watchedHit, upcomingHits, pastHits, savedHits]);
  return { hits, isReading, catalogs };
}
