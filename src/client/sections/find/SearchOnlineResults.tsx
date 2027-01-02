import {
  keepPreviousData,
  useInfiniteQuery,
  type InfiniteData,
  type InfiniteQueryObserverResult,
  useQuery,
} from "@tanstack/react-query";
import { Predicate } from "effect";
import type { LucideIcon } from "lucide-react";
import { useLayoutEffect, useMemo, useRef } from "react";

import { useHidden } from "@/api/hidden";
import {
  providerBrowseQuery,
  type ProviderSearchPage,
  providerPageQuery,
} from "@/api/providers";
import type { MenuAction } from "@/components/RowMenu";
import { collectionLocation } from "@/detail-navigation";
import { errorText } from "@/error-text";
import { useLatest } from "@/latest";
import { useLifetime } from "@/lifetime";
import { browserActions } from "@/original-page";
import { useHomeVerb } from "@/sections/home/home-rows";
import { type Save, useSave } from "@/sections/saved/save";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { useStateFor } from "@/state-for";
import { failed } from "@/toasts";

import type { GuideChannel } from "../../../shared/iptv";
import type {
  CollectionLink,
  MediaCollection,
  CoverSizes,
} from "../../../shared/media";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import type { Action } from "../../../shared/protocol";
import {
  type ProviderId,
  type ProviderItem,
  type VideoQuality,
  pageSection,
  providerShape,
  providerNames,
} from "../../../shared/providers";
import { collectionLabel } from "./collection-label";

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
  isWatched?: boolean;
  isEpisode?: boolean;
  logo?: boolean;
  context?: MediaCollection;
  creator?: CollectionLink;
  collection?: "Channel" | "List" | "Album" | "Series" | "Season" | "Programme";
  thumbnail?: string;
  images?: CoverSizes;
  video?: boolean;
  copies?: string[];
  also?: string[];
  channel?: GuideChannel;
  held?: true;
  identified?: true;
  sign?: LucideIcon;
  primary: {
    label: string;
    disabled?: boolean;
    run: () => void;
    href?: string;
  };
  actions: MenuAction[];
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
type Work = (signal: AbortSignal) => Promise<boolean | void>;
async function attempt(
  signal: AbortSignal,
  failure: string,
  work: Work,
  again: () => void
) {
  try {
    await work(signal);
  } catch (reason) {
    if (!signal.aborted) failed(failure, reason, { retry: again });
  }
}

export function useSearchAction(
  props: Pick<SearchPlaybackProps, "origin" | "token" | "connected">,
  page = ""
) {
  const key = JSON.stringify([
    props.origin,
    props.token,
    props.connected,
    page,
  ]);
  const lifetime = useLifetime(key);
  const [busy, setBusy] = useStateFor(key, () => false);
  const starting = useRef(new Map<string, AbortSignal>());
  async function start(
    target: string | undefined,
    failure: string,
    work: Work
  ) {
    const signal = lifetime.current?.signal;
    if (!props.connected || !signal || signal.aborted) return;
    if (target !== undefined) {
      if (starting.current.get(target) === signal) return;
      starting.current.set(target, signal);
    }
    await attempt(
      signal,
      failure,
      work,
      () => void start(target, failure, work)
    );
    if (target !== undefined && starting.current.get(target) === signal)
      starting.current.delete(target);
  }
  async function action(failure: string, work: Work) {
    const signal = lifetime.current?.signal;
    if (busy || !props.connected || !signal || signal.aborted) return;
    setBusy(true);
    await attempt(signal, failure, work, () => void action(failure, work));
    if (!signal.aborted) setBusy(false);
  }
  return { busy, lifetime, action, start };
}
export { collectionLabel };
const emptyItems: ProviderItem[] = [];
const emptyHits: SearchHit[] = [];
export const isMusicProvider = (provider: ProviderId) =>
  ["bandcamp", "soundcloud", "mixcloud", "spotify", "archives"].includes(
    provider
  );

export type SharedOnlineCatalogs = {
  save: Save;
  isHidden: ReturnType<typeof useHidden>["isHidden"];
  hide: ReturnType<typeof useHidden>["hide"];
  homeVerb: ReturnType<typeof useHomeVerb>;
};

function mergeBrowsePages(
  data: InfiniteData<ProviderSearchPage> | undefined
): ProviderSearchPage | null {
  if (!data?.pages.length) return null;
  const pages = data.pages,
    items: ProviderItem[] = [],
    ids = new Set<string>();
  for (const part of pages)
    for (const item of part.items) {
      const id = Predicate.isNullish(item.collection?.index)
        ? item.id
        : `${item.id}:${item.collection.url}:${item.collection.index}`;
      if (!ids.has(id)) {
        ids.add(id);
        items.push(item);
      }
    }
  const [firstPage] = pages;
  if (!firstPage) return null;
  const warning = [
    ...new Set(pages.flatMap((part) => (part.warning ? [part.warning] : []))),
  ].join(" ");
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
    fromStart?: boolean
  ) => void;
  hide: ReturnType<typeof useHidden>["hide"];
  onOpenCollection?: (item: ProviderItem) => void;
};

