import {
  providerNames,
  type BrowseRequest,
  type ProviderId,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { makeRoom } from "../make-room";
import { orAborted } from "../or-aborted";

export type Adapter = (
  request: BrowseRequest,
  signal?: AbortSignal
) => Promise<ProviderPage>;
type Asked = { query: string; url: string; cursor: string };

const maxReads = Object.keys(providerNames).length + 1;
const keyOf = (provider: ProviderId, { query, url, cursor }: Asked) =>
  JSON.stringify([provider, query, url, cursor]);

export function createPages(
  browse: Record<ProviderId, Adapter>,
  shutdown: AbortSignal
) {
  const cache = new Map<string, { page: ProviderPage; expires: number }>();
  const pending = new Map<
    string,
    {
      promise: Promise<ProviderPage>;
      controller: AbortController;
      waiters: number;
    }
  >();
  const waiting: Array<() => void> = [];
  let active = 0;
  function takeTurn() {
    if (active < maxReads) {
      active++;
      return Promise.resolve();
    }
    const turn = Promise.withResolvers<void>();
    waiting.push(turn.resolve);
    return turn.promise;
  }
  function endTurn() {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
  function cachedItem(
    url: string,
    collection?: Pick<NonNullable<ProviderItem["collection"]>, "url" | "index">
  ): ProviderItem | undefined {
    for (const { page, expires } of [...cache.values()].toReversed()) {
      if (expires > Date.now()) {
        const item = page.items.find(
          (row) =>
            row.kind === "media" &&
            row.url === url &&
            (!collection ||
              (row.collection?.url === collection.url &&
                row.collection.index === collection.index))
        );
        if (item) return item;
      }
    }
  }

  async function readPage(
    provider: ProviderId,
    asked: Asked,
    signal: AbortSignal
  ) {
    signal.throwIfAborted();
    const { query, url, cursor } = asked;
    const page = await browse[provider](
      {
        ...(query ? { query } : {}),
        ...(url ? { url } : {}),
        ...(cursor ? { cursor } : {}),
      },
      signal
    );
    signal.throwIfAborted();
    makeRoom(cache, 100);
    cache.set(keyOf(provider, asked), {
      page,
      expires: Date.now() + (provider === "twitch" ? 20_000 : 60_000),
    });
    return page;
  }

  function start(provider: ProviderId, asked: Asked) {
    const key = keyOf(provider, asked);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, shutdown]);
    const promise = takeTurn()
      .then(() => readPage(provider, asked, signal).finally(endTurn))
      .finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
    const work = { promise, controller, waiters: 0 };
    pending.set(key, work);
    return work;
  }

  return {
    cachedItem,
    cached(provider: ProviderId, asked: Asked) {
      const known = cache.get(keyOf(provider, asked));
      return known && known.expires > Date.now() ? known.page : undefined;
    },
    async read(provider: ProviderId, asked: Asked, signal: AbortSignal) {
      signal.throwIfAborted();
      const key = keyOf(provider, asked);
      const work = pending.get(key) ?? start(provider, asked);
      work.waiters++;
      try {
        return await orAborted(work.promise, signal);
      } finally {
        if (--work.waiters === 0) {
          if (pending.get(key) === work) pending.delete(key);
          work.controller.abort();
        }
      }
    },
    clear: () => cache.clear(),
  };
}
