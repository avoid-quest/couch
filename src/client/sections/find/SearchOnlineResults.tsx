import type { LucideIcon } from "lucide-react";
import { errorText } from "@/error-text";
import { browserActions } from "@/original-page";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type InfiniteQueryObserverResult,
  type QueryClient,
} from "@tanstack/react-query";
import { collectionLocation } from "@/detail-navigation";
import { providerCollectionCursor } from "@/collection-pagination";
import type { Action } from "../../../shared/protocol";
import type { ForLaterItem } from "../../../shared/for-later";
import type { CollectionLink, MediaCollection, CoverSizes } from "../../../shared/media";
import type { ProviderId, ProviderItem, VideoQuality } from "../../../shared/providers";
import {
  linkTarget,
  mediaIdentity,
  pageSection,
  providerMediaPage,
  providerShape,
} from "../../../shared/providers";
import {
  providerBrowseQuery,
  providerPageQuery,
  providerFavoritesQuery,
  type ProviderSearchPage,
} from "@/api/providers";
import { forLaterQuery } from "@/api/for-later";
import { useHidden } from "@/api/hidden";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useRemovals } from "@/sections/saved/removals";
import { apiFetch } from "@/api/client";
import { historyQuery } from "@/api/progress";
import { usePlayOn } from "@/components/PlayOn";
import { useOptionalSessionGate } from "@/session/session-context";
import { failed, type About } from "@/toasts";
import type { MenuAction } from "@/components/RowMenu";
import { listsPlaying, nextEpisode, progressFor, seriesResumeFor } from "./provider-progress";
import type { GuideChannel } from "../../../shared/iptv";
import type { HistoryItem } from "../../../shared/viewing";
import { collectionLinks } from "@/collection-target";
import { linkPlays } from "@/pasted-link";
import { episodeLabel } from "@/media-caption";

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
  };
  context?: MediaCollection;
  creator?: CollectionLink;
  /** What an openable hit is, shown instead of a length. */
  collection?: "Channel" | "List" | "Album" | "Series" | "Season" | "Programme";
  thumbnail?: string;
  images?: CoverSizes;
  video?: boolean;
  /** The recording's pages on other sources, and the sources whose copies search folded into this hit. */
  copies?: string[];
  also?: string[];
  /** A Live TV channel, whose logo Core serves behind the device's credentials. */
  channel?: GuideChannel;
  /** The house has it: saved, played or up next (useHouseHits). */
  held?: true;
  /** Couch identified it: its press searches for it. */
  identified?: true;
  /** What stands for it when it has no picture of its own. */
  sign?: LucideIcon;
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
  images?: CoverSizes;
  description?: string;
  subtitle?: string;
  single?: boolean;
  playLabel?: string;
  position?: number;
  duration?: number | null;
  fromStart?: () => void;
  playAll?: () => void;
  playOn?: (on: PlayOutput[]) => void;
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
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
/**
 * Actions from a result list, for this connection: a reconnect or another Core ends what was started, and a failure
 * that outlives it isn't reported. `action` runs one at a time; `start`, for Play, doesn't mind another running and
 * only ignores a second press on what it's already starting (`target`). `lifetime` is the connection's, unset while
 * offline.
 */
