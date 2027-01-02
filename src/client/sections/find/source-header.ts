import {
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { Predicate } from "effect";

import { historyQuery } from "@/api/progress";
import {
  providerFavoritesQuery,
  providerPageQuery,
  type ProviderSearchPage,
} from "@/api/providers";
import { collectionLinks } from "@/collection-target";
import { episodeLabel } from "@/media-caption";
import { linkPlays } from "@/pasted-link";
import type { Save } from "@/sections/saved/save";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type {
  CollectionLink,
  CoverSizes,
  MediaCollection,
} from "../../../shared/media";
import type { PlayOutput } from "../../../shared/play-on";
import type { Action } from "../../../shared/protocol";
import {
  linkTarget,
  mediaIdentity,
  pageSection,
  providerMediaPage,
  providerNames,
  type ProviderId,
  type ProviderItem,
  type VideoQuality,
} from "../../../shared/providers";
import type { HistoryItem } from "../../../shared/viewing";
import {
  listsPlaying,
  nextEpisode,
  progressFor,
  seriesResumeFor,
} from "./provider-progress";
import type { useSourceList } from "./SearchOnlineResults";
import { isMusicProvider } from "./source-hits";

export type SourceHeader = {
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
  save?: ReturnType<Save>;
  disabled?: boolean;
};
type Enqueue = Extract<Action, { type: "enqueueProvider" }>;
type List = ReturnType<typeof useSourceList>;
type Page = ProviderSearchPage | undefined;
type Place = { provider: ProviderId; url: string; context?: MediaCollection };

const isMedia = (item: ProviderItem) => item.kind === "media";

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/$/u, "");
  } catch {
    return undefined;
  }
};
const isIn = (progress: HistoryItem, url: string) => {
  const path = pathOf(url);
  return (
    path !== undefined &&
    collectionLinks(progress.collection).some(
      (link) => pathOf(link.url) === path
    )
  );
};

type Around = Pick<ReturnType<typeof useShell>, "credentials" | "playHistory"> &
  Pick<ReturnType<typeof useSessionGate>, "connected" | "run" | "state"> & {
    quality: VideoQuality;
  };

function mediaPlaying({ state }: Around) {
  const current = state?.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  if (
    !state ||
    !current?.source.startsWith("web:") ||
    !["loading", "playing", "paused"].includes(state.player.status)
  )
    return undefined;
  const url = current.source.slice(4);
  return mediaIdentity(providerMediaPage(url) ?? url);
}

function useFoundBefore(
  { provider, url }: Place,
  { credentials, connected }: Around
) {
  const client = useQueryClient();
  const kept = useQuery({
    ...providerFavoritesQuery(credentials),
    enabled: connected,
    retry: false,
  });
  const favorites = kept.error ? [] : (kept.data?.favorites ?? []);
  const searched = client
    .getQueriesData<InfiniteData<ProviderSearchPage>>({
      queryKey: ["search", "providers", provider],
    })
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.items) ?? []);
  return [...favorites, ...searched].filter(
    (item) => item.provider === provider && item.url === url
  );
}

function filledIn(
  found: ProviderItem | undefined,
  before: ProviderItem[],
  context?: MediaCollection
): ProviderItem | undefined {
  const item = found ?? before[0];
  if (!item) return undefined;
  const pictured = before.find((other) => other.thumbnail);
  const described = before.find((other) => other.description);
  const subtitled = before.find((other) => other.subtitle);
  return {
    ...item,
    collection: context ?? item.collection,
    thumbnail: item.thumbnail ?? pictured?.thumbnail,
    images: item.images ?? pictured?.images,
    description: item.description ?? described?.description,
    subtitle: item.subtitle ?? subtitled?.subtitle,
  };
}

const isSeason = (item: ProviderItem) =>
  item.kind === "collection" &&
  /\b(?:season|stagione)\b/iu.test(`${item.title} ${item.url}`);

function seasonToOpen(items: ProviderItem[], history: HistoryItem[]) {
  if (!items.every(isSeason)) return undefined;
  const [latest] = history
    .filter((progress) => items.some((season) => isIn(progress, season.url)))
    .toSorted((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0));
  return (
    (latest && items.find((season) => isIn(latest, season.url))) ?? items[0]
  );
}

