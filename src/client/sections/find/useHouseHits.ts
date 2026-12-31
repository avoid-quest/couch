import { useLayoutEffect, useMemo, useRef } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useNavigate } from "@tanstack/react-router";
import { apiSend } from "@/api/client";
import { forLaterQuery, loadForLater } from "@/api/for-later";
import { useHidden } from "@/api/hidden";
import { identifiedSongsQuery } from "@/api/identified-songs";
import { playlistsQuery } from "@/api/playlists";
import { historySearchQuery } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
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
import { mediaCaption, metaLine } from "@/media-caption";
import { browserActions, queuePageUrl } from "@/original-page";
import { savedSourceLabel } from "@/saved-source";
import { searchLocation } from "@/search-route";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useRemovals } from "@/sections/saved/removals";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { sourceLabel } from "@/source-label";
import { failed, type About } from "@/toasts";
import type { ForLaterItem } from "../../../shared/for-later";
import type { IdentifiedSong } from "../../../shared/identified-song";
import type { PlaylistLoadMode, SavedPlaylistSummary } from "../../../shared/playlists";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import { providerForUrl, providerNames, type ProviderItem } from "../../../shared/providers";
import { queueCursorIndex } from "../../../shared/queue";
import type { RadioStation } from "../../../shared/radio";
import { continueFrom, type HistoryItem } from "../../../shared/viewing";
import { identityOf } from "../../search";
import { collectionLabel } from "./collection-label";
import type { SearchHit, SharedOnlineCatalogs } from "./SearchOnlineResults";
import { pressPlays } from "./search-hits";

// A word in progress reads the history once it pauses; what is already here follows every key.
const pause = 120;

type Ways = {
  verb: "Play" | "Play all" | "Resume";
  disabled: boolean;
  soundOnly?: boolean;
  play: (on?: PlayOutput[]) => void;
  queue?: (placement?: "next") => void;
};
/** The ways to play something, in the words and the order every menu has them. */
const waysToPlay = ({ verb, disabled, soundOnly, play, queue }: Ways): MenuAction[] => [
  { label: verb, disabled, run: () => play() },
  { label: "Play on", disabled, soundOnly, playOn: play },
  ...(queue
    ? [
        { label: "Play next", disabled, run: () => queue("next") },
        { label: verb === "Play all" ? "Queue all" : "Queue", disabled, run: () => queue() },
      ]
    : []),
];

/** As the sources give it, so its parts read the same (a date as a day). */
const byline = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

type Held = Partial<SearchHit> & Pick<SearchHit, "id" | "source" | "title" | "actions">;
const heldHit = (hit: Held): SearchHit => ({
  kind: hasOnlySound(hit.source) ? "Music" : "Video",
  meta: "",
  primary: { label: "Details", run: () => {} },
  ...hit,
  held: true,
});

/** What a held hit's verbs act with, as it is when one is pressed: the hits don't change with everything that plays. */
function useActs() {
  const { connected, credentials, state, run, queue } = useSessionGate();
  const shell = useShell();
  const details = useDetailNavigation();
  const navigate = useNavigate();
  const { play } = usePlayOn();
  const api = credentials ?? { origin: "", token: "" };
  const removals = useRemovals(api);
  const { isHidden, hide } = useHidden(api, connected);
  const now = { shell, state, run, queue, play, details, navigate, removals, api, hide };
  const latest = useRef(now);
  useLayoutEffect(() => {
    latest.current = now;
  });
  return {
    ...now,
    latest,
    connected,
    credentials,
    isHidden,
    canPlay: connected && shell.available,
  };
}
type Latest = ReturnType<typeof useActs>["latest"];

const attempt = (what: string, about: About, work: () => Promise<unknown>) =>
  void work().catch((reason) => failed(what, reason, { about }));
const opens = (latest: Latest, href: string) => ({
  label: "Details",
  href,
  run: () => latest.current.details.open(href),
});