function createProviderPlay({
  music,
  quality,
  onCommand,
  onEnqueued,
  start,
  action,
}: {
  music: boolean;
  quality: VideoQuality;
  onCommand?: (action: Action) => Promise<boolean>;
  onEnqueued?: () => void;
  start: ReturnType<typeof useSearchAction>["start"];
  action: ReturnType<typeof useSearchAction>["action"];
}) {
  return function play(
    item: ProviderItem,
    playNow: boolean,
    placement?: "next",
    on?: PlayOutput[],
    fromStart = false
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
    const single =
      item.kind === "media" ? `${item.url} ${playOnQuery(on)}` : undefined;
    if (playNow) void start(single, "Couldn't play", send);
    else void action("Couldn't queue", send);
  };
}

function buildProviderHits({
  visibleShown,
  provider,
  music,
  save,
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
  save: Save;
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
    const saveAction = save({ kind: "found", item });
    const label = collectionLabel(item);
    return {
      id: `${provider}:${item.id}${Predicate.isNullish(item.collection?.index) ? "" : `:${item.collection.index}`}`,
      url: item.url,
      context: item.collection,
      creator: item.creator,
      source: providerNames[provider],
      title: item.title,
      meta: [item.subtitle, providerNames[provider]]
        .filter(Boolean)
        .join(" · "),
      description: item.description,
      kind: music
        ? "Music"
        : item.kind !== "media"
          ? "Channels"
          : item.live
            ? "Stream"
            : "Video",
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
                playOn: (on: PlayOutput[]) =>
                  acts.current.play(item, true, undefined, on),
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
                      playOn: (on: PlayOutput[]) =>
                        acts.current.play(item, true, undefined, on),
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
              ...(pageSection(item) && !saveAction.saved ? [] : [saveAction]),
              ...(collectionHomeVerb
                ? collectionHomeVerb(item, collectionPageItem)
                : []),
            ]),
        ...browserActions(item.url),
        {
          label: "Hide",
          disabled: !connected,
          run: () => void acts.current.hide(item),
        },
      ],
    };
  });
}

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
  const credentials = useMemo(() => ({ origin, token }), [origin, token]);
  const request = useMemo(() => ({ query }), [query]);
  const visibleKey = `${origin}\0${token}\0${query}`;
  const settled = useRef({ key: "", ready: false });
  const refetchInterval =
    enabled && connected && active && provider === "twitch" ? 20_000 : false;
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
    [enabled, browse.data]
  );
  const isCarried = browse.isPlaceholderData;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The query reads from here whether it still has to tell each step of its loading.
  useLayoutEffect(() => {
    settled.current = {
      key: visibleKey,
      ready: enabled && !!page && !isCarried,
    };
  }, [visibleKey, enabled, page, isCarried]);
  const loading = enabled && (!page || isCarried) && browse.isFetching;
  const error = enabled && browse.error ? errorText(browse.error) : "";
  const [count, setCount] = useStateFor(visibleKey, () => 60);
  const visible = Math.max(count, page?.items.length ?? 0);
  const { isHidden } = catalogs;
  const shown = useMemo(
    () => (page ? page.items.filter((item) => !isHidden(item)) : emptyItems),
    [page, isHidden]
  );
  const visibleShown = useMemo(() => shown.slice(0, visible), [shown, visible]);
  const music = isMusicProvider(provider);
  const play = createProviderPlay({
    music,
    quality,
    onCommand,
    start: actions.start,
    action: actions.action,
  });
  const acts = useLatest<ProviderActs>({
    play,
    hide: catalogs.hide,
    onOpenCollection,
  });
  const hasNonMedia = visibleShown.some((item) => item.kind !== "media");
  const hasCommand = !!onCommand;
  const { save } = catalogs;
  const collectionHomeVerb = hasNonMedia ? catalogs.homeVerb : null;
  const collectionPageItem = hasNonMedia ? page?.item : undefined;
  const hits = useMemo(
    () =>
      buildProviderHits({
        visibleShown,
        provider,
        music,
        save,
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
      save,
      collectionHomeVerb,
      collectionPageItem,
      connected,
      actions.busy,
      canPlay,
      hasCommand,
      acts,
    ]
  );
  async function more() {
    if (!page || browse.isFetchingNextPage || loading || !connected) return;
    if (visible < shown.length) {
      setCount(visible + 6);
      return;
    }
    if (!browse.hasNextPage) return;
    const signal = actions.lifetime.current?.signal;
    const result = await browse.fetchNextPage({ cancelRefetch: false });
    if (!signal?.aborted && !result.isError) setCount(visible + 6);
  }
  const controls = useLatest({ more, browse });
  const hasMore = visible < shown.length || browse.hasNextPage;
  const moreDisabled = !connected || loading || browse.isFetchingNextPage;
  return useMemo<SearchResultSummary | undefined>(() => {
    if (!enabled || (!connected && !page)) return undefined;
    if (
      loading &&
      !hits.length &&
      !error &&
      !page?.warning &&
      !hasMore &&
      !page
    )
      return undefined;
    return {
      page: page ?? undefined,
      count: shown.length,
      loading,
      error: !!error,
      errorMessage: error,
      retry: () => {
        if (controls.current.browse.isFetchNextPageError)
          void controls.current.more();
        else void controls.current.browse.refetch();
      },
      warning: page?.warning,
      more: hasMore ? () => void controls.current.more() : undefined,
      moreDisabled,
      hits,
    };
  }, [
    enabled,
    connected,
    page,
    shown.length,
    loading,
    error,
    hasMore,
    moreDisabled,
    hits,
    controls,
  ]);
}

