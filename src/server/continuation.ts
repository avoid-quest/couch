import { SecureRandom } from "effect/crypto";

import type { MediaCollection } from "../shared/media";
import { movies123PageUrl } from "../shared/movies123";
import type { QueueEntry } from "../shared/protocol";
import {
  isYouTubePlaylistUrl,
  mediaIdentity,
  providerForUrl,
  publicProviderMediaUrl,
  type ProviderId,
  type ProviderItem,
} from "../shared/providers";
import { providerMetadata, resolveProviderMetadata } from "./provider-metadata";
import { loadProviderList } from "./providers";
import { ProviderError } from "./providers/http";
import { streamingCommunityWatchContext } from "./streamingcommunity";

export type PlaybackContinuation = {
  title: string;
  entries: readonly QueueEntry[];
};

function streamingEpisode(value: string) {
  if (providerForUrl(value) !== "streamingcommunity") return null;
  const url = new URL(value);
  const title = /^\/(?:[a-z]{2}\/)?watch\/(?<title>\d+)$/u.exec(url.pathname)
    ?.groups?.title;
  const episode = /^\?e=(?<episode>\d+)$/u.exec(url.search)?.groups?.episode;
  return title && episode ? { origin: url.origin, title, episode } : null;
}

const aired = ({ title }: ProviderItem) => {
  const { day, month, year } =
    /\b(?<day>\d{1,2})\/(?<month>\d{1,2})\/(?<year>\d{4})\b/u.exec(title)
      ?.groups ?? {};
  if (year) return Date.UTC(Number(year), Number(month) - 1, Number(day));
  const { season, episode } =
    /\bS(?<season>\d+)E(?<episode>\d+)\b/iu.exec(title)?.groups ?? {};
  return episode ? Number(season) * 10_000 + Number(episode) : undefined;
};
function firstToLast(items: ProviderItem[]) {
  const steps = items
    .flatMap((item) => aired(item) ?? [])
    .map((at, index, all) => Math.sign(at - (all[index - 1] ?? at)));
  return steps.reduce((sum, step) => sum + step, 0) < 0
    ? items.toReversed()
    : items;
}

const listing: ProviderId[] = [
  "youtube",
  "bandcamp",
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
  "mixcloud",
  "archives",
  "raiplay",
];
const publicLinks: ProviderId[] = [
  "youtube",
  "animesaturn",
  "animeunity",
  "mixcloud",
  "archives",
];

async function collectionOf(
  { title, collection }: QueueEntry,
  url: string,
  provider: ProviderId,
  signal: AbortSignal
): Promise<MediaCollection | undefined> {
  if (collection) return collection;
  if (streamingEpisode(url)) {
    const watch = await streamingCommunityWatchContext(url, signal);
    return { title: watch.title, url: watch.titleUrl };
  }
  if (["animesaturn", "animeunity", "archives"].includes(provider)) {
    const metadata = await resolveProviderMetadata(url, signal);
    return metadata.collection;
  }
  const season = movies123PageUrl(url);
  return season?.searchParams.has("episode")
    ? { title, url: `${season.origin}${season.pathname}` }
    : undefined;
}

const isListOf = (provider: ProviderId, url: string) =>
  listing.includes(provider) &&
  provider === providerForUrl(url) &&
  (provider !== "youtube" || isYouTubePlaylistUrl(url));

function wholeSeries(collection: MediaCollection): MediaCollection {
  const { href, pathname } = new URL(collection.url);
  const url = new URL(href);
  url.pathname = pathname.replace(/\/season-\d+$/u, "");
  return url.pathname === pathname
    ? collection
    : { ...collection, url: url.href, index: undefined };
}

function isSameItem(url: string, provider: ProviderId, candidate: string) {
  if (candidate === url) return true;
  const publicUrl = publicLinks.includes(provider)
    ? publicProviderMediaUrl(url)
    : undefined;
  if (publicUrl && publicProviderMediaUrl(candidate) === publicUrl) return true;
  const film = movies123PageUrl(url);
  if (film && movies123PageUrl(candidate)?.href === film.href) return true;
  const episode = streamingEpisode(url);
  const other = episode && streamingEpisode(candidate);
  return (
    !!other &&
    other.origin === episode.origin &&
    other.title === episode.title &&
    other.episode === episode.episode
  );
}

export function createContinuationResolver(loadList = loadProviderList) {
  return async (
    entry: QueueEntry,
    signal: AbortSignal
  ): Promise<PlaybackContinuation | null> => {
    signal.throwIfAborted();
    const url = entry.source.startsWith("web:") ? entry.source.slice(4) : "";
    const provider = providerForUrl(url);
    if (entry.endless || entry.kind === "radio" || !provider) return null;
    const found = await collectionOf(entry, url, provider, signal);
    if (!found || !isListOf(provider, found.url)) return null;
    const collection = streamingEpisode(url) ? wholeSeries(found) : found;
    const page = await loadList(provider, collection.url, signal);
    signal.throwIfAborted();
    const items = provider === "raiplay" ? firstToLast(page.items) : page.items;
    const matches = items.flatMap((item, index) =>
      isSameItem(url, provider, item.url) ? [index] : []
    );
    const index =
      matches.find((match) => match === collection.index) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (index === undefined) return null;
    const title = page.title ?? collection.title;
    const entryOf = (item: ProviderItem): QueueEntry => ({
      id: SecureRandom.uuidV4Unsafe(),
      source: `web:${item.url}`,
      ...providerMetadata(item),
      title: item.title,
      ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
      ...(item.duration === undefined ? {} : { duration: item.duration }),
      ...(entry.quality ? { quality: entry.quality } : {}),
      collection: {
        title,
        url: collection.url,
        index: page.items.indexOf(item),
      },
    });
    return {
      title,
      entries: items
        .slice(index + 1)
        .filter((item) => item.kind === "media" && !item.live)
        .map(entryOf),
    };
  };
}

export async function nextEpisode(
  finished: QueueEntry,
  signal: AbortSignal,
  loadList = loadProviderList
): Promise<QueueEntry | undefined> {
  const season = Number(
    /^S(?<season>\d+)E/u.exec(finished.title)?.groups?.season
  );
  const resolve = createContinuationResolver(
    async (provider, url, pageSignal) => {
      if (provider !== "streamingcommunity" || !season)
        return loadList(provider, url, pageSignal);
      const page = await loadList(
        provider,
        `${url}/season-${season}`,
        pageSignal
      );
      const list = { title: page.parent?.title, items: page.items };
      const last = page.items.at(-1);
      if (
        last &&
        mediaIdentity(last.url) !== mediaIdentity(finished.source.slice(4))
      )
        return list;
      const after = await loadList(
        provider,
        `${url}/season-${season + 1}`,
        pageSignal
      ).catch((error: unknown) => {
        if (error instanceof ProviderError && error.status === 404) return;
        throw error;
      });
      const isAfter = ({ title }: ProviderItem) =>
        Number(/^S(?<season>\d+)E/u.exec(title)?.groups?.season) === season + 1;
      return {
        ...list,
        items: [...page.items, ...(after?.items.filter(isAfter) ?? [])],
      };
    }
  );
  const next = await resolve(finished, signal);
  return next?.entries[0];
}
