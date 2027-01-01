import { SecureRandom } from "effect/crypto";

import { movies123PageUrl } from "../shared/movies123";
import type { QueueEntry } from "../shared/protocol";
import {
  isYouTubePlaylistUrl,
  mediaIdentity,
  providerForUrl,
  publicProviderMediaUrl,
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

export function createContinuationResolver(loadList = loadProviderList) {
  return async (
    entry: QueueEntry,
    signal: AbortSignal
  ): Promise<PlaybackContinuation | null> => {
    signal.throwIfAborted();
    if (
      entry.endless ||
      entry.kind === "radio" ||
      !entry.source.startsWith("web:")
    )
      return null;
    const url = entry.source.slice(4),
      episode = streamingEpisode(url),
      movies123 = movies123PageUrl(url);
    const watch =
      !entry.collection && episode
        ? await streamingCommunityWatchContext(url, signal)
        : null;
    const season = movies123?.searchParams.has("episode")
      ? {
          title: entry.title,
          url: `${movies123.origin}${movies123.pathname}`,
          index: undefined,
        }
      : null;
    const provider = providerForUrl(url);
    const anime =
      !entry.collection &&
      (provider === "animesaturn" ||
        provider === "animeunity" ||
        provider === "archives")
        ? await resolveProviderMetadata(url, signal)
        : undefined;
    let collection =
      entry.collection ??
      anime?.collection ??
      (watch
        ? { title: watch.title, url: watch.titleUrl, index: undefined }
        : season);
    if (!collection) return null;
    if (
      !provider ||
      provider !== providerForUrl(collection.url) ||
      ![
        "youtube",
        "bandcamp",
        "streamingcommunity",
        "movies123",
        "animesaturn",
        "animeunity",
        "mixcloud",
        "archives",
        "raiplay",
      ].includes(provider) ||
      (provider === "youtube" && !isYouTubePlaylistUrl(collection.url))
    )
      return null;
    if (episode) {
      const container = new URL(collection.url);
      if (/\/season-\d+$/u.test(container.pathname)) {
        container.pathname = container.pathname.replace(/\/season-\d+$/u, "");
        collection = { ...collection, url: container.href, index: undefined };
      }
    }
    const page = await loadList(provider, collection.url, signal);
    signal.throwIfAborted();
    const items = provider === "raiplay" ? firstToLast(page.items) : page.items;
    const sameItem = (candidate: string) => {
      const next = episode ? streamingEpisode(candidate) : null;
      return (
        candidate === url ||
        ([
          "youtube",
          "animesaturn",
          "animeunity",
          "mixcloud",
          "archives",
        ].includes(provider) &&
          !!publicProviderMediaUrl(url) &&
          publicProviderMediaUrl(candidate) === publicProviderMediaUrl(url)) ||
        (!!movies123 && movies123PageUrl(candidate)?.href === movies123.href) ||
        (!!episode &&
          next?.origin === episode.origin &&
          next.title === episode.title &&
          next.episode === episode.episode)
      );
    };
    const matches = items.flatMap((item, index) =>
      sameItem(item.url) ? [index] : []
    );
    const index =
      matches.find((match) => match === collection.index) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (index === undefined) return null;
    const title = page.title ?? collection.title;
    return {
      title,
      entries: items.slice(index + 1).flatMap((item) =>
        item.kind !== "media" || item.live
          ? []
          : [
              {
                id: SecureRandom.uuidV4Unsafe(),
                source: `web:${item.url}`,
                ...providerMetadata(item),
                title: item.title,
                ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
                ...(item.duration === undefined
                  ? {}
                  : { duration: item.duration }),
                ...(entry.quality ? { quality: entry.quality } : {}),
                collection: {
                  title,
                  url: collection.url,
                  index: page.items.indexOf(item),
                },
              },
            ]
      ),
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
