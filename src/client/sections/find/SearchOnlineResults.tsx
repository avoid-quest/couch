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
import { errorText } from "@/error-text";
import { useLatest } from "@/latest";
import { useLifetime } from "@/lifetime";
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
import type { Action } from "../../../shared/protocol";
import type {
  ProviderId,
  ProviderItem,
  VideoQuality,
} from "../../../shared/providers";
import { collectionLabel } from "./collection-label";
import { useSourceHits } from "./source-hits";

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

async function runSearchStart(
  connected: boolean,
  lifetime: { current: AbortController | null },
  starting: { current: Map<string, AbortSignal> },
  target: string | undefined,
  failure: string,
  work: Work
) {
  const signal = lifetime.current?.signal;
  if (!connected || !signal || signal.aborted) return;
  if (target !== undefined) {
    if (starting.current.get(target) === signal) return;
    starting.current.set(target, signal);
  }
  await attempt(
    signal,
    failure,
    work,
    () =>
      void runSearchStart(connected, lifetime, starting, target, failure, work)
  );
  if (target !== undefined && starting.current.get(target) === signal)
    starting.current.delete(target);
}

async function runSearchAction(
  connected: boolean,
  busy: boolean,
  setBusy: (value: boolean) => void,
  lifetime: { current: AbortController | null },
  failure: string,
  work: Work
) {
  const signal = lifetime.current?.signal;
  if (busy || !connected || !signal || signal.aborted) return;
  setBusy(true);
  await attempt(
    signal,
    failure,
    work,
    () =>
      void runSearchAction(connected, false, setBusy, lifetime, failure, work)
  );
  if (!signal.aborted) setBusy(false);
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
  const start = (target: string | undefined, failure: string, work: Work) =>
    runSearchStart(props.connected, lifetime, starting, target, failure, work);
  const action = (failure: string, work: Work) =>
    runSearchAction(props.connected, busy, setBusy, lifetime, failure, work);
  return { busy, lifetime, action, start };
}
export { collectionLabel };
const emptyItems: ProviderItem[] = [];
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
  onCommand: (action: Action) => Promise<boolean>;
  onOpenCollection: (item: ProviderItem) => void;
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
  const { isHidden } = catalogs;
  const shown = useMemo(
    () => (page ? page.items.filter((item) => !isHidden(item)) : emptyItems),
    [page, isHidden]
  );
  const { hits } = useSourceHits({
    items: shown,
    pageItem: page?.item,
    provider,
    quality,
    connected,
    canPlay,
    catalogs,
    actions,
    onCommand,
    onOpenCollection,
  });
  const isStill = !connected || loading || browse.isFetchingNextPage;
  const more = async () => {
    if (page && !isStill && browse.hasNextPage)
      await browse.fetchNextPage({ cancelRefetch: false });
  };
  const controls = useLatest({ more, browse });
  const hasMore = browse.hasNextPage;
  return useMemo<SearchResultSummary | undefined>(() => {
    if (!enabled) return undefined;
    if (!page && (!connected || (loading && !error))) return undefined;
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
      moreDisabled: isStill,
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
    isStill,
    hits,
    controls,
  ]);
}

const firstShown = 60;

type Listed = {
  provider: ProviderId;
  url?: string;
  cursor?: string;
  isPaged?: boolean;
  isWanted?: boolean;
  refreshEvery?: number;
};

function useSourcePage({
  provider,
  url,
  cursor,
  isPaged = false,
  isWanted = true,
  refreshEvery = 0,
}: Listed) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const isAsked = connected && isWanted;
  const request = url ? { url } : { query: "" };
  const pause = provider === "twitch" ? 20_000 : refreshEvery;
  const refresh = {
    refetchInterval: isAsked && pause > 0 && pause,
    refetchIntervalInBackground: false,
  };
  const browse = useInfiniteQuery({
    ...providerBrowseQuery(credentials, provider, request),
    ...refresh,
    enabled: isAsked && !isPaged,
    refetchOnMount: true,
  });
  const single = useQuery({
    ...providerPageQuery(credentials, provider, { ...request, cursor }),
    ...refresh,
    enabled: isAsked && isPaged,
  });
  const page = useMemo<ProviderSearchPage | null>(
    () => (isPaged ? (single.data ?? null) : mergeBrowsePages(browse.data)),
    [browse.data, single.data, isPaged]
  );
  const read = isPaged ? single : browse;
  return {
    browse,
    page,
    isFetching: isAsked && read.isFetching,
    error: read.error ? errorText(read.error) : "",
    readAgain: () => void read.refetch(),
  };
}

export function useSourceList({
  quality,
  onQueued,
  ...listed
}: Listed & { quality?: VideoQuality; onQueued?: () => void }) {
  const { provider, url, cursor, isPaged = false } = listed;
  const { credentials, available, openProvider } = useShell();
  const { connected, run, videoQualityPreference } = useSessionGate();
  const { browse, page, isFetching, error, readAgain } = useSourcePage(listed);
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
  const items = useMemo(
    () => (isPaged ? shown : shown.slice(0, visible)),
    [shown, isPaged, visible]
  );
  const actions = useSearchAction({ origin, token, connected }, key);
  const { play, hits } = useSourceHits({
    items,
    pageItem: page?.item,
    provider,
    quality: quality ?? videoQualityPreference.quality,
    connected,
    canPlay: available,
    catalogs: { save, hide, homeVerb },
    actions,
    onCommand: run,
    onOpenCollection: openProvider,
    onQueued,
  });
  const isBehind = visible < shown.length;
  const showMore = () => setVisible((value) => value + 6);
  const more = async () => {
    if (!page || isFetching || !connected) return;
    if (isBehind) showMore();
    else if (browse.hasNextPage) {
      const signal = actions.lifetime.current?.signal;
      const result = await browse.fetchNextPage({ cancelRefetch: false });
      if (!signal?.aborted && !result.isError) showMore();
    }
  };
  const hasMore = !isPaged && (isBehind || browse.hasNextPage);
  const summary: SearchResultSummary = {
    page: page ?? undefined,
    count: shown.length,
    loading: isFetching && !page,
    error: !!error,
    errorMessage: error,
    retry: () => {
      if (!isPaged && browse.isFetchNextPageError) void more();
      else readAgain();
    },
    warning: page?.warning,
    more: hasMore ? () => void more() : undefined,
    moreDisabled: !connected || isFetching,
    hits,
  };
  return { summary, play, save, actions };
}