const firstShown = 60;

export function useSourceList({
  provider,
  url,
  cursor,
  isPaged = false,
  isWanted = true,
  refreshEvery,
  quality,
  onQueued,
}: {
  provider: ProviderId;
  url?: string;
  cursor?: string;
  isPaged?: boolean;
  isWanted?: boolean;
  refreshEvery?: number;
  quality?: VideoQuality;
  onQueued?: () => void;
}) {
  const { credentials, available, openProvider } = useShell();
  const { connected, run, videoQualityPreference } = useSessionGate();
  const isAsked = connected && isWanted;
  const request = url ? { url } : { query: "" };
  const refetchInterval =
    isAsked && (provider === "twitch" ? 20_000 : (refreshEvery ?? false));
  const browse = useInfiniteQuery({
    ...providerBrowseQuery(credentials, provider, request),
    enabled: isAsked && !isPaged,
    refetchInterval,
    refetchIntervalInBackground: false,
    refetchOnMount: true,
  });
  const single = useQuery({
    ...providerPageQuery(credentials, provider, { ...request, cursor }),
    enabled: isAsked && isPaged,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
  const page = useMemo<ProviderSearchPage | null>(
    () => (isPaged ? (single.data ?? null) : mergeBrowsePages(browse.data)),
    [browse.data, single.data, isPaged]
  );
  const fetching = isAsked && (isPaged ? single : browse).isFetching;
  const loading = fetching && !page;
  const failure = isPaged ? single.error : browse.error;
  const { origin, token } = credentials;
  const key = JSON.stringify([origin, token, provider, url, cursor]);
  const [visible, setVisible] = useStateFor(key, () =>
    Math.max(firstShown, page?.items.length ?? 0)
  );
  const save = useSave(credentials);
  const { isHidden, hide } = useHidden(credentials, connected);
  const homeVerb = useHomeVerb();
  const shown = useMemo(
    () => (page ? page.items.filter((item) => !isHidden(item)) : emptyItems),
    [page, isHidden]
  );
  const visibleShown = useMemo(
    () => (isPaged ? shown : shown.slice(0, visible)),
    [shown, isPaged, visible]
  );
  const actions = useSearchAction({ origin, token, connected }, key);
  const music = isMusicProvider(provider);
  async function more() {
    if (!page || fetching || !connected) return;
    if (visible < shown.length) {
      setVisible((value) => value + 6);
      return;
    }
    if (!browse.hasNextPage) return;
    const signal = actions.lifetime.current?.signal;
    const result = await browse.fetchNextPage({ cancelRefetch: false });
    if (!signal?.aborted && !result.isError) setVisible((value) => value + 6);
  }
  const play = createProviderPlay({
    music,
    quality: quality ?? videoQualityPreference.quality,
    onCommand: run,
    onEnqueued: onQueued,
    start: actions.start,
    action: actions.action,
  });
  const acts = useLatest<ProviderActs>({
    play,
    hide,
    onOpenCollection: openProvider,
  });
  const hasNonMedia = visibleShown.some((item) => item.kind !== "media");
  const collectionHomeVerb = hasNonMedia ? homeVerb : null;
  const collectionPageItem = hasNonMedia ? page?.item : undefined;
  const hits = useMemo(
    () =>
      buildProviderHits({
        visibleShown,
        provider,
        music,
        save,
        collectionHomeVerb,
        collectionPageItem,
        connected,
        busy: actions.busy,
        canPlay: available,
        hasCommand: true,
        acts,
      }),
    [
      visibleShown,
      provider,
      music,
      save,
      collectionHomeVerb,
      collectionPageItem,
      connected,
      actions.busy,
      available,
      acts,
    ]
  );
  const error = failure ? errorText(failure) : "";
  const summary: SearchResultSummary = {
    page: page ?? undefined,
    count: shown.length,
    loading,
    error: !!error,
    errorMessage: error,
    retry: () => {
      if (isPaged) void single.refetch();
      else if (browse.isFetchNextPageError) void more();
      else void browse.refetch();
    },
    warning: page?.warning,
    more:
      !isPaged && (visible < shown.length || browse.hasNextPage)
        ? () => void more()
        : undefined,
    moreDisabled: !connected || fetching,
    hits,
  };
  return { summary, play, save, actions };
}