const isAnime = (provider: ProviderId) =>
  provider === "animesaturn" || provider === "animeunity";

const ofEpisodes: Partial<Record<ProviderId, RegExp>> = {
  streamingcommunity: /\/titles\/\d+(?:-[\w-]+)?$/u,
  movies123: /^\/season\/[\w-]+-\d+\/?$/u,
};
const holdsEpisodes = ({ provider, url }: ProviderItem) =>
  isAnime(provider) || !!ofEpisodes[provider]?.test(new URL(url).pathname);

function episodesOf(
  item: ProviderItem | undefined,
  page: Page,
  ofSeason: ProviderItem[]
) {
  const isList =
    item?.kind === "collection" &&
    !!page?.items.length &&
    page.items.every(isMedia) &&
    holdsEpisodes(item);
  return isList ? page.items : ofSeason.filter(isMedia);
}

function firstToPlay(
  item: ProviderItem | undefined,
  page: Page,
  episodes: ProviderItem[],
  history: HistoryItem[],
  playing?: string
) {
  if (item?.kind === "media") return item;
  const newest = page?.items[0];
  if (item?.provider === "twitch" && item.kind === "channel" && newest?.live)
    return newest;
  return episodes.length ? nextEpisode(episodes, history, playing) : undefined;
}

function progressIn(
  item: ProviderItem | undefined,
  start: ProviderItem | undefined,
  history: HistoryItem[]
) {
  const ofSeries =
    item && (!start || isAnime(item.provider))
      ? seriesResumeFor(item, history)
      : undefined;
  return ofSeries ?? (start && progressFor(start, history));
}

const isResumable = (progress: HistoryItem) =>
  progress.playable && !progress.watched && progress.position > 0;

function heldElsewhere({ collection }: ProviderItem, resume: HistoryItem) {
  const isSame =
    collection?.url === resume.collection?.url &&
    (Predicate.isNullish(collection?.index) ||
      collection.index === resume.collection?.index);
  return isSame ? undefined : collection;
}

function usePlan(
  page: Page,
  { provider, url, context }: Place,
  history: HistoryItem[],
  around: Around
) {
  const { credentials, connected } = around;
  const playing = mediaPlaying(around);
  const before = useFoundBefore({ provider, url }, around);
  const season =
    url && page?.items.length ? seasonToOpen(page.items, history) : undefined;
  const seasonPage = useQuery({
    ...providerPageQuery(credentials, provider, { url: season?.url ?? "" }),
    enabled: connected && !!season,
  });
  const item = url ? filledIn(page?.item, before, context) : undefined;
  const episodes = episodesOf(item, page, seasonPage.data?.items ?? []);
  const isLast = item?.kind !== "media" && listsPlaying(episodes, playing);
  const start = firstToPlay(item, page, episodes, history, playing);
  const progress = progressIn(isLast ? undefined : item, start, history);
  const resume = progress && isResumable(progress) ? progress : undefined;
  return {
    item,
    start,
    progress,
    resume,
    isLast,
    season: start || isLast ? undefined : season,
  };
}
type Plan = ReturnType<typeof usePlan>;

function playLabel({ item, start, resume, season }: Plan) {
  const verb = resume ? "Continue" : start || season ? "Play" : undefined;
  const named = resume ?? start;
  const episode =
    item?.kind === "media"
      ? undefined
      : named
        ? episodeLabel(named)
        : season &&
          episodeLabel({ title: "", collection: { ...season, index: 0 } });
  return [verb, episode].filter(Boolean).join(" ") || undefined;
}

const listAt = (
  url: string,
  collection?: MediaCollection,
  shape: Enqueue["shape"] = "playlist"
) => ({ url, shape, ...(collection ? { collection } : {}) });