function fromHistory(
  item: HistoryItem,
  latest: Latest,
  canPlay: boolean,
  isInContinue = false,
): SearchHit {
  const { title, lead, subtitle } = mediaCaption(item);
  // What was left in its first minute was skipped, but for an episode whose turn it is.
  const isLeft = !item.watched && item.position >= (isInContinue ? 1 : continueFrom);
  return heldHit({
    id: `played:${item.mediaId}`,
    source: item.sourceLabel ?? "",
    title,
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
        verb: isLeft ? "Resume" : "Play",
        disabled: !canPlay || !(item.playable || item.queueEntryId),
        soundOnly: hasOnlySound(item.sourceLabel),
        play: (on) =>
          void latest.current.play(
            (on) => latest.current.shell.playHistory(item, { fromStart: !isLeft, on }),
            on,
          ),
        queue: (placement) =>
          attempt("Couldn't queue", item, () =>
            latest.current.queue(item.title, () =>
              apiSend(
                latest.current.api,
                `/api/progress/${encodeURIComponent(item.mediaId)}/queue`,
                {
                  profileId: latest.current.state?.activeProfile.id,
                  placement,
                },
              ),
            ),
          ),
      }),
      ...(isLeft
        ? [
            {
              label: FROM_START,
              disabled: !canPlay || !item.playable,
              run: () =>
                void latest.current.play((on) =>
                  latest.current.shell.playHistory(item, { fromStart: true, on }),
                ),
            },
          ]
        : []),
      ...browserActions(item.url),
    ],
  });
}

/** What Continue holds as hits, a film too going on at a press. */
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
          primary: { label: first.label, run: first.run, disabled: first.disabled },
          actions: [...hit.actions, hit.primary],
        };
      }),
    [items, latest, canPlay],
  );
}

export type HouseSearchCatalogs = SharedOnlineCatalogs & {
  radioFavorites: RadioStation[] | null;
  radioFavoriteIds: Set<string> | null;
  radioSaveError: string;
};

/**
 * What the house has of a search, for `useSearch` to rank and show first: Up next, everything ever played, what is saved
 * (items, channels, stations, lists) and the songs it identified. Each thing once, where it can go on from. `isReading`:
 * Core hasn't said all of it yet. Also shares its saved/hidden/home reads with the remote search sources.
 */
