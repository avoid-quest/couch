import { SecureRandom } from "effect/crypto";
import type { QueueEntry } from "../shared/protocol";
import { movies123PageUrl } from "../shared/movies123";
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

export type PlaybackContinuation = { title: string; entries: readonly QueueEntry[] };

function streamingEpisode(value: string) {
  if (providerForUrl(value) !== "streamingcommunity") return null;
  const url = new URL(value);
  const title = /^\/(?:[a-z]{2}\/)?watch\/(\d+)$/.exec(url.pathname)?.[1];
  const episode = /^\?e=(\d+)$/.exec(url.search)?.[1];
  return title && episode ? { origin: url.origin, title, episode } : null;
}

// RaiPlay lists what is on every day from its latest episode and a series from its first; what follows an episode is what
// came out after it. Its title says when: "Puntata del 30/12/2026", or "S11E73" for a soap.
const aired = ({ title }: ProviderItem) => {
  const [, day, month, year] = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(title) ?? [];
  if (year) return Date.UTC(Number(year), Number(month) - 1, Number(day));
  const [, season, episode] = /\bS(\d+)E(\d+)\b/i.exec(title) ?? [];
  return episode ? Number(season) * 10_000 + Number(episode) : undefined;
};
function firstToLast(items: ProviderItem[]) {
  // From one to the next, as a programme can hold its seasons from the latest, each from its first episode.
  const steps = items
    .flatMap((item) => aired(item) ?? [])
    .map((at, index, all) => Math.sign(at - (all[index - 1] ?? at)));
  return steps.reduce((sum, step) => sum + step, 0) < 0 ? items.toReversed() : items;
}

// Only a source's album or numbered series defines automatic continuation.
// Results stay private to playback; resolving them never edits the manual queue.
export function createContinuationResolver(loadList = loadProviderList) {
  return async (entry: QueueEntry, signal: AbortSignal): Promise<PlaybackContinuation | null> => {
    signal.throwIfAborted();
    if (entry.endless || entry.kind === "radio" || !entry.source.startsWith("web:")) return null;
    const url = entry.source.slice(4),
      episode = streamingEpisode(url),
      movies123 = movies123PageUrl(url);
    const watch =
      !entry.collection && episode ? await streamingCommunityWatchContext(url, signal) : null;
    const season = movies123?.searchParams.has("episode")
      ? { title: entry.title, url: `${movies123.origin}${movies123.pathname}`, index: undefined }
      : null;
    const provider = providerForUrl(url);
    // A pasted episode continues through its series or show.
    const anime =
      !entry.collection &&
      (provider === "animesaturn" || provider === "animeunity" || provider === "archives")
        ? await resolveProviderMetadata(url, signal)
        : undefined;
    let collection =
      entry.collection ??
      anime?.collection ??
      (watch ? { title: watch.title, url: watch.titleUrl, index: undefined } : season);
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
      if (/\/season-\d+$/.test(container.pathname)) {
        container.pathname = container.pathname.replace(/\/season-\d+$/, "");
        // A browsed episode continues its series, not just the visible season.
        collection = { ...collection, url: container.href, index: undefined };
      }
    }
    const page = await loadList(provider, collection.url, signal);
    signal.throwIfAborted();
    const items = provider === "raiplay" ? firstToLast(page.items) : page.items;
    const sameItem = (candidate: string) => {
      const next = episode && streamingEpisode(candidate);
      return (
        candidate === url ||
        (["youtube", "animesaturn", "animeunity", "mixcloud", "archives"].includes(provider) &&
          !!publicProviderMediaUrl(url) &&
          publicProviderMediaUrl(candidate) === publicProviderMediaUrl(url)) ||
        (!!movies123 && movies123PageUrl(candidate)?.href === movies123.href) ||
        (!!next &&
          next.origin === episode!.origin &&
          next.title === episode!.title &&
          next.episode === episode!.episode)
      );
    };
    const matches = items.flatMap((item, index) => (sameItem(item.url) ? [index] : []));
    // A video that is gone, or a list that changed, moves an item: where there is only one of it, it's still that one.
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
                ...(item.duration === undefined ? {} : { duration: item.duration }),
                ...(entry.quality ? { quality: entry.quality } : {}),
                collection: { title, url: collection.url, index: page.items.indexOf(item) },
              },
            ],
      ),
    };
  };
}

/**
 * The episode after one, for Continue. StreamingCommunity has a page for each season, so it is asked for the episode's
 * and, after the last of that, for the next one, not for all thirty.
 */
export async function nextEpisode(
  finished: QueueEntry,
  signal: AbortSignal,
  loadList = loadProviderList,
): Promise<QueueEntry | undefined> {
  const season = Number(/^S(\d+)E/.exec(finished.title)?.[1]);
  const resolve = createContinuationResolver(async (provider, url, signal) => {
    if (provider !== "streamingcommunity" || !season) return loadList(provider, url, signal);
    const page = await loadList(provider, `${url}/season-${season}`, signal);
    const list = { title: page.parent?.title, items: page.items };
    const last = page.items.at(-1);
    if (last && mediaIdentity(last.url) !== mediaIdentity(finished.source.slice(4))) return list;
    const after = await loadList(provider, `${url}/season-${season + 1}`, signal).catch((error) => {
      if (error instanceof ProviderError && error.status === 404) return;
      throw error;
    });
    // Asked for a season it doesn't have, a site can show another.
    const isAfter = ({ title }: ProviderItem) => Number(/^S(\d+)E/.exec(title)?.[1]) === season + 1;
    return { ...list, items: [...page.items, ...(after?.items.filter(isAfter) ?? [])] };
  });
  return (await resolve(finished, signal))?.entries[0];
}
