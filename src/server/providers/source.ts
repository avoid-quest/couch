import { isSourceError, SourceRequestConfig, type SourceItem } from "@avoid.quest/sources";
import { Effect } from "effect";
import type { ProviderId, ProviderItem, ProviderPage } from "../../shared/providers";
import { animeUnityPageUrl } from "../../shared/animeunity";
import { movies123PageUrl } from "../../shared/movies123";
import { animeSaturnPageUrl } from "../../shared/animesaturn";
import { label, ProviderError, providerItemId } from "./http";

export const animeTracker = "https://domains-tracker.server66.workers.dev/get";
// Paging through a list reads its pages again: they come from the source's cache for 30 s.
export const withPageCache = Effect.updateService(SourceRequestConfig, (config) => ({
  ...config,
  cacheTtlMs: 30_000,
}));

/** The catalogue's words for a source's failure; a cancelled call keeps its signal's reason. */
export const providerFailure =
  (signal?: AbortSignal, drift = "The provider changed this page or it is unavailable.") =>
  (error: unknown): never => {
    signal?.throwIfAborted();
    if (!isSourceError(error)) throw error;
    switch (error._tag) {
      case "InvalidInput":
        throw new ProviderError("Invalid provider URL or search.", 400);
      case "NotFound":
        throw new ProviderError("The provider does not have this episode or page.", 404);
      case "RateLimited": {
        const ms = error.retryAfterMs;
        throw new ProviderError(
          ms
            ? `The provider is busy. Try again in ${Math.max(1, Math.ceil(ms / 1000))} s.`
            : "The provider is busy. Try again shortly.",
          429,
        );
      }
      case "SchemaDrift":
        throw new ProviderError(drift);
      default:
        throw new ProviderError("The provider did not load this page. Try again shortly.");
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
    if (!page) throw new ProviderError("Invalid episode page.");
    return page.href;
  }
  return url;
}

export function sourceItem(provider: ProviderId, value: SourceItem): ProviderItem {
  const url = pageUrl(provider, value.url);
  const title = label(value.title);
  if (!title) throw new ProviderError("The provider returned an untitled item.");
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
    thumbnail: value.images?.[0]?.url,
    description: label(value.description, 2000),
    subtitle: label(value.subtitle, 300),
    live: value.live,
    duration: value.durationSec,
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

export function sourcePage(provider: ProviderId, value: SourceItem): ProviderPage {
  const item = sourceItem(provider, value);
  return {
    item,
    title: item.title,
    thumbnail: item.thumbnail,
    description: item.description,
    subtitle: item.subtitle,
    parent: item.collection,
    items:
      value.type === "media" ? [item] : (value.items ?? []).map((row) => sourceItem(provider, row)),
    count: value.type === "collection" ? value.count : undefined,
  };
}
