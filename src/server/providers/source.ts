import { isSourceError, SourceRequestConfig, type SourceItem } from "@avoid.quest/sources";
import { Effect } from "effect";
import {
  providerPageSize,
  type ProviderId,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import type { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { runtime } from "../runtime";
import { animeUnityPageUrl, isAnimeUnityHost } from "../../shared/animeunity";
import { movies123PageUrl } from "../../shared/movies123";
import { animeSaturnPageUrl } from "../../shared/animesaturn";
import { catalogueTransport, label, ProviderError, providerItemId } from "./http";

// Only a public GET may follow a provider domain move. Keep the requested
// path and never replay a form, cookie or CSRF token to a new origin.
export async function catalogueFetch(input: string | URL | Request, init?: RequestInit) {
  const original = new URL(input instanceof Request ? input.url : input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const move = isAnimeUnityHost(original.hostname) && method === "GET";
  const options: RequestInit = {
    ...init,
    method,
    credentials: "omit",
    redirect: move ? "manual" : "error",
  };
  let url = original;
  for (let hop = 0; ; hop++) {
    const response = await catalogueTransport.fetch(
      hop === 0 && input instanceof Request ? input : url.href,
      options,
    );
    const location = response.headers.get("location");
    if (!move || !location || ![301, 302, 303, 307, 308].includes(response.status)) {
      if (url !== original && !response.url)
        Object.defineProperty(response, "url", { value: url.href });
      return response;
    }
    await response.body?.cancel();
    const next = URL.parse(location, url);
    if (
      !next ||
      hop >= 3 ||
      next.protocol !== "https:" ||
      next.port ||
      next.username ||
      next.password ||
      !isAnimeUnityHost(next.hostname) ||
      next.origin === url.origin ||
      (next.href !== next.origin + "/" && next.pathname + next.search !== url.pathname + url.search)
    )
      throw new ProviderError("The website sent something Couch can't read. Try again.");
    options.headers = {};
    url = new URL(next.origin);
    url.pathname = original.pathname;
    url.search = original.search;
  }
}

// Paging through a list reads its pages again: they come from the source's cache for 30 s.
export const withPageCache = Effect.updateService(SourceRequestConfig, (config) => ({
  ...config,
  cacheTtlMs: 30_000,
}));

/** The catalogue's words for a source's failure; a cancelled call keeps its signal's reason. */
export const providerFailure =
  (signal?: AbortSignal, drift = "The website changed, or this page was removed.") =>
  (error: unknown): never => {
    signal?.throwIfAborted();
    if (!isSourceError(error)) throw error;
    switch (error._tag) {
      case "InvalidInput":
        throw new ProviderError("Couch can't open this.", 400);
      case "NotFound":
        throw new ProviderError("The website doesn't have this.", 404);
      case "RateLimited": {
        const ms = error.retryAfterMs;
        throw new ProviderError(
          ms
            ? `The website is busy. Try again in ${Math.max(1, Math.ceil(ms / 1000))} s.`
            : "The website is busy. Try again shortly.",
          429,
        );
      }
      case "SchemaDrift":
        throw new ProviderError(drift);
      default:
        throw new ProviderError("The website didn't load this. Try again shortly.");
    }
  };

// Persist the public page used by existing favorites, never a backend's local ID
// (Twitch reuses these across resources) or an expiring media address.
function pageUrl(provider: ProviderId, url: string) {
  if (provider === "animeunity" || provider === "animesaturn" || provider === "movies123") {
    const page =
      provider === "animeunity"
        ? animeUnityPageUrl(url)
        : provider === "movies123"
          ? movies123PageUrl(url)
          : animeSaturnPageUrl(url);
    if (!page) throw new ProviderError("This page is too old. Open it again.");
    return page.href;
  }
  return url;
}

/** An item's cover: its largest address, and every size when there is more than one. */
export const cover = ({ images }: Pick<SourceItem, "images">) => ({
  thumbnail: images?.[0]?.url,
  ...(images && images.length > 1 ? { images } : {}),
});

export function sourceItem(provider: ProviderId, value: SourceItem): ProviderItem {
  const url = pageUrl(provider, value.url);
  const title = label(value.title);
  if (!title) throw new ProviderError("The website sent something Couch can't read. Try again.");
  const item: ProviderItem = {
    provider,
    id: providerItemId(provider, url),
    url,
    title,
    kind:
      value.type === "media"
        ? "media"
        : ["channel", "artist", "profile"].includes(value.kind)
          ? "channel"
          : "collection",
    ...cover(value),
    description: label(value.description, 2000),
    subtitle: label(value.subtitle, 300),
    live: value.live,
    duration: value.durationSec,
    ...(value.publishedAt ? { publishedAt: value.publishedAt } : {}),
  };
  if (value.creator?.url && value.creator.url !== value.url)
    item.creator = {
      url: pageUrl(provider, value.creator.url),
      title: label(value.creator.name) ?? title,
    };
  if (value.parent?.title)
    item.collection = {
      url: pageUrl(provider, value.parent.url),
      title: label(value.parent.title) ?? title,
      ...(value.parent.index !== undefined ? { index: value.parent.index } : {}),
    };
  if (value.copies) item.copies = [...value.copies];
  return item;
}

/** A page of lists as its source has it: what it is, then the lists, a page at a time. */
export async function browseLists(
  provider: ProviderId,
  source: Pick<typeof SoundCloud, "get" | "list">,
  url: string,
  cursor: string | undefined,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  const read = Effect.gen(function* () {
    const about = cursor ? undefined : yield* source.get(url);
    return { about, page: yield* source.list(url, { cursor, limit: providerPageSize }) };
  }).pipe(withPageCache);
  const { about, page } = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  return {
    ...(about ? sourcePage(provider, about) : {}),
    count: page.total,
    items: page.items.map((row) => sourceItem(provider, row)),
    nextCursor: page.nextCursor,
  };
}

export function sourcePage(provider: ProviderId, value: SourceItem): ProviderPage {
  const item = sourceItem(provider, value);
  return {
    item,
    title: item.title,
    thumbnail: item.thumbnail,
    images: item.images,
    description: item.description,
    subtitle: item.subtitle,
    parent: item.collection,
    items:
      value.type === "media" ? [item] : (value.items ?? []).map((row) => sourceItem(provider, row)),
    count: value.type === "collection" ? value.count : undefined,
  };
}
