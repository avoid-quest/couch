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
import type { QueueEntry } from "../../../shared/protocol";
import { providerForUrl, providerNames, type ProviderItem } from "../../../shared/providers";
import { queueCursorIndex } from "../../../shared/queue";
import type { RadioStation } from "../../../shared/radio";
import { continueFrom, type HistoryItem } from "../../../shared/viewing";
import { identityOf } from "../../search";
import { collectionLabel } from "./collection-label";
import type { SearchHit } from "./SearchOnlineResults";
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

/**
 * What the house has of a search, for `useSearch` to rank and show first: Up next, everything ever played, what is saved
 * (items, channels, stations, lists) and the songs it identified. Each thing once, where it can go on from. `isReading`:
 * Core hasn't said all of it yet.
 */
export function useHouseHits(query: string): { hits: SearchHit[]; isReading: boolean } {
  const { latest, api, state, connected, credentials, isHidden, canPlay } = useActs();
  const homeVerb = useHomeVerb();
  const asked = query.trim();
  const [settled] = useDebouncedValue(asked, { wait: pause });
  const held = { enabled: connected && !!credentials && !!asked };
  const savedItems = useQuery({ ...forLaterQuery(api), ...held }),
    savedPages = useQuery({ ...providerFavoritesQuery(api), ...held }),
    savedStations = useQuery({ ...radioFavoritesListQuery(api), ...held }),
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
  const isReading =
    held.enabled &&
    (settled !== asked ||
      history.isPlaceholderData ||
      [savedItems, savedPages, savedStations, savedLists, identified, history].some(
        (read) => read.isLoading,
      ));
  const cursor = state ? queueCursorIndex(state) : -1;
  const upcoming = useMemo(() => state?.queue.slice(cursor + 1) ?? [], [state?.queue, cursor]);
  const hits = useMemo(() => {
    if (!asked) return [];
    const fromQueue = (entry: QueueEntry): SearchHit => {
      const { title, lead, subtitle } = mediaCaption(entry);
      const url = queuePageUrl(entry);
      return heldHit({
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
      });
    };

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
      ];
    };

    // Hiding reaches what was played and saved; what somebody queued plays anyway, and says so.
    const candidate = (item: HistoryItem | ForLaterItem) => ({
      ...item,
      url: item.url ?? "",
      provider: providerForUrl(item.url ?? "") ?? "",
    });
    const isShown = (item: HistoryItem | ForLaterItem) => !isHidden(candidate(item));
    const withHide = (item: HistoryItem | ForLaterItem, hit: SearchHit): SearchHit => {
      const page = candidate(item);
      if (!page.provider) return hit;
      const verb = {
        label: "Hide",
        disabled: !connected,
        run: () => void latest.current.hide(page),
      };
      return { ...hit, actions: [...hit.actions, verb] };
    };
    const past = (played ?? [])
      .filter(isShown)
      .map((item) => withHide(item, fromHistory(item, latest, canPlay)));
    // The first of these stands for one thing: what comes next, what was left halfway, what was kept, what was played.
    const all = [
      ...upcoming.map(fromQueue),
      ...past.filter((hit) => hit.position),
      ...(later ?? []).filter(isShown).map((item) => withHide(item, fromLater(item))),
      ...(kept ?? []).filter((item) => !isHidden(item)).map(fromKept),
      ...(stations ?? []).map(fromStation),
      ...(lists ?? []).map(fromList),
      ...past.filter((hit) => !hit.position),
      ...(songs ?? []).flatMap(fromSong),
    ];
    const seen = new Set<string>();
    return all
      .filter((hit) => {
        const key = identityOf(hit);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(pressPlays);
  }, [
    asked === "",
    upcoming,
    played,
    later,
    kept,
    stations,
    lists,
    songs,
    canPlay,
    connected,
    homeVerb,
    isHidden,
  ]);
  return { hits, isReading };
}
