import { constVoid } from "effect/Function";

import type { QueueEntry } from "../shared/protocol";
import { providerForUrl, type ProviderItem } from "../shared/providers";
import type { HistoryItem } from "../shared/viewing";
import { makeRoom } from "./make-room";
import { archiveEpisode } from "./providers/archives";
import { browseSpotify } from "./providers/spotify";
import {
  animeSaturnTitle,
  animeUnityTitle,
  movies123Title,
} from "./providers/video";
import type { Store } from "./store";
import {
  streamingCommunityList,
  streamingCommunityWatchContext,
} from "./streamingcommunity";

export type ProviderMetadata = Pick<
  QueueEntry,
  "subtitle" | "description" | "thumbnail" | "images" | "collection" | "creator"
>;

export function providerMetadata(
  item?: ProviderItem,
  selectedCollection = false
): ProviderMetadata {
  if (!item) return {};
  const result: ProviderMetadata = {};
  for (const key of ["subtitle", "description"] as const) {
    const text = item[key]
      ?.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, " ")
      .trim()
      .slice(0, key === "subtitle" ? 300 : 2000);
    if (text) result[key] = text;
  }
  if (item.thumbnail) {
    try {
      const url = new URL(item.thumbnail);
      if (
        ["https:", "http:"].includes(url.protocol) &&
        !url.username &&
        !url.password
      )
        result.thumbnail = url.href;
      if (item.images) result.images = item.images;
    } catch {}
  }
  if (
    item.collection &&
    (item.provider !== "youtube" || selectedCollection) &&
    providerForUrl(item.collection.url) === item.provider
  )
    result.collection = { ...item.collection };
  if (item.creator && providerForUrl(item.creator.url) === item.provider)
    result.creator = { ...item.creator };
  return result;
}

export async function resolveProviderMetadata(
  url: string,
  signal: AbortSignal
): Promise<ProviderMetadata> {
  const provider = providerForUrl(url);
  const title =
    provider === "movies123"
      ? movies123Title
      : provider === "animesaturn"
        ? animeSaturnTitle
        : provider === "animeunity"
          ? animeUnityTitle
          : undefined;
  if (title) {
    const inspected = await title(url, signal);
    return providerMetadata(inspected.item);
  }
  if (provider === "archives")
    return providerMetadata(await archiveEpisode(url, signal));
  if (provider === "spotify") {
    const browsed = await browseSpotify({ url }, signal);
    return providerMetadata(browsed.item);
  }
  if (providerForUrl(url) !== "streamingcommunity") return {};
  const context = /\/titles\/\d+-[\w-]+$/u.test(new URL(url).pathname)
    ? { titleUrl: url, seasonUrl: undefined, episodeId: undefined }
    : await streamingCommunityWatchContext(url, signal);
  const page = await streamingCommunityList(
    context.seasonUrl ?? context.titleUrl,
    signal
  );
  const item = page.items.find((row) =>
    context.episodeId !== undefined
      ? new URL(row.url).searchParams.get("e") === String(context.episodeId)
      : row.url === context.titleUrl
  );
  return providerMetadata(item);
}

export function createProviderMetadata({
  store,
  cachedItem,
  resolve = resolveProviderMetadata,
  onChange,
}: {
  store: Store;
  cachedItem: (url: string) => ProviderItem | undefined;
  resolve?: typeof resolveProviderMetadata;
  onChange: () => void;
}) {
  const shutdown = new AbortController();
  const cache = new Map<string, { value: ProviderMetadata; expires: number }>();
  const pending = new Map<string, Promise<ProviderMetadata>>();
  const waiting: Array<() => void> = [];
  let active = 0;
  const cached = (url: string) => {
    const item = cachedItem(url);
    if (item) return providerMetadata(item);
    const found = cache.get(url);
    return found && found.expires > Date.now() ? found.value : undefined;
  };
  const load = (url: string): Promise<ProviderMetadata> => {
    const known = cached(url);
    if (known) return Promise.resolve(known);
    const existing = pending.get(url);
    if (existing) return existing;
    if (
      shutdown.signal.aborted ||
      pending.size >= 100 ||
      ![
        "streamingcommunity",
        "movies123",
        "animesaturn",
        "animeunity",
        "archives",
        "spotify",
      ].includes(providerForUrl(url) ?? "")
    )
      return Promise.resolve({});
    const task = Promise.withResolvers<ProviderMetadata>();
    const start = () => {
      if (shutdown.signal.aborted) {
        pending.delete(url);
        task.resolve({});
        return;
      }
      active++;
      void Promise.resolve()
        .then(() => resolve(url, shutdown.signal))
        .catch(() => ({}))
        .then((value) => {
          if (!shutdown.signal.aborted) {
            makeRoom(cache, 100);
            cache.set(url, {
              value,
              expires:
                Date.now() + (Object.keys(value).length ? 20 : 5) * 60_000,
            });
          }
          task.resolve(value);
        })
        .finally(() => {
          active--;
          pending.delete(url);
          waiting.shift()?.();
        });
    };
    pending.set(url, task.promise);
    if (active < 2) start();
    else waiting.push(start);
    return task.promise;
  };
  return {
    cached,
    load,
    refreshHistory(this: void, items: HistoryItem[]) {
      for (const item of items.filter(
        (played) => !played.watched && played.position > 0
      )) {
        const entry = store.historySource(item.mediaId);
        if (!entry || !entry.source.startsWith("web:")) continue;
        void load(entry.source.slice(4))
          .then((metadata) => {
            if (
              !shutdown.signal.aborted &&
              Object.keys(metadata).length &&
              store.enrichHistorySource(item.mediaId, entry.source, metadata)
            )
              onChange();
          })
          .catch(constVoid);
      }
    },
    close() {
      shutdown.abort();
      cache.clear();
      for (const start of waiting.splice(0)) start();
    },
  };
}
