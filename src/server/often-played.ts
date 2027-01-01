import { setImmediate } from "node:timers/promises";
import type { QueueEntry } from "../shared/protocol";
import { mediaIdentity, providerForUrl, publishes, type ProviderItem } from "../shared/providers";
import { playsSince } from "./continue";
import { pageItemId } from "./providers/http";
import { seriesPage } from "../shared/series";
import { isEpisode, publicPage } from "./series";
import type { Store } from "./store";

const hour = 60 * 60_000;
const month = 30 * 24 * hour;
const often = 3;
// New reads each once an hour, beside everything saved; what the house plays most comes first.
const atMost = 12;

/** A page wherever its site is, and a season as its series. */
const pageKey = (url: string) =>
  mediaIdentity(seriesPage(url)) ?? seriesPage(url).replace(/\/$/, "").toLowerCase();

/** Where what comes after a played item is published: its series or programme, else who made it. */
function publisherOf(entry: QueueEntry): ProviderItem | undefined {
  const series = isEpisode(entry) ? entry.collection : undefined;
  const page = series?.parent ?? series ?? entry.creator;
  const provider = page && providerForUrl(page.url);
  // One album on Bandcamp is a dozen songs, so its artist would be here after one evening.
  if (!page || !provider || provider === "bandcamp") return;
  const url = seriesPage(page.url);
  const item: ProviderItem = {
    id: pageItemId(provider, url),
    provider,
    kind: series ? "collection" : "channel",
    // An episode can come with its season alone, and names its series beside it.
    title: url === page.url ? page.title : (entry.subtitle ?? page.title),
    url,
  };
  return publishes(item) ? item : undefined;
}

/**
 * What the house follows without having saved it: the series, programmes and channels it played at least three things of
 * this month. It stays the same for an hour, so New asks for no more than these in one.
 */
export function createOftenPlayed(store: Store, now = Date.now) {
  const read = async (saved: ProviderItem[]) => {
    const isSaved = new Set(saved.map(({ url }) => pageKey(url)));
    const played = new Map<string, { item: ProviderItem; things: Set<string>; at: number }>();
    let count = 0;
    for await (const plays of playsSince(store, now() - month))
      for (const { mediaId, lastPlayedAt: at, isSkipped } of plays) {
        // About a millisecond's worth at a time, so Live's sound passes.
        if (++count % 100 === 0) await setImmediate();
        const entry = isSkipped ? null : store.historySource(mediaId);
        const item = entry ? publisherOf(entry) : undefined;
        if (!entry || !item || isSaved.has(pageKey(item.url))) continue;
        const before = played.get(item.id);
        // One thing can be in Played under several addresses, and for several people.
        const thing = mediaIdentity(publicPage(entry) ?? "") ?? mediaId;
        played.set(item.id, {
          things: (before?.things ?? new Set()).add(thing),
          ...(before && before.at > at ? { item: before.item, at: before.at } : { item, at }),
        });
      }
    return [...played.values()]
      .filter(({ things }) => things.size >= often)
      .toSorted((a, b) => b.things.size - a.things.size || b.at - a.at)
      .slice(0, atMost)
      .map(({ item }) => item);
  };
  let known: { at: number; items: Promise<ProviderItem[]> } | undefined;
  return async (saved: ProviderItem[]) => {
    if (!known || Math.abs(now() - known.at) >= hour) {
      const items = read(saved).catch((error): ProviderItem[] => {
        console.error("What the house often plays couldn't be read", error);
        known = undefined;
        return [];
      });
      known = { at: now(), items };
    }
    const isSaved = new Set(saved.map(({ url }) => pageKey(url)));
    return (await known.items).filter(({ url }) => !isSaved.has(pageKey(url)));
  };
}