export function useHouseHits(query: string): {
  hits: SearchHit[];
  isReading: boolean;
  catalogs: HouseSearchCatalogs;
} {
  const { latest, api, state, connected, credentials, isHidden, hide, removals, canPlay } =
    useActs();
  const homeVerb = useHomeVerb();
  const asked = query.trim();
  const [settled] = useDebouncedValue(asked, { wait: pause });
  const held = { enabled: connected && !!credentials && !!asked };
  const savedItems = useQuery({ ...forLaterQuery(api), ...held, retry: false }),
    savedPages = useQuery({ ...providerFavoritesQuery(api), ...held, retry: false }),
    savedStations = useQuery({ ...radioFavoritesListQuery(api), ...held, retry: false }),
    savedLists = useQuery({ ...playlistsQuery(api), ...held }),
    identified = useQuery({ ...identifiedSongsQuery(api), ...held }),
    history = useQuery({
      ...historySearchQuery(api, settled),
      enabled: held.enabled && !!settled,
      placeholderData: keepPreviousData,
    });
  const later = savedItems.data?.items,
    kept = savedPages.data?.favorites,
    stations = savedStations.data?.favorites,
    lists = savedLists.data?.playlists,
    songs = identified.data?.items,
    played = history.data?.items;
  const savedByUrl = useMemo(() => {
    const map = new Map<string, ForLaterItem>();
    for (const entry of later ?? []) {
      if (entry.url) map.set(entry.url, entry);
    }
    return map;
  }, [later]);
  const favoriteIds = useMemo(
    () => (savedPages.error || !kept ? null : new Set(kept.map((entry) => entry.id))),
    [savedPages.error, kept],
  );
  const radioFavorites = savedStations.error ? null : (stations ?? null);
  const radioFavoriteIds = useMemo(
    () => (radioFavorites ? new Set(radioFavorites.map((entry) => entry.id)) : null),
    [radioFavorites],
  );
  const radioSaveError = savedStations.error ? errorText(savedStations.error) : "";
  const laterReady = !!savedItems.data;
  const catalogs = useMemo<HouseSearchCatalogs>(
    () => ({
      savedByUrl,
      laterReady,
      favoriteIds,
      isHidden,
      hide,
      homeVerb,
      removals,
      radioFavorites,
      radioFavoriteIds,
      radioSaveError,
    }),
    [
      savedByUrl,
      laterReady,
      favoriteIds,
      isHidden,
      hide,
      homeVerb,
      removals,
      radioFavorites,
      radioFavoriteIds,
      radioSaveError,
    ],
  );
  const isReading =
    held.enabled &&
    (settled !== asked ||
      history.isPlaceholderData ||
      [savedItems, savedPages, savedStations, savedLists, identified, history].some(
        (read) => read.isLoading,
      ));
  const cursor = state ? queueCursorIndex(state) : -1;
  const upcoming = useMemo(() => state?.queue.slice(cursor + 1) ?? [], [state?.queue, cursor]);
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
              run: () => void latest.current.run({ type: "play", entryId: entry.id }),
            },
            ...browserActions(url),
            {
              label: "Remove from Up next",
              disabled: !connected,
              run: () => void latest.current.run({ type: "unqueue", entryIds: [entry.id] }),
            },
          ],
        }),
      );
    });
  }, [hasQuery, upcoming, canPlay, connected]);

  const savedHits = useMemo<{ middle: SearchHit[]; songs: SearchHit[] }>(() => {
    if (!hasQuery) return { middle: [], songs: [] };
    const fromLater = (item: ForLaterItem): SearchHit => {
      const { title, lead, subtitle } = mediaCaption(item);
      return heldHit({
        id: `saved:${item.id}`,
        source: savedSourceLabel(item),
        title,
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
              attempt("Couldn't play", item, () =>
                latest.current.play(
                  (on) => loadForLater(latest.current.api, item.id, "play", on),
                  on,
                ),
              ),
            queue: (placement) =>
              attempt("Couldn't queue", item, () =>
                latest.current.queue(item.title, () =>
                  loadForLater(latest.current.api, item.id, placement ?? "append"),
                ),
              ),
          }),
          {
            label: "Saved",
            pressed: true,
            disabled: !connected,
            run: () =>
              attempt("Couldn't remove", item, () => latest.current.removals.fromLater(item)),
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
        ...(item.kind === "media" || hasOnlySound(source) ? {} : { kind: "Channels" }),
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
                    (on) => latest.current.shell.enqueueProvider(item, true, { on }),
                    on,
                  ),
                queue: (placement) =>
                  void latest.current.shell.enqueueProvider(item, false, { placement }),
              })
            : []),
          {
            label: "Saved",
            pressed: true,
            disabled: !connected,
            run: () =>
              attempt("Couldn't remove", item, () =>
                latest.current.removals.fromFavorites({ kind: "provider", item }),
              ),
          },
          ...(item.kind === "media" ? [] : homeVerb(item)),
          ...browserActions(item.url),
        ],
      });
    };

    const fromStation = (station: RadioStation): SearchHit => {
      const about = { title: station.name, thumbnail: station.logoUrl };
      return heldHit({
        id: `station:${station.id}`,
        source: "Radio",
        kind: "Radio",
        live: true,
        title: station.name,
        meta: metaLine("Station", station.groupTitle),
        radio: { id: station.id, title: station.name, url: station.url, tags: station.tags },
        thumbnail: station.logoUrl,
        primary: opens(latest, itemLocation("radio", station.id)),
        actions: [
          ...waysToPlay({
            verb: "Play",
            disabled: !canPlay,
            soundOnly: true,
            play: (on) =>
              void latest.current.play(
                (on) => latest.current.shell.enqueueRadio(station, true, { on }),
                on,
              ),
            queue: (placement) =>
              void latest.current.shell.enqueueRadio(station, false, { placement }),
          }),
          {
            label: "Saved",
            pressed: true,
            disabled: !connected,
            run: () =>
              attempt("Couldn't remove", about, () =>
                latest.current.removals.fromFavorites({ kind: "radio", item: station }),
              ),
          },
          ...browserActions(station.homepage),
        ],
      });
    };

    const fromList = (list: SavedPlaylistSummary): SearchHit => {
      const about = { title: list.name };
      const load = (mode: PlaylistLoadMode, on?: PlayOutput[]) =>
        apiSend(
          latest.current.api,
          `/api/playlists/${encodeURIComponent(list.id)}/load${playOnQuery(on)}`,
          {
            revision: list.revision,
            mode,
          },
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
            attempt("Couldn't play", about, () =>
              latest.current.play((on) => load("play", on), on),
            ),
          queue: (placement) =>
            attempt("Couldn't queue", about, () =>
              latest.current.queue(list.name, () => load(placement ?? "append")),
            ),
        }),
      });
    };

    const fromSong = ({ id, track, heardIn }: IdentifiedSong): SearchHit[] => {
      if (!track) return [];
      const { mediaId, position } = heardIn;
      const song = [track.artist, track.title].filter(Boolean).join(" ");
      const href = searchLocation({ query: song, source: "All", kind: "audio" });
      return [
        pressPlays(
          heldHit({
            id: `identified:${id}`,
            source: "",
            kind: "Music",
            title: track.title,
            meta: `heard in ${heardIn.title}`,
            creator: track.artist ? { title: track.artist, url: "" } : undefined,
            identified: true,
            thumbnail: track.artworkUrl,
            primary: { label: "Find", href, run: () => void latest.current.navigate({ href }) },
            actions:
              mediaId && position !== undefined
                ? [
                    {
                      label: "Play where it was heard",
                      disabled: !canPlay,
                      run: () =>
                        void latest.current.shell.playHistory(
                          { mediaId, playable: true, title: heardIn.title },
                          { position },
                        ),
                    },
                  ]
                : [],
          }),
        ),
      ];
    };

    const laterHits: SearchHit[] = [];
    for (const item of later ?? []) {
      const page = {
        ...item,
        url: item.url ?? "",
        provider: providerForUrl(item.url ?? "") ?? "",
      };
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
            : hit,
        ),
      );
    }

    return {
      middle: [
        ...laterHits,
        ...(kept ?? []).filter((item) => !isHidden(item)).map((item) => pressPlays(fromKept(item))),
        ...(stations ?? []).map((station) => pressPlays(fromStation(station))),
        ...(lists ?? []).map((list) => pressPlays(fromList(list))),
      ],
      songs: (songs ?? []).flatMap(fromSong),
    };
  }, [hasQuery, later, kept, stations, lists, songs, canPlay, connected, homeVerb, isHidden]);

  const pastHits = useMemo<{ left: SearchHit[]; done: SearchHit[] }>(() => {
    if (!hasQuery) return { left: [], done: [] };
    const left: SearchHit[] = [];
    const done: SearchHit[] = [];
    for (const item of played ?? []) {
      const page = {
        ...item,
        url: item.url ?? "",
        provider: providerForUrl(item.url ?? "") ?? "",
      };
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
          : base,
      );
      if (hit.position) left.push(hit);
      else done.push(hit);
    }
    return { left, done };
  }, [hasQuery, played, canPlay, connected, isHidden]);

  const hits = useMemo(() => {
    if (!hasQuery) return [];
    // The first of these stands for one thing: what comes next, what was left halfway, what was kept, what was played.
    const all = [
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
  }, [hasQuery, upcomingHits, pastHits, savedHits]);
  return { hits, isReading, catalogs };
}