export function useSearchAction(
  props: Pick<SearchPlaybackProps, "origin" | "token" | "connected">,
) {
  const [busy, setBusy] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  // Debounced summaries can still call online actions after a disconnect.
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = props.connected ? controller : null;
    setBusy(false);
    return () => controller.abort();
  }, [props.origin, props.token, props.connected]);
  type Failure = { what: string; about: About };
  type Work = (signal: AbortSignal) => Promise<boolean | void>;
  async function attempt(signal: AbortSignal, failure: Failure, work: Work, again: () => void) {
    try {
      await work(signal);
    } catch (reason) {
      if (!signal.aborted) failed(failure.what, reason, { about: failure.about, retry: again });
    }
  }
  const starting = useRef(new Set<string>());
  /**
   * `target` is the single item it plays, which a second press while it starts would play twice. A list has none: Core
   * lets a newer Play replace one that still loads, so the last press counts.
   */
  async function start(target: string | undefined, failure: Failure, work: Work) {
    const signal = lifetime.current?.signal;
    if (!props.connected || !signal || signal.aborted) return;
    if (target !== undefined && starting.current.has(target)) return;
    if (target !== undefined) starting.current.add(target);
    await attempt(signal, failure, work, () => void start(target, failure, work));
    if (target !== undefined) starting.current.delete(target);
  }
  async function action(failure: Failure, work: Work) {
    const signal = lifetime.current?.signal;
    if (busy || !props.connected || !signal || signal.aborted) return;
    setBusy(true);
    await attempt(signal, failure, work, () => void action(failure, work));
    if (!signal.aborted) setBusy(false);
  }
  return { busy, lifetime, action, start };
}
import { collectionLabel } from "./collection-label";
export { collectionLabel };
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
  /** Reads the page again this often (ms) while it shows. Twitch, whose streams start and stop, has its own pace. */
  refreshEvery?: number;
  cursor?: string;
  context?: MediaCollection;
  onPlayHistory?: (
    item: HistoryItem,
    options: { fromStart?: boolean; on?: PlayOutput[] },
  ) => Promise<boolean>;
};
const emptyItems: ProviderItem[] = [];
const emptyHits: SearchHit[] = [];
const isMusicProvider = (provider: ProviderId) =>
  ["bandcamp", "soundcloud", "mixcloud", "spotify", "archives"].includes(provider);

export type SharedOnlineCatalogs = {
  savedByUrl: Map<string, ForLaterItem>;
  laterReady: boolean;
  favoriteIds: Set<string> | null;
  isHidden: ReturnType<typeof useHidden>["isHidden"];
  hide: ReturnType<typeof useHidden>["hide"];
  homeVerb: ReturnType<typeof useHomeVerb>;
  removals: ReturnType<typeof useRemovals>;
};

function mergeBrowsePages(
  data: InfiniteData<ProviderSearchPage> | undefined,
): ProviderSearchPage | null {
  if (!data?.pages.length) return null;
  const pages = data.pages,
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
  const [firstPage] = pages;
  if (!firstPage) return null;
  const warning = [...new Set(pages.flatMap((part) => (part.warning ? [part.warning] : [])))].join(
    " ",
  );
  return {
    ...firstPage,
    items,
    nextCursor: pages.at(-1)?.nextCursor,
    ...(warning ? { warning } : {}),
  };
}

type ProviderActs = {
  play: (
    item: ProviderItem,
    playNow: boolean,
    placement?: "next",
    on?: PlayOutput[],
    fromStart?: boolean,
  ) => void;
  save: (item: ProviderItem, saved: boolean) => void;
  hide: ReturnType<typeof useHidden>["hide"];
  onOpenCollection?: (item: ProviderItem) => void;
};

