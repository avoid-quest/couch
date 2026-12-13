import {
  createSourceCache,
  type SourceCacheShape,
  runSourceEffect,
  SourceRequestConfig,
  type SourceError,
  type SourceItem,
} from "@avoid.quest/sources";
import { Effect, Result } from "effect";
import type { HttpClient } from "effect/http";
import type { ProviderId, ProviderItem, ProviderPage } from "../../shared/providers";
import { animeUnityPageUrl, isAnimeUnityHost } from "../../shared/animeunity";
import { animeSaturnPageUrl } from "../../shared/animesaturn";
import {
  catalogueTransport,
  readProviderText,
  object,
  label,
  ProviderError,
  providerItemId,
} from "./http";

// One public session for Core. Couch owns page and live-state expiry. Kit can
// still reuse protocol state such as client IDs across requests.
const sessions = new WeakMap<typeof fetch, SourceCacheShape>();
export function sourceSession(request: typeof fetch) {
  let session = sessions.get(request);
  if (!session) {
    session = createSourceCache();
    sessions.set(request, session);
  }
  return session;
}

export const animeTracker = "https://domains-tracker.server66.workers.dev/get";
// Only a public GET may follow a provider domain move. Keep the requested
// path and never replay a form, cookie or CSRF token to a new origin.
export async function catalogueFetch(
  request: typeof fetch,
  input: string | URL | Request,
  init?: RequestInit,
) {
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
    const response = await request(url.href, options);
    if (url.href === animeTracker && response.ok) {
      const text = await readProviderText(
        response,
        1024 * 1024,
        options.signal ?? AbortSignal.timeout(12000),
        new ProviderError("Invalid domain tracker response."),
      );
      const data: unknown = JSON.parse(text);
      const entry = object(data) && object(data.animeunity) ? data.animeunity.full_url : undefined;
      const next = typeof entry === "string" ? new URL(entry) : undefined;
      if (
        !next ||
        next.href !== next.origin + "/" ||
        !isAnimeUnityHost(next.hostname) ||
        next.protocol !== "https:" ||
        next.port
      )
        throw new ProviderError("Invalid catalogue origin.");
      return new Response(next.href);
    }
    const location = response.headers.get("location");
    if (!move || !location || ![301, 302, 303, 307, 308].includes(response.status)) {
      if (url !== original && !response.url)
        Object.defineProperty(response, "url", { value: url.href });
      return response;
    }
    await response.body?.cancel();
    const next = new URL(location, url);
    if (
      hop >= 3 ||
      next.protocol !== "https:" ||
      next.port ||
      next.username ||
      next.password ||
      !isAnimeUnityHost(next.hostname) ||
      next.origin === url.origin ||
      (next.href !== next.origin + "/" && next.pathname + next.search !== url.pathname + url.search)
    )
      throw new ProviderError("Invalid catalogue redirect.");
    url = new URL(original.pathname + original.search, next.origin);
  }
}

export async function runSource<A>(
  effect: Effect.Effect<A, SourceError, HttpClient.HttpClient>,
  signal?: AbortSignal,
  request: typeof fetch = catalogueTransport.fetch,
): Promise<A> {
  signal?.throwIfAborted();
  const result = await runSourceEffect(
    effect.pipe(
      Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0, timeoutMs: 12_000 }),
      Effect.result,
    ),
    {
      cache: sourceSession(request),
      fetch: (input, init) => catalogueFetch(request, input, init),
      signal,
    },
  );
  if (Result.isSuccess(result)) return result.success;
  switch (result.failure._tag) {
    case "InvalidInput":
      throw new ProviderError("Invalid provider URL or search.", 400);
    case "NotFound":
      throw new ProviderError("The provider does not have this episode or page.", 404);
    case "RateLimited": {
      const ms = result.failure.retryAfterMs;
      throw new ProviderError(
        ms
          ? `The provider is busy. Try again in ${Math.max(1, Math.ceil(ms / 1000))} s.`
          : "The provider is busy. Try again shortly.",
        429,
      );
    }
    case "SchemaDrift":
      throw new ProviderError("The provider changed this page or it is unavailable.");
    default:
      throw new ProviderError("The provider did not load this page. Try again shortly.");
  }
}

// Persist the public page used by existing favorites, never a backend's local ID
// (Twitch reuses these across resources) or an expiring media address.
function pageUrl(provider: ProviderId, url: string) {
  if (provider === "animeunity" || provider === "animesaturn") {
    const page = provider === "animeunity" ? animeUnityPageUrl(url) : animeSaturnPageUrl(url);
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
