import {
  providerForUrl,
  publicProviderMediaUrl,
  type ProviderItem,
} from "../../../shared/providers";
import { animeSaturnPageUrl } from "../../../shared/animesaturn";
import { animeUnityPageUrl } from "../../../shared/animeunity";
import type { HistoryItem } from "../../../shared/viewing";
import { collectionLinks } from "../../collection-target";

/** Which provider media a public page plays, the same across its healed domains and slugs; undefined when that isn't known. */
export function mediaIdentity(value: string) {
  const publicUrl = publicProviderMediaUrl(value);
  if (!publicUrl) return;
  const url = new URL(publicUrl);
  const title = url.pathname.match(/^\/(?:[a-z]{2}\/)?(?:titles|watch)\/(\d+)(?:-[\w-]+)?\/?$/);
  // Healing changes SC's origin; locale/slug changes do not change its title/episode IDs.
  return title
    ? `streamingcommunity:${title[1]}:${url.searchParams.get("e") ?? "film"}`
    : publicUrl;
}

export function progressFor(item: ProviderItem, history: HistoryItem[]) {
  const key = item.kind === "media" && !item.live ? mediaIdentity(item.url) : undefined;
  return key
    ? history.find((progress) => progress.url && mediaIdentity(progress.url) === key)
    : undefined;
}

/** Whether the episode this window's Playback plays (`playing`, its mediaIdentity) is one of these. */
export const listsPlaying = (items: ProviderItem[], playing?: string) =>
  !!playing && items.some((item) => item.kind === "media" && mediaIdentity(item.url) === playing);

/**
 * The episode a series' Play starts: its latest unfinished, else its first unwatched. While one of its episodes plays
 * (`playing`, its mediaIdentity), the one after it, or none after the last: never that one or an earlier one.
 */
export function nextEpisode(items: ProviderItem[], history: HistoryItem[], playing?: string) {
  const episodes = items.filter((item) => item.kind === "media");
  if (listsPlaying(episodes, playing))
    return episodes[episodes.findIndex((item) => mediaIdentity(item.url) === playing) + 1];
  const unfinished = episodes
    .map((item) => ({ item, progress: progressFor(item, history) }))
    .filter(({ progress }) => progress?.playable && !progress.watched && progress.position > 0)
    .sort((a, b) => (b.progress!.lastPlayedAt ?? 0) - (a.progress!.lastPlayedAt ?? 0))[0];
  return (
    unfinished?.item ?? episodes.find((item) => !progressFor(item, history)?.watched) ?? episodes[0]
  );
}

export function seriesResumeFor(series: ProviderItem, history: HistoryItem[]) {
  const animeCollection = (value: string) => {
    const url =
      series.provider === "animesaturn"
        ? animeSaturnPageUrl(value)
        : series.provider === "animeunity"
          ? animeUnityPageUrl(value)
          : undefined;
    return url && /^\/anime\/[^/]+\/?$/.test(url.pathname) ? url.href : undefined;
  };
  const anime = series.kind === "collection" ? animeCollection(series.url) : undefined;
  if (anime)
    return history
      .filter(
        (progress) =>
          progress.playable &&
          !progress.watched &&
          progress.position > 0 &&
          progress.url &&
          providerForUrl(progress.url) === series.provider &&
          !!publicProviderMediaUrl(progress.url) &&
          progress.collection &&
          animeCollection(progress.collection.url) === anime,
      )
      .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))[0];
  const key =
    series.provider === "streamingcommunity" && series.kind === "collection"
      ? mediaIdentity(series.url)
      : undefined;
  const episodePrefix = key?.replace(/:film$/, ":");
  return key
    ? history.find((progress) => {
        const episode = progress.url && mediaIdentity(progress.url);
        return (
          progress.playable &&
          !progress.watched &&
          progress.position > 0 &&
          episode &&
          episode !== key &&
          episode.startsWith(episodePrefix!) &&
          collectionLinks(progress.collection).some(
            (collection) => mediaIdentity(collection.url) === key,
          )
        );
      })
    : undefined;
}
