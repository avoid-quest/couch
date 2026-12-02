import { browserActions } from "@/original-page";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { collectionLocation } from "@/detail-navigation";
import { providerCollectionCursor } from "@/collection-pagination";
import type { Action, PlayOn } from "../../../shared/protocol";
import type { CollectionLink, MediaCollection } from "../../../shared/media";
import type { ProviderId, ProviderItem, VideoQuality } from "../../../shared/providers";
import { pageSection, providerMediaPage, providerShape } from "../../../shared/providers";
import {
  providerBrowseQuery,
  providerPageQuery,
  providerFavoritesQuery,
  type ProviderSearchPage,
} from "@/api/providers";
import { forLaterQuery } from "@/api/for-later";
import { useHidden } from "@/api/hidden";
import { apiFetch, coreSentence } from "@/api/client";
import { historyQuery } from "@/api/progress";
import { usePlayOn } from "@/components/PlayOn";
import { useOptionalSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";
import type { MenuAction } from "@/components/RowMenu";
import { mediaIdentity, nextEpisode, progressFor, seriesResumeFor } from "./provider-progress";
import type { HistoryItem } from "../../../shared/viewing";
import { collectionLinks } from "@/collection-target";
import { episodeLabel } from "@/media-caption";
import { itemTarget, useHomeAction } from "@/sections/home/AddToHome";
import { useHomeFollows } from "@/sections/home/home-follows";
import { saveLabel } from "@/copy";

// The same page whatever origin a source healed to.
const samePage = (a: string, b: string) => {
  try {
    return new URL(a).pathname.replace(/\/$/, "") === new URL(b).pathname.replace(/\/$/, "");
  } catch {
    return false;
  }
};
const inCollection = (progress: HistoryItem, url: string) =>
  collectionLinks(progress.collection).some((link) => samePage(link.url, url));

export type SearchHit = {
  kind: "Video" | "Music" | "Stream" | "Radio" | "Channels";
  duration?: number | null;
  id: string;
  source: string;
  title: string;
  meta: string;
  description?: string;
  url?: string;
  position?: number;
  live?: boolean;
  radio?: {
    id: string;
    title: string;
    url: string;
    tags?: string[];
    categories?: string[];
    host?: string;
    group?: string;
    next?: { start: number; title: string };
    /** Its picture is the station's logo, not a show's. */
    logo?: boolean;
  };
  context?: MediaCollection;
  creator?: CollectionLink;
  /** What an openable hit is, shown instead of a length. */
  collection?: "Channel" | "List" | "Album" | "Series" | "Season" | "Programme";
  thumbnail?: string;
  video?: boolean;
  /** The recording's pages on other sources, and the sources whose copies search folded into this hit. */
  copies?: string[];
  also?: string[];
  primary: { label: string; disabled?: boolean; run: () => void; href?: string };
  /** Every verb, the primary's included; MediaRow's menu holds the rest. */
  actions: MenuAction[];
};
export type SearchCollection = {
  context?: MediaCollection;
  creator?: CollectionLink;
  url?: string;
  title: string;
  source: string;
  thumbnail?: string;
  description?: string;
  subtitle?: string;
  single?: boolean;
  playLabel?: string;
  /** The episode a series' Play starts, when its label doesn't name it. */
  next?: string;
  position?: number;
  duration?: number | null;
  fromStart?: () => void;
  playAll?: () => void;
  playOn?: (on: PlayOn) => void;
  playNext?: () => void;
  queueAll?: () => void;
  save?: () => void;
  saved?: boolean;
  saveDisabled?: boolean;
  disabled?: boolean;
};
export type SearchResultSummary = {
  count: number;
  loading: boolean;
  refreshing?: boolean;
  error: boolean;
  errorMessage?: string;
  retry?: () => void;
  warning?: string;
  more?: () => void;
  moreDisabled?: boolean;
  hits?: SearchHit[];
  collection?: SearchCollection;
  page?: ProviderSearchPage;
};
export type SearchPlaybackProps = {
  onResults?: (source: string, summary: SearchResultSummary) => void;
  origin: string;
  token: string;
  connected: boolean;
  canPlay: boolean;
  active: boolean;
  onCommand?: (action: Action) => Promise<boolean>;
};
export { providerNames } from "../../../shared/providers";
import { providerNames } from "../../../shared/providers";
// A Twitch channel on now is listed as its stream, but Save keeps the channel, with the house's saved channels (Saved,
// Home's Twitch shelf, the Twitch room), which say whether it is on.
const keptAs = (item: ProviderItem): ProviderItem =>
  item.provider === "twitch" && item.live && item.kind === "media"
    ? { ...item, kind: "channel" }
    : item;

/** Core's own sentence for a failed read, else "Didn't respond.": never a request's address or a script's error. */
export const searchError = (reason: unknown) => coreSentence(reason) ?? "Didn't respond.";
export function collectionLabel(item: ProviderItem): SearchHit["collection"] {
  if (item.kind === "media") return;
  if (item.kind === "channel") return "Channel";
  if (item.provider === "bandcamp") return "Album";
  if (item.provider === "raiplay") return "Programme";
  const path = new URL(item.url).pathname;
  if (item.provider === "movies123" && /^\/season\/[\w-]+-\d+\/?$/.test(path)) return "Season";
  if (item.provider === "streamingcommunity")
    return /\/season-\d+$/.test(path) ? "Season" : "Series";
  if (item.provider === "animesaturn" || item.provider === "animeunity") return "Series";
  return "List";
}
function webThumbnail(value?: string) {
  if (!value || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}
export async function readSearch<T>(
  props: Pick<SearchPlaybackProps, "origin" | "token">,
  path: string,
  signal: AbortSignal,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  const response = await apiFetch(props, path, { ...init, headers, signal }, 30_000);
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}

type Props = SearchPlaybackProps & {
  provider: ProviderId;
  query: string;
  retry?: number;
  url?: string;
  quality: VideoQuality;
  onEnqueued: () => void;
  onOpenCollection?: (item: ProviderItem) => void;
  paged?: boolean;
  cursor?: string;
  context?: MediaCollection;
  onPlayHistory?: (
    item: HistoryItem,
    options: { fromStart?: boolean; on?: PlayOn },
  ) => Promise<boolean>;
};
export function SearchOnlineResults(props: Props) {
  return (
    <OnlineResults
      key={JSON.stringify([
        props.origin,
        props.token,
        props.provider,
        props.query,
        props.url,
        props.cursor,
      ])}
      {...props}
    />
  );
}
function OnlineResults(props: Props) {
  const { provider } = props;
  const client = useQueryClient();
  const playOn = usePlayOn();
  const state = useOptionalSessionGate()?.state;
  // Play's announcement needs current destinations, not unrelated player snapshots.
  const destinations = JSON.stringify([
    state?.controlling,
    state?.devices?.map(({ id, name }) => [id, name]),
  ]);
  // The episode playing here is in the player, so a series' Play offers the next one.
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  const playingHere =
    current?.source.startsWith("web:") &&
    mediaIdentity(providerMediaPage(current.source.slice(4)) ?? current.source.slice(4));
  const request = props.url ? { url: props.url } : { query: props.query };
  // Active controls presentation (Twitch's live refresh), not whether the source is searched.
  const refetchInterval = provider === "twitch" && props.connected && props.active ? 20_000 : false;
  const browse = useInfiniteQuery({
    ...providerBrowseQuery(props, provider, request),
    enabled: props.connected && !props.paged,
    refetchInterval,
    refetchIntervalInBackground: false,
    refetchOnMount: props.retry ? "always" : true,
  });
  const single = useQuery({
    ...providerPageQuery(props, provider, { ...request, cursor: props.cursor }),
    enabled: props.connected && !!props.paged,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
  const page = useMemo<ProviderSearchPage | null>(() => {
    if (props.paged) return single.data ?? null;
    if (!browse.data?.pages.length) return null;
    const pages = browse.data.pages,
      items: ProviderItem[] = [],
      ids = new Set<string>();
    for (const part of pages)
      for (const item of part.items) {
        const id =
          item.collection?.index == null
            ? item.id
            : `${item.id}:${item.collection.url}:${item.collection.index}`;
        if (!ids.has(id)) {
          ids.add(id);
          items.push(item);
        }
      }
    const warning = [
      ...new Set(pages.flatMap((part) => (part.warning ? [part.warning] : []))),
    ].join(" ");
    return {
      ...pages[0]!,
      items,
      nextCursor: pages.at(-1)?.nextCursor,
      ...(warning ? { warning } : {}),
    };
  }, [browse.data, single.data, props.paged]);
  const fetching = props.connected && (props.paged ? single.isFetching : browse.isFetching);
  const loading = fetching && !page;
  const failure = props.paged ? single.error : browse.error;
  const error = failure ? searchError(failure) : "";
  const [visible, setVisible] = useState(() => Math.max(60, page?.items.length ?? 0));
  const kept = useQuery({
    ...providerFavoritesQuery(props),
    enabled: props.connected,
    retry: false,
  });
  const favorites = kept.error ? null : (kept.data?.favorites ?? null);
  const later = useQuery({ ...forLaterQuery(props), enabled: props.connected, retry: false });
  const follows = useHomeFollows();
  const homeAction = useHomeAction();
  // The one place provider items become hits, so Hide reaches Search, source pages and Home alike.
  const { isHidden, hide } = useHidden(props, props.connected);
  // What the page shows: "More" counts these, not what is hidden.
  const shown = page?.items.filter((item) => !isHidden(item)) ?? [];
  const history = useQuery({
    ...historyQuery(props, provider),
    enabled: props.connected && !!props.url && !!props.onPlayHistory,
  });
  // A series of seasons starts from the season its latest played episode is in, else the first: its next episode plays.
  // A RaiPlay programme's sets ("Puntate", "Speciali") are its seasons so.
  const lists = page?.items.filter((item) => item.kind === "collection") ?? [];
  const seasons =
    props.url &&
    props.paged &&
    lists.length &&
    ((provider === "raiplay" && /\/programmi\/[^/?#]+$/.test(props.url)) ||
      page!.items.every(
        (item) =>
          item.kind === "collection" &&
          /\b(?:season|stagione)\b/i.test(`${item.title} ${item.url}`),
      ))
      ? lists
      : undefined;
  const latest =
    seasons &&
    history.data?.items
      .filter((progress) => seasons.some((season) => inCollection(progress, season.url)))
      .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))[0];
  const season =
    seasons && (seasons.find((season) => latest && inCollection(latest, season.url)) ?? seasons[0]);
  const seasonPage = useQuery({
    ...providerPageQuery(props, provider, { url: season?.url ?? "" }),
    enabled: props.connected && !!season,
  });
  const savedWeb = (item: ProviderItem) =>
    later.data?.items.find((entry) => entry.url === item.url);
  const [busy, setBusy] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  // Only presentation state is retained locally. Query owns pages, requests,
  // errors and retries, so changing a query or connection retires its reads.
  const music = ["bandcamp", "soundcloud", "mixcloud", "spotify", "archives"].includes(provider);
  const facet = (item: ProviderItem): Pick<SearchHit, "kind" | "duration"> => ({
    kind: music ? "Music" : item.kind !== "media" ? "Channels" : item.live ? "Stream" : "Video",
    duration: item.duration,
  });
  // Debounced summaries can still call online actions after a disconnect.
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = props.connected ? controller : null;
    setBusy(false);
    return () => controller.abort();
  }, [props.origin, props.token, props.connected]);
  async function more() {
    if (!page || fetching || !props.connected) return;
    if (visible < shown.length) {
      setVisible((value) => value + 6);
      return;
    }
    if (!browse.hasNextPage) return;
    const signal = lifetime.current?.signal;
    const result = await browse.fetchNextPage({ cancelRefetch: false });
    if (!signal?.aborted && !result.isError) setVisible((value) => value + 6);
  }
  async function action(failure: string, work: (signal: AbortSignal) => Promise<boolean | void>) {
    if (busy || !props.connected || !lifetime.current || lifetime.current.signal.aborted) return;
    const signal = lifetime.current.signal;
    setBusy(true);
    try {
      await work(signal);
    } catch (reason) {
      if (!signal.aborted) failed(failure, reason);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  function play(
    item: ProviderItem,
    playNow: boolean,
    placement?: "next",
    on?: PlayOn,
    fromStart = false,
  ) {
    void action(`Couldn't ${playNow ? "play" : "queue"} ${item.title}.`, async (signal) => {
      const ok = await props.onCommand?.({
        type: "enqueueProvider",
        provider: item.provider,
        url: item.url,
        shape: providerShape(item),
        title: item.title,
        thumbnail: item.thumbnail,
        ...(item.kind === "media" && !item.live && item.duration
          ? { duration: item.duration }
          : {}),
        ...(item.collection ? { collection: item.collection } : {}),
        ...(!music ? { quality: props.quality } : {}),
        playNow,
        ...(fromStart ? { fromStart } : {}),
        ...(placement ? { placement } : {}),
        ...on,
      });
      if (ok && !signal.aborted) props.onEnqueued();
      return ok ?? false;
    });
  }
  function save(item: ProviderItem, saved: boolean) {
    void action(`Couldn't ${saved ? "remove" : "save"} ${item.title}.`, async (signal) => {
      if (item.kind === "media") {
        const existing = savedWeb(item);
        let collection = item.collection;
        if (!existing && collection?.index !== undefined) {
          // AnimeUnity pages use displayed number ranges, which can combine several episodes. The item's own provider
          // refreshes it: Radio archives' Radio Alhara mixes are Mixcloud's.
          const episodePage = item.provider === "animeunity";
          const fresh = await client.fetchQuery({
            ...providerPageQuery(
              props,
              item.provider,
              episodePage
                ? { url: item.url }
                : {
                    url: collection.url,
                    cursor: providerCollectionCursor(item.provider, collection),
                  },
            ),
            staleTime: 0,
          });
          signal.throwIfAborted();
          const current = fresh.items.find(
            (candidate) =>
              candidate.url === item.url &&
              candidate.collection?.url === collection?.url &&
              (episodePage || candidate.collection?.index === collection?.index),
          );
          if (!current)
            throw new Error("This collection changed. Refresh it before saving this item.");
          collection = current.collection;
        }
        await readSearch(
          props,
          existing ? `/api/for-later/${encodeURIComponent(existing.id)}` : "/api/for-later",
          signal,
          {
            method: existing ? "DELETE" : "POST",
            ...(existing
              ? {}
              : {
                  body: JSON.stringify({
                    reference: {
                      kind: "web",
                      url: item.url,
                      title: item.title,
                      ...(collection
                        ? {
                            collection: {
                              url: collection.url,
                              ...(collection.index === undefined
                                ? {}
                                : { index: collection.index }),
                            },
                          }
                        : {}),
                      thumbnail: webThumbnail(item.thumbnail),
                      duration:
                        typeof item.duration === "number" &&
                        Number.isFinite(item.duration) &&
                        item.duration >= 0 &&
                        item.duration <= 86400
                          ? item.duration
                          : undefined,
                    },
                  }),
                }),
          },
        );
        if (!signal.aborted) await client.invalidateQueries({ queryKey: ["for-later"] });
      } else {
        await readSearch(
          props,
          saved
            ? `/api/providers/favorites/${encodeURIComponent(item.id)}`
            : "/api/providers/favorites",
          signal,
          {
            method: saved ? "DELETE" : "POST",
            ...(saved ? {} : { body: JSON.stringify({ item }) }),
          },
        );
        if (!signal.aborted)
          await client.invalidateQueries({ queryKey: ["providers", "favorites"] });
      }
    });
  }
  useLayoutEffect(() => {
    const hits: SearchHit[] = shown.slice(0, props.paged ? undefined : visible).map((item) => {
      const keep = keptAs(item);
      const saved =
        keep.kind === "media"
          ? !!savedWeb(keep)
          : !!favorites?.some((entry) => entry.id === keep.id);
      const saveUnavailable = keep.kind === "media" ? !later.data : favorites === null;
      const saveAction = {
        label: saveLabel(saved, keep.kind === "media" ? "For later" : "Saved"),
        group: "keep",
        pressed: saved,
        disabled: !props.connected || busy || saveUnavailable,
        run: () => save(keep, saved),
      };
      return {
        id: `${provider}:${item.id}${item.collection?.index == null ? "" : `:${item.collection.index}`}`,
        url: item.url,
        context: item.collection,
        creator: item.creator,
        source: providerNames[provider],
        title: item.title,
        meta: [item.subtitle, providerNames[provider]].filter(Boolean).join(" · "),
        description: item.description,
        ...facet(item),
        live: item.live,
        collection: collectionLabel(item),
        thumbnail: item.thumbnail,
        ...(item.copies ? { copies: item.copies } : {}),
        primary: {
          label: "Open",
          href: collectionLocation(item),
          run: () => props.onOpenCollection?.(item),
        },
        actions: [
          ...(item.kind === "media"
            ? [
                {
                  label: "Play",
                  group: "play",
                  disabled: !props.canPlay || busy || !props.onCommand,
                  run: () => play(item, true),
                },
                {
                  label: "Play next",
                  group: "play",
                  disabled: busy || !props.onCommand,
                  run: () => play(item, false, "next"),
                },
                {
                  label: "Queue",
                  group: "play",
                  disabled: busy || !props.onCommand,
                  run: () => play(item, false),
                },
                {
                  label: "Play on",
                  group: "play",
                  disabled: !props.canPlay || busy || !props.onCommand,
                  playOn: (on: PlayOn) => play(item, true, undefined, on),
                },
                saveAction,
                ...homeAction(itemTarget(item)),
              ]
            : [
                // An album, set or show plays whole.
                ...(["List", "Album"].includes(collectionLabel(item) ?? "")
                  ? [
                      {
                        label: "Play all",
                        group: "play",
                        disabled: !props.canPlay || busy || !props.onCommand,
                        run: () => play(item, true),
                      },
                      {
                        label: "Queue all",
                        group: "play",
                        disabled: busy || !props.onCommand,
                        run: () => play(item, false),
                      },
                      {
                        label: "Play on",
                        group: "play",
                        disabled: !props.canPlay || busy || !props.onCommand,
                        playOn: (on: PlayOn) => play(item, true, undefined, on),
                      },
                    ]
                  : []),
                ...(pageSection(item) && !saved ? [] : [saveAction]),
                ...homeAction({ provider, url: item.url, title: item.title }),
              ]),
          ...browserActions(item.url, item.title),
          {
            label: "Hide",
            group: "list",
            disabled: !props.connected,
            run: () => void hide(item),
          },
        ],
      };
    });
    const known = props.url
      ? [
          ...(favorites ?? []),
          ...client
            .getQueriesData<InfiniteData<ProviderSearchPage>>({
              queryKey: ["search", "providers", provider],
            })
            .flatMap(([, data]) => data?.pages.flatMap((page) => page.items) ?? []),
        ].filter((item) => item.provider === provider && item.url === props.url)
      : [];
    const canonical = page?.item ?? known[0];
    const selected = canonical && {
      ...canonical,
      collection: props.context ?? canonical.collection,
      thumbnail: canonical.thumbnail ?? known.find((item) => item.thumbnail)?.thumbnail,
      description: canonical.description ?? known.find((item) => item.description)?.description,
      subtitle: canonical.subtitle ?? known.find((item) => item.subtitle)?.subtitle,
    };
    const episodeList =
      selected?.kind === "collection" &&
      !!page?.items.length &&
      page.items.every((item) => item.kind === "media") &&
      ((provider === "streamingcommunity" &&
        /\/titles\/\d+(?:-[\w-]+)?$/.test(new URL(selected.url).pathname)) ||
        (provider === "movies123" &&
          /^\/season\/[\w-]+-\d+\/?$/.test(new URL(selected.url).pathname)) ||
        provider === "animesaturn" ||
        provider === "animeunity");
    const historyItems = history.data?.items ?? [];
    const seasonEpisodes = seasonPage.data?.items.filter((item) => item.kind === "media") ?? [];
    const start =
      selected?.kind === "media"
        ? selected
        : episodeList
          ? nextEpisode(page!.items, historyItems, playingHere || undefined)
          : seasonEpisodes.length
            ? nextEpisode(seasonEpisodes, historyItems, playingHere || undefined)
            : undefined;
    const animeResume =
      selected && ["animesaturn", "animeunity"].includes(provider)
        ? seriesResumeFor(selected, historyItems)
        : undefined;
    const progress =
      animeResume ??
      (start
        ? progressFor(start, historyItems)
        : selected
          ? seriesResumeFor(selected, historyItems)
          : undefined);
    const resume =
      progress?.playable && !progress.watched && progress.position > 0 ? progress : undefined;
    // Keep the saved source identity even when Details selects another list/occurrence.
    const resumeSelection =
      resume &&
      selected?.kind === "media" &&
      start?.collection &&
      (start.collection.url !== resume.collection?.url ||
        (start.collection.index != null && start.collection.index !== resume.collection?.index))
        ? { collection: start.collection, ...(!music ? { quality: props.quality } : {}) }
        : undefined;
    const startItem = (fromStart = false, on?: PlayOn) => {
      if (resume && props.onPlayHistory)
        void action(`Couldn't play ${resume.title}.`, () =>
          playOn.play(
            (on) =>
              props.onPlayHistory!(resume, {
                fromStart,
                on,
                ...(resumeSelection ? { selection: resumeSelection } : {}),
              }),
            on,
          ),
        );
      else if (start) play(start, true, undefined, on, fromStart);
    };
    const keep = selected && keptAs(selected);
    const selectedSaved =
      !!keep &&
      (keep.kind === "media"
        ? !!savedWeb(keep)
        : !!favorites?.some((entry) => entry.id === keep.id));
    // Without the season's episodes yet, Play plays the season from its first.
    const playSeason =
      season && props.onCommand && !start
        ? (on?: PlayOn) =>
            void action(
              `Couldn't play ${season.title}.`,
              () =>
                props.onCommand?.({
                  type: "enqueueProvider",
                  provider,
                  url: season.url,
                  shape: "playlist",
                  ...(season.collection ? { collection: season.collection } : {}),
                  playNow: true,
                  quality: props.quality,
                  ...on,
                }) ?? Promise.resolve(false),
            )
        : undefined;
    // A series names the episode its Play starts: "Resume S1 E1", "Play S1 E2".
    const episode =
      selected?.kind === "media"
        ? undefined
        : resume
          ? episodeLabel(resume)
          : start
            ? episodeLabel(start)
            : playSeason
              ? episodeLabel({ title: "", collection: { ...season!, index: 0 } })
              : undefined;
    const list = (playNow: boolean, on?: PlayOn) =>
      props.onCommand && props.url && page?.items.some((item) => item.kind === "media")
        ? () =>
            void action(
              `Couldn't ${playNow ? "play" : "queue"} ${page.title || selected?.title || providerNames[provider]}.`,
              () =>
                props.onCommand?.({
                  type: "enqueueProvider",
                  provider,
                  url: props.url!,
                  shape: selected?.kind === "media" ? "atom" : "playlist",
                  ...(!playNow
                    ? { title: page.title || selected?.title || providerNames[provider] }
                    : {}),
                  ...(selected?.collection ? { collection: selected.collection } : {}),
                  playNow,
                  quality: props.quality,
                  ...on,
                }) ?? Promise.resolve(false),
            )
        : undefined;
    props.onResults?.(providerNames[provider], {
      page: page ?? undefined,
      count: shown.length,
      loading,
      refreshing: fetching && !!page,
      error: !!error,
      errorMessage: error,
      retry: () => {
        if (props.paged) void single.refetch();
        else if (browse.isFetchNextPageError) void more();
        else void browse.refetch();
      },
      warning: page?.warning,
      more:
        !props.paged && (visible < shown.length || browse.hasNextPage)
          ? () => void more()
          : undefined,
      moreDisabled: !props.connected || fetching,
      hits,
      ...(props.url
        ? {
            collection: {
              context: props.context ?? selected?.collection,
              creator: selected?.creator,
              url: selected?.url ?? props.url,
              title: page?.title || selected?.title || providerNames[provider],
              thumbnail: page?.thumbnail ?? selected?.thumbnail,
              description: page?.description ?? selected?.description ?? progress?.description,
              subtitle: page?.subtitle ?? selected?.subtitle,
              source: providerNames[provider],
              disabled: busy || !props.connected || (!!props.onPlayHistory && history.isLoading),
              single: selected?.kind === "media",
              playAll:
                start || resume ? () => startItem() : playSeason ? () => playSeason() : list(true),
              playOn:
                start || resume
                  ? (on) => startItem(false, on)
                  : (playSeason ?? (list(true) && ((on) => list(true, on)?.()))),
              queueAll:
                selected?.kind === "media" && props.onCommand
                  ? () => play(selected, false)
                  : list(false),
              playNext:
                selected?.kind === "media" && props.onCommand
                  ? () => play(selected, false, "next")
                  : undefined,
              playLabel:
                [resume ? "Resume" : start || playSeason ? "Play" : undefined, episode]
                  .filter(Boolean)
                  .join(" ") || undefined,
              next: selected?.kind !== "media" && !episode ? (resume ?? start)?.title : undefined,
              position: resume?.position,
              duration:
                resume?.duration ??
                (selected?.kind === "media" && !selected.live ? selected.duration : undefined),
              fromStart: resume ? () => startItem(true) : undefined,
              // A page's section opens from that page; it isn't something to keep (one saved before can still go).
              save:
                keep && (!pageSection(keep) || selectedSaved)
                  ? () => save(keep, selectedSaved)
                  : undefined,
              saved: selectedSaved,
              saveDisabled: keep?.kind === "media" ? !later.data : favorites === null,
            },
          }
        : {}),
    });
  }, [
    props.url,
    props.paged,
    props.connected,
    JSON.stringify(props.context),
    destinations,
    page,
    visible,
    favorites,
    follows,
    isHidden,
    later.data,
    history.data,
    history.isLoading,
    seasonPage.data,
    playingHere,
    busy,
    loading,
    fetching,
    error,
    browse.hasNextPage,
    props.onResults,
    props.canPlay,
    props.onCommand,
    props.quality,
    props.onOpenCollection,
    props.onPlayHistory,
  ]);
  return null;
}