function listCommands(
  { action }: List["actions"],
  page: Page,
  { provider, url }: Place,
  { item, season, isLast }: Plan,
  { run, quality }: Around
) {
  const enqueue = (what: Omit<Enqueue, "type" | "provider" | "quality">) =>
    void action(what.playNow ? "Couldn't play" : "Couldn't queue", () =>
      run({ type: "enqueueProvider", provider, quality, ...what })
    );
  const isList = linkPlays(linkTarget(url)) && page?.items.some(isMedia);
  const whole = isList
    ? listAt(url, item?.collection, item?.kind === "media" ? "atom" : undefined)
    : undefined;
  const rest = isLast ? undefined : whole;
  const list = season ? listAt(season.url, season.collection) : rest;
  const title = page?.title || item?.title || providerNames[provider];
  return {
    playList:
      list &&
      ((outputs?: PlayOutput[]) =>
        enqueue({ ...list, playNow: true, ...(outputs ? { outputs } : {}) })),
    queueList:
      whole &&
      ((placement?: "next") =>
        enqueue({
          ...whole,
          title,
          playNow: false,
          ...(placement ? { placement } : {}),
        })),
  };
}

function headerCommands(
  { play, actions, summary: { page } }: List,
  place: Place,
  plan: Plan,
  around: Around
) {
  const { playHistory, quality } = around;
  const { playList, queueList } = listCommands(
    actions,
    page,
    place,
    plan,
    around
  );
  const { item, start, resume } = plan;
  const begin = (fromStart: boolean, on?: PlayOutput[]) => {
    if (!resume) {
      if (start) play(start, true, undefined, on, fromStart);
      return;
    }
    const collection =
      item?.kind === "media" ? heldElsewhere(item, resume) : undefined;
    const picture = isMusicProvider(place.provider) ? {} : { quality };
    const selection = collection && { collection, ...picture };
    void actions.action("Couldn't play", () =>
      playHistory(resume, {
        fromStart,
        on,
        ...(selection ? { selection } : {}),
      })
    );
  };
  const plays =
    start || resume ? (on?: PlayOutput[]) => begin(false, on) : playList;
  const queue =
    item?.kind === "media"
      ? (placement?: "next") => play(item, false, placement)
      : queueList;
  return {
    playAll: plays && (() => plays()),
    playOn: plays,
    queueAll: queue && (() => queue()),
    playNext: queue && (() => queue("next")),
    fromStart: resume && (() => begin(true)),
  };
}

function looksOf(
  page: Page,
  { item, progress }: Plan,
  { provider, url, context }: Place
) {
  const own: Partial<ProviderSearchPage> = page ?? {};
  const known: Partial<ProviderItem> = item ?? {};
  return {
    context: context ?? known.collection,
    creator: known.creator,
    url: known.url ?? url,
    title: own.title || known.title || providerNames[provider],
    thumbnail: own.thumbnail ?? known.thumbnail,
    images: own.images ?? known.images,
    description: own.description ?? known.description ?? progress?.description,
    subtitle: own.subtitle ?? known.subtitle,
    source: providerNames[provider],
    single: known.kind === "media",
  };
}

export function useSourceHeader(list: List, place: Place): SourceHeader {
  const { credentials, playHistory } = useShell();
  const { connected, run, state, videoQualityPreference } = useSessionGate();
  const { quality } = videoQualityPreference;
  const around = { credentials, playHistory, connected, run, state, quality };
  const { page } = list.summary;
  const history = useQuery({
    ...historyQuery(credentials, place.provider),
    enabled: connected && !!place.url,
  });
  const plan = usePlan(page, place, history.data?.items ?? [], around);
  const name = providerNames[place.provider];
  if (!place.url)
    return { title: name, source: name, description: page?.description };
  const { item, resume } = plan;
  const length =
    item?.kind === "media" && !item.live ? item.duration : undefined;
  const save = item && list.save({ kind: "found", item });
  const isSection = item && pageSection(item);
  return {
    ...looksOf(page, plan, place),
    ...headerCommands(list, place, plan, around),
    disabled: list.actions.busy || !connected || history.isLoading,
    playLabel: playLabel(plan),
    position: resume?.position,
    duration: resume?.duration ?? length,
    save: isSection && !save?.saved ? undefined : save,
  };
}
