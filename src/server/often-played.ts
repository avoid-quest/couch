import { setImmediate } from "node:timers/promises";

import type { QueueEntry } from "../shared/protocol";
import {
  mediaIdentity,
  providerForUrl,
  publishes,
  type ProviderItem,
} from "../shared/providers";
import { seriesPage } from "../shared/series";
import { playsSince } from "./continue";
import { logFailure } from "./log";
import { pageItemId } from "./providers/http";
import { isEpisode, publicPage } from "./series";
import type { Store } from "./store";

const hour = 60 * 60_000;
const month = 30 * 24 * hour;
const often = 3;
const atMost = 12;

const pageKey = (url: string) =>
  mediaIdentity(seriesPage(url)) ??
  seriesPage(url).replace(/\/$/u, "").toLowerCase();

function publisherOf(entry: QueueEntry): ProviderItem | undefined {
  const series = isEpisode(entry) ? entry.collection : undefined;
  const page = series?.parent ?? series ?? entry.creator;
  const provider = page && providerForUrl(page.url);
  if (!page || !provider || provider === "bandcamp") return;
  const url = seriesPage(page.url);
  const item: ProviderItem = {
    id: pageItemId(provider, url),
    provider,
    kind: series ? "collection" : "channel",
    title: url === page.url ? page.title : (entry.subtitle ?? page.title),
    url,
  };
  return publishes(item) ? item : undefined;
}

export function createOftenPlayed(store: Store, now = Date.now) {
  const read = async (saved: ProviderItem[]) => {
    const isSaved = new Set(saved.map(({ url }) => pageKey(url)));
    const played = new Map<
      string,
      { item: ProviderItem; things: Set<string>; at: number }
    >();
    let count = 0;
    for await (const plays of playsSince(store, now() - month))
      for (const { mediaId, lastPlayedAt: at, isSkipped } of plays) {
        // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
        if (++count % 100 === 0) await setImmediate();
        const entry = isSkipped ? null : store.historySource(mediaId);
        const item = entry ? publisherOf(entry) : undefined;
        if (!entry || !item || isSaved.has(pageKey(item.url))) continue;
        const before = played.get(item.id);
        const thing = mediaIdentity(publicPage(entry) ?? "") ?? mediaId;
        played.set(item.id, {
          things: (before?.things ?? new Set()).add(thing),
          ...(before && before.at > at
            ? { item: before.item, at: before.at }
            : { item, at }),
        });
      }
    return [...played.values()]
      .filter(({ things }) => things.size >= often)
      .toSorted((a, b) => b.things.size - a.things.size || b.at - a.at)
      .slice(0, atMost)
      .map(({ item }) => item);
  };
  let known: { at: number; items: Promise<ProviderItem[]> } | undefined;
  const readAgain = async (saved: ProviderItem[]) => {
    try {
      return await read(saved);
    } catch (error) {
      logFailure("What the house often plays couldn't be read", error);
      known = undefined;
      return [];
    }
  };
  return async (saved: ProviderItem[]) => {
    if (!known || Math.abs(now() - known.at) >= hour) {
      const items = readAgain(saved);
      known = { at: now(), items };
    }
    const isSaved = new Set(saved.map(({ url }) => pageKey(url)));
    const all = await known.items;
    return all.filter(({ url }) => !isSaved.has(pageKey(url)));
  };
}