function createProviderCommands({
  client,
  credentials,
  music,
  quality,
  savedByUrl,
  removals,
  onCommand,
  onEnqueued,
  start,
  action,
}: {
  client: QueryClient;
  credentials: Pick<SearchPlaybackProps, "origin" | "token">;
  music: boolean;
  quality: VideoQuality;
  savedByUrl: Map<string, ForLaterItem>;
  removals: ReturnType<typeof useRemovals>;
  onCommand?: (action: Action) => Promise<boolean>;
  onEnqueued?: () => void;
  start: ReturnType<typeof useSearchAction>["start"];
  action: ReturnType<typeof useSearchAction>["action"];
}) {
  function play(
    item: ProviderItem,
    playNow: boolean,
    placement?: "next",
    on?: PlayOutput[],
    fromStart = false,
  ) {
    const send = async (signal: AbortSignal) => {
      const ok = await onCommand?.({
        type: "enqueueProvider",
        provider: item.provider,
        url: item.url,
        shape: providerShape(item),
        title: item.title,
        thumbnail: item.thumbnail,
        ...(item.collection ? { collection: item.collection } : {}),
        ...(!music ? { quality } : {}),
        playNow,
        ...(fromStart ? { fromStart } : {}),
        ...(placement ? { placement } : {}),
        ...(on ? { outputs: on } : {}),
      });
      if (ok && !signal.aborted) onEnqueued?.();
      return ok ?? false;
    };
    const single = item.kind === "media" ? `${item.url} ${playOnQuery(on)}` : undefined;
    if (playNow) void start(single, { what: "Couldn't play", about: item }, send);
    else void action({ what: "Couldn't queue", about: item }, send);
  }
  function save(item: ProviderItem, saved: boolean) {
    void action(
      { what: saved ? "Couldn't remove" : "Couldn't save", about: item },
      async (signal) => {
        if (item.kind === "media") {
          const existing = savedByUrl.get(item.url);
          if (existing) return removals.fromLater(existing);
          let collection = item.collection;
          if (collection?.index !== undefined) {
            // AnimeUnity pages use displayed number ranges, which can combine several episodes. The item's own provider
            // refreshes it: Radio archives' Radio Alhara mixes are Mixcloud's.
            const episodePage = item.provider === "animeunity";
            const fresh = await client.fetchQuery({
              ...providerPageQuery(
                credentials,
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
          await readSearch(credentials, "/api/for-later", signal, {
            method: "POST",
            body: JSON.stringify({
              reference: {
                kind: "web",
                url: item.url,
                title: item.title,
                ...(collection
                  ? {
                      collection: {
                        url: collection.url,
                        ...(collection.index === undefined ? {} : { index: collection.index }),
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
          });
          if (!signal.aborted) await client.invalidateQueries({ queryKey: ["for-later"] });
        } else {
          if (saved) return removals.fromFavorites({ kind: "provider", item });
          await readSearch(credentials, "/api/providers/favorites", signal, {
            method: "POST",
            body: JSON.stringify({ item }),
          });
          if (!signal.aborted)
            await client.invalidateQueries({ queryKey: ["providers", "favorites"] });
        }
      },
    );
  }
  return { play, save };
}

function buildProviderHits({
  visibleShown,
  provider,
  music,
  mediaSaved,
  mediaReady,
  collectionFavs,
  collectionHomeVerb,
  collectionPageItem,
  connected,
  busy,
  canPlay,
  hasCommand,
  acts,
}: {
  visibleShown: ProviderItem[];
  provider: ProviderId;
  music: boolean;
  mediaSaved: Map<string, ForLaterItem> | null;
  mediaReady: boolean;
  collectionFavs: Set<string> | null;
  collectionHomeVerb: ReturnType<typeof useHomeVerb> | null;
  collectionPageItem: ProviderItem | undefined;
  connected: boolean;
  busy: boolean;
  canPlay: boolean;
  hasCommand: boolean;
  acts: { current: ProviderActs };
}): SearchHit[] {
  if (!visibleShown.length) return emptyHits;
  return visibleShown.map((item) => {
    const saved =
      item.kind === "media" ? !!mediaSaved?.has(item.url) : !!collectionFavs?.has(item.id);
    const saveUnavailable = item.kind === "media" ? !mediaReady : collectionFavs === null;
    const saveAction = {
      label: saved ? "Saved" : "Save",
      pressed: saved,
      disabled: !connected || busy || saveUnavailable,
      run: () => acts.current.save(item, saved),
    };
    const label = collectionLabel(item);
    return {
      id: `${provider}:${item.id}${item.collection?.index == null ? "" : `:${item.collection.index}`}`,
      url: item.url,
      context: item.collection,
      creator: item.creator,
      source: providerNames[provider],
      title: item.title,
      meta: [item.subtitle, providerNames[provider]].filter(Boolean).join(" · "),
      description: item.description,
      kind: music ? "Music" : item.kind !== "media" ? "Channels" : item.live ? "Stream" : "Video",
      duration: item.duration,
      live: item.live,
      collection: label,
      thumbnail: item.thumbnail,
      images: item.images,
      ...(item.copies ? { copies: item.copies } : {}),
      primary: {
        label: "Open",
        href: collectionLocation(item),
        run: () => acts.current.onOpenCollection?.(item),
      },
      actions: [
        ...(item.kind === "media"
          ? [
              {
                label: "Play",
                disabled: !canPlay || !hasCommand,
                run: () => acts.current.play(item, true),
              },
              {
                label: "Play on",
                disabled: !canPlay || busy || !hasCommand,
                soundOnly: music,
                playOn: (on: PlayOutput[]) => acts.current.play(item, true, undefined, on),
              },
              {
                label: "Play next",
                disabled: busy || !hasCommand,
                run: () => acts.current.play(item, false, "next"),
              },
              {
                label: "Queue",
                disabled: busy || !hasCommand,
                run: () => acts.current.play(item, false),
              },
              saveAction,
            ]
          : [
              // An album, set or show plays whole.
              ...(["List", "Album"].includes(label ?? "")
                ? [
                    {
                      label: "Play all",
                      disabled: !canPlay || busy || !hasCommand,
                      run: () => acts.current.play(item, true),
                    },
                    {
                      label: "Play on",
                      disabled: !canPlay || busy || !hasCommand,
                      soundOnly: music,
                      playOn: (on: PlayOutput[]) => acts.current.play(item, true, undefined, on),
                    },
                    {
                      label: "Play next",
                      disabled: busy || !hasCommand,
                      run: () => acts.current.play(item, false, "next"),
                    },
                    {
                      label: "Queue all",
                      disabled: busy || !hasCommand,
                      run: () => acts.current.play(item, false),
                    },
                  ]
                : []),
              ...(pageSection(item) && !saved ? [] : [saveAction]),
              ...(collectionHomeVerb ? collectionHomeVerb(item, collectionPageItem) : []),
            ]),
        ...browserActions(item.url),
        { label: "Hide", disabled: !connected, run: () => void acts.current.hide(item) },
      ],
    };
  });
}

// Once settled results are on screen, background polls (Twitch's 20 s refresh) only re-render when data, errors or pagination change.
const settledBrowseProps: Array<keyof InfiniteQueryObserverResult> = [
  "data",
  "error",
  "isPlaceholderData",
  "hasNextPage",
  "isFetchingNextPage",
];
const loadingBrowseProps: Array<keyof InfiniteQueryObserverResult> = [
  ...settledBrowseProps,
  "isFetching",
];

/**
 * One provider's search query for `useSearch`, sharing the house catalogs and action state so searching 12 providers
 * mounts only their 12 browse queries instead of duplicating favorites, saved, hidden and home observers per source.
 */
export function useOnlineSearchSource({
  provider,
  query,
  enabled,
  carried,
  origin,
  token,
  connected,
  canPlay,
  active,
  quality,
  onCommand,
  onOpenCollection,
  catalogs,
  actions,
}: {
  provider: ProviderId;
  query: string;
  enabled: boolean;
  carried: boolean;
  origin: string;
  token: string;
  connected: boolean;
  canPlay: boolean;
  active: boolean;
  quality: VideoQuality;
  onCommand?: (action: Action) => Promise<boolean>;
  onOpenCollection?: (item: ProviderItem) => void;
  catalogs: SharedOnlineCatalogs;
  actions: ReturnType<typeof useSearchAction>;
}): SearchResultSummary | undefined {
  const client = useQueryClient();
  const credentials = useMemo(() => ({ origin, token }), [origin, token]);
  const request = useMemo(() => ({ query }), [query]);
  const visibleKey = `${origin}\0${token}\0${query}`;
  const settled = useRef({ key: "", ready: false });
  const refetchInterval = enabled && connected && active && provider === "twitch" ? 20_000 : false;
  const browse = useInfiniteQuery({
    ...providerBrowseQuery(credentials, provider, request),
    enabled: enabled && connected,
    placeholderData: carried ? keepPreviousData : undefined,
    refetchInterval,
    refetchIntervalInBackground: false,
    refetchOnMount: true,
    notifyOnChangeProps:
      provider === "twitch"
        ? () =>
            settled.current.key === visibleKey && settled.current.ready
              ? settledBrowseProps
              : loadingBrowseProps
        : undefined,
  });
  const page = useMemo(
    () => (enabled ? mergeBrowsePages(browse.data) : null),
    [enabled, browse.data],
  );
  const isCarried = browse.isPlaceholderData;
  useLayoutEffect(() => {
    settled.current = { key: visibleKey, ready: enabled && !!page && !isCarried };
  }, [visibleKey, enabled, page, isCarried]);
  // Only read isFetching while waiting for results so settled background polls (Twitch) don't re-render when data is unchanged.
  const loading = enabled && (!page || isCarried) && browse.isFetching;
  const error = enabled && browse.error ? errorText(browse.error) : "";
  const [visibleState, setVisibleState] = useState({ key: visibleKey, count: 60 });
  if (visibleState.key !== visibleKey) setVisibleState({ key: visibleKey, count: 60 });
  const visible = Math.max(visibleState.count, page?.items.length ?? 0);
  const shown = useMemo(
    () => (page ? page.items.filter((item) => !catalogs.isHidden(item)) : emptyItems),
    [page, catalogs.isHidden],
  );
  const visibleShown = useMemo(() => shown.slice(0, visible), [shown, visible]);
  const music = isMusicProvider(provider);
  const { play, save } = createProviderCommands({
    client,
    credentials,
    music,
    quality,
    savedByUrl: catalogs.savedByUrl,
    removals: catalogs.removals,
    onCommand,
    start: actions.start,
    action: actions.action,
  });
  const acts = useRef<ProviderActs>({
    play,
    save,
    hide: catalogs.hide,
    onOpenCollection,
  });
  useLayoutEffect(() => {
    acts.current = { play, save, hide: catalogs.hide, onOpenCollection };
  });
  const hasMedia = visibleShown.some((item) => item.kind === "media");
  const hasNonMedia = visibleShown.some((item) => item.kind !== "media");
  const hasCommand = !!onCommand;
  const mediaSaved = hasMedia ? catalogs.savedByUrl : null;
  const mediaReady = hasMedia && catalogs.laterReady;
  const collectionFavs = hasNonMedia ? catalogs.favoriteIds : null;
  const collectionHomeVerb = hasNonMedia ? catalogs.homeVerb : null;
  const collectionPageItem = hasNonMedia ? page?.item : undefined;
  const hits = useMemo(
    () =>
      buildProviderHits({
        visibleShown,
        provider,
        music,
        mediaSaved,
        mediaReady,
        collectionFavs,
        collectionHomeVerb,
        collectionPageItem,
        connected,
        busy: actions.busy,
        canPlay,
        hasCommand,
        acts,
      }),
    [
      visibleShown,
      provider,
      music,
      mediaSaved,
      mediaReady,
      collectionFavs,
      collectionHomeVerb,
      collectionPageItem,
      connected,
      actions.busy,
      canPlay,
      hasCommand,
    ],
  );
  async function more() {
    if (!page || browse.isFetchingNextPage || loading || !connected) return;
    if (visible < shown.length) {
      setVisibleState((current) => ({ ...current, count: visible + 6 }));
      return;
    }
    if (!browse.hasNextPage) return;
    const signal = actions.lifetime.current?.signal;
    const result = await browse.fetchNextPage({ cancelRefetch: false });
    if (!signal?.aborted && !result.isError)
      setVisibleState((current) => ({ ...current, count: visible + 6 }));
  }
  const controls = useRef({ more, browse });
  useLayoutEffect(() => {
    controls.current = { more, browse };
  });
  const hasMore = visible < shown.length || browse.hasNextPage;
  const moreDisabled = !connected || loading || browse.isFetchingNextPage;
  return useMemo<SearchResultSummary | undefined>(() => {
    if (!enabled || (!connected && !page)) return undefined;
    if (loading && !hits.length && !error && !page?.warning && !hasMore && !page) return undefined;
    return {
      page: page ?? undefined,
      count: shown.length,
      loading,
      error: !!error,
      errorMessage: error,
      retry: () => {
        if (controls.current.browse.isFetchNextPageError) void controls.current.more();
        else void controls.current.browse.refetch();
      },
      warning: page?.warning,
      more: hasMore ? () => void controls.current.more() : undefined,
      moreDisabled,
      hits,
    };
  }, [enabled, connected, page, shown.length, loading, error, hasMore, moreDisabled, hits]);
}

export function SearchOnlineResults(props: Props) {
  const key = JSON.stringify([
    props.origin,
    props.token,
    props.provider,
    props.query,
    props.url,
    props.cursor,
  ]);
  return props.url ? (
    <CollectionOnlineResults key={key} {...props} />
  ) : (
    <OnlineResults key={key} {...props} />
  );
}
function CollectionOnlineResults(props: Props) {
  const playOn = usePlayOn();
  const state = useOptionalSessionGate()?.state;
  // The episode this window's Playback plays, here or on the TV, is in the player, so a series' Play offers the next
  // one.
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  const playingHere =
    !!state?.player &&
    ["loading", "playing", "paused"].includes(state.player.status) &&
    current?.source.startsWith("web:")
      ? mediaIdentity(providerMediaPage(current.source.slice(4)) ?? current.source.slice(4))
      : undefined;
  return <OnlineResults {...props} playOn={playOn} playingHere={playingHere} />;
}
function OnlineResults(
  props: Props & { playOn?: ReturnType<typeof usePlayOn>; playingHere?: string },
) {
  const { provider, playingHere } = props;
  const client = useQueryClient();
  const request = props.url ? { url: props.url } : { query: props.query };
  // Active controls presentation (Twitch's live refresh), not whether the source is searched.
  const refetchInterval =
    props.connected && props.active
      ? provider === "twitch"
        ? 20_000
        : (props.refreshEvery ?? false)
      : false;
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
  const page = useMemo<ProviderSearchPage | null>(
    () => (props.paged ? (single.data ?? null) : mergeBrowsePages(browse.data)),
    [browse.data, single.data, props.paged],
  );
  const fetching = props.connected && (props.paged ? single.isFetching : browse.isFetching);
  const loading = fetching && !page;
  const failure = props.paged ? single.error : browse.error;
  const error = failure ? errorText(failure) : "";
  const [visible, setVisible] = useState(() => Math.max(60, page?.items.length ?? 0));
  const kept = useQuery({
    ...providerFavoritesQuery(props),
    enabled: props.connected,
    retry: false,
  });
  const favorites = kept.error ? null : (kept.data?.favorites ?? null);
  const favoriteIds = useMemo(
    () => (favorites ? new Set(favorites.map((entry) => entry.id)) : null),
    [favorites],
  );
  const later = useQuery({ ...forLaterQuery(props), enabled: props.connected, retry: false });
  const savedByUrl = useMemo(() => {
    const map = new Map<string, ForLaterItem>();
    for (const entry of later.data?.items ?? []) {
      if (entry.url) map.set(entry.url, entry);
    }
    return map;
  }, [later.data?.items]);
  // The one place provider items become hits, so Hide reaches Search, source pages and Home alike.
  const { isHidden, hide } = useHidden(props, props.connected);
  const homeVerb = useHomeVerb();
  // What the page shows: "More" counts these, not what is hidden.
  const shown = useMemo(
    () => (page ? page.items.filter((item) => !isHidden(item)) : emptyItems),
    [page, isHidden],
  );
  const visibleShown = useMemo(
    () => (props.paged ? shown : shown.slice(0, visible)),
    [shown, props.paged, visible],
  );
  const history = useQuery({
    ...historyQuery(props, provider),
    enabled: props.connected && !!props.url && !!props.onPlayHistory,
  });
  // A series of seasons starts from the season its latest played episode is in, else the first: its next episode plays.
  const seasons =
    props.url &&
    props.paged &&
    page?.items.length &&
    page.items.every(
      (item) =>
        item.kind === "collection" && /\b(?:season|stagione)\b/i.test(`${item.title} ${item.url}`),
    )
      ? page.items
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
  const savedWeb = (item: ProviderItem) => savedByUrl.get(item.url);
  const { busy, lifetime, action, start } = useSearchAction(props);
  const removals = useRemovals(props);
  // Only presentation state is retained locally. Query owns pages, requests,
  // errors and retries, so changing a query or connection retires its reads.
  const music = isMusicProvider(provider);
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
  const { play, save } = createProviderCommands({
    client,
    credentials: props,
    music,
    quality: props.quality,
    savedByUrl,
    removals,
    onCommand: props.onCommand,
    onEnqueued: props.onEnqueued,
    start,
    action,
  });
  const acts = useRef<ProviderActs>({ play, save, hide, onOpenCollection: props.onOpenCollection });
  useLayoutEffect(() => {
    acts.current = { play, save, hide, onOpenCollection: props.onOpenCollection };
  });
  const hasMedia = visibleShown.some((item) => item.kind === "media");
  const hasNonMedia = visibleShown.some((item) => item.kind !== "media");
  const hasCommand = !!props.onCommand;
  const mediaSaved = hasMedia ? savedByUrl : null;
  const mediaReady = hasMedia && !!later.data;
  const collectionFavs = hasNonMedia ? favoriteIds : null;
  const collectionHomeVerb = hasNonMedia ? homeVerb : null;
  const collectionPageItem = hasNonMedia ? page?.item : undefined;
  const hits = useMemo(
    () =>
      buildProviderHits({
        visibleShown,
        provider,
        music,
        mediaSaved,
        mediaReady,
        collectionFavs,
        collectionHomeVerb,
        collectionPageItem,
        connected: props.connected,
        busy,
        canPlay: props.canPlay,
        hasCommand,
        acts,
      }),
    [
      visibleShown,
      provider,
      music,
      mediaSaved,
      mediaReady,
      collectionFavs,
      collectionHomeVerb,
      collectionPageItem,
      props.connected,
      busy,
      props.canPlay,
      hasCommand,
    ],
  );
  const contextKey = props.url ? JSON.stringify(props.context) : "";
  useLayoutEffect(() => {
    const pageUrl = props.url;
    let collection: SearchCollection | undefined;
    if (pageUrl) {
      const known = [
        ...(favorites ?? []),
        ...client
          .getQueriesData<InfiniteData<ProviderSearchPage>>({
            queryKey: ["search", "providers", provider],
          })
          .flatMap(([, data]) => data?.pages.flatMap((part) => part.items) ?? []),
      ].filter((item) => item.provider === provider && item.url === pageUrl);
      const canonical = page?.item ?? known[0];
      const selected = canonical && {
        ...canonical,
        collection: props.context ?? canonical.collection,
        thumbnail: canonical.thumbnail ?? known.find((item) => item.thumbnail)?.thumbnail,
        images: canonical.images ?? known.find((item) => item.thumbnail)?.images,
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
      const episodes = episodeList && page ? page.items : seasonEpisodes;
      // While one of these episodes plays, Play offers only the one after it, never a resume of it or an earlier one.
      const afterPlaying =
        selected?.kind !== "media" && listsPlaying(episodes, playingHere || undefined);
      // A live Twitch channel's Play plays its stream (the channel's first item); its past broadcasts stay listed.
      const liveNow =
        provider === "twitch" && selected?.kind === "channel" && page?.items[0]?.live
          ? page.items[0]
          : undefined;
      const start =
        selected?.kind === "media"
          ? selected
          : liveNow
            ? liveNow
            : episodes.length
              ? nextEpisode(episodes, historyItems, playingHere || undefined)
              : undefined;
      const animeResume =
        selected && !afterPlaying && ["animesaturn", "animeunity"].includes(provider)
          ? seriesResumeFor(selected, historyItems)
          : undefined;
      const progress =
        animeResume ??
        (start
          ? progressFor(start, historyItems)
          : selected && !afterPlaying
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
      const onPlayHistory = props.onPlayHistory;
      const playOn = props.playOn;
      const startItem = (fromStart = false, on?: PlayOutput[]) => {
        if (resume && onPlayHistory && playOn)
          void action({ what: "Couldn't play", about: resume }, () =>
            playOn.play(
              (outputs) =>
                onPlayHistory(resume, {
                  fromStart,
                  on: outputs,
                  ...(resumeSelection ? { selection: resumeSelection } : {}),
                }),
              on,
            ),
          );
        else if (start) play(start, true, undefined, on, fromStart);
      };
      const selectedSaved =
        !!selected &&
        (selected.kind === "media" ? !!savedWeb(selected) : !!favoriteIds?.has(selected.id));
      // Without the season's episodes yet, Play plays the season from its first.
      const playSeason =
        season && props.onCommand && !start && !afterPlaying
          ? (on?: PlayOutput[]) =>
              void action(
                { what: "Couldn't play", about: season },
                () =>
                  props.onCommand?.({
                    type: "enqueueProvider",
                    provider,
                    url: season.url,
                    shape: "playlist",
                    ...(season.collection ? { collection: season.collection } : {}),
                    playNow: true,
                    quality: props.quality,
                    ...(on ? { outputs: on } : {}),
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
              : playSeason && season
                ? episodeLabel({ title: "", collection: { ...season, index: 0 } })
                : undefined;
      const list = (playNow: boolean, on?: PlayOutput[], placement?: "next") =>
        props.onCommand &&
        linkPlays(linkTarget(pageUrl)) &&
        page?.items.some((item) => item.kind === "media")
          ? () =>
              void action(
                {
                  what: playNow ? "Couldn't play" : "Couldn't queue",
                  about: {
                    title: page.title || selected?.title || providerNames[provider],
                    thumbnail: page.thumbnail ?? selected?.thumbnail,
                  },
                },
                () =>
                  props.onCommand?.({
                    type: "enqueueProvider",
                    provider,
                    url: pageUrl,
                    shape: selected?.kind === "media" ? "atom" : "playlist",
                    ...(!playNow
                      ? { title: page.title || selected?.title || providerNames[provider] }
                      : {}),
                    ...(selected?.collection ? { collection: selected.collection } : {}),
                    playNow,
                    quality: props.quality,
                    ...(on ? { outputs: on } : {}),
                    ...(placement ? { placement } : {}),
                  }) ?? Promise.resolve(false),
              )
          : undefined;
      collection = {
        context: props.context ?? selected?.collection,
        creator: selected?.creator,
        url: selected?.url ?? pageUrl,
        title: page?.title || selected?.title || providerNames[provider],
        thumbnail: page?.thumbnail ?? selected?.thumbnail,
        images: page?.images ?? selected?.images,
        description: page?.description ?? selected?.description ?? progress?.description,
        subtitle: page?.subtitle ?? selected?.subtitle,
        source: providerNames[provider],
        disabled: busy || !props.connected || (!!props.onPlayHistory && history.isLoading),
        single: selected?.kind === "media",
        // With its last episode playing, there is nothing after it to play: never the series again from its
        // first.
        playAll:
          start || resume
            ? () => startItem()
            : playSeason
              ? () => playSeason()
              : afterPlaying
                ? undefined
                : list(true),
        playOn:
          start || resume
            ? (on) => startItem(false, on)
            : (playSeason ??
              (!afterPlaying && list(true) ? (on) => list(true, on)?.() : undefined)),
        queueAll:
          selected?.kind === "media" && props.onCommand ? () => play(selected, false) : list(false),
        playNext:
          selected?.kind === "media" && props.onCommand
            ? () => play(selected, false, "next")
            : list(false, undefined, "next"),
        playLabel:
          [resume ? "Resume" : start || playSeason ? "Play" : undefined, episode]
            .filter(Boolean)
            .join(" ") || undefined,
        position: resume?.position,
        duration:
          resume?.duration ??
          (selected?.kind === "media" && !selected.live ? selected.duration : undefined),
        fromStart: resume ? () => startItem(true) : undefined,
        // A page's section opens from that page; it isn't something to keep (one saved before can still go).
        save:
          selected && (!pageSection(selected) || selectedSaved)
            ? () => save(selected, selectedSaved)
            : undefined,
        saved: selectedSaved,
        saveDisabled: selected?.kind === "media" ? !later.data : favorites === null,
      };
    }
    props.onResults?.(providerNames[provider], {
      page: page ?? undefined,
      count: shown.length,
      loading,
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
      ...(collection ? { collection } : {}),
    });
  }, [
    props.url,
    props.paged,
    props.connected,
    contextKey,
    page,
    shown.length,
    visible,
    hits,
    props.url ? favorites : null,
    props.url ? later.data : undefined,
    props.url ? history.data : undefined,
    props.url ? history.isLoading : false,
    props.url ? seasonPage.data : undefined,
    props.url ? playingHere : undefined,
    busy,
    loading,
    fetching,
    error,
    browse.hasNextPage,
    props.onResults,
    props.onCommand,
    props.quality,
    props.onPlayHistory,
  ]);
  return null;
}
