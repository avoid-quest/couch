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
import { movies123PageUrl } from "../../shared/movies123";
import { animeSaturnPageUrl } from "../../shared/animesaturn";
import {
  catalogueTransport,
  readProviderBytes,
  readProviderText,
  object,
  label,
  ProviderError,
  providerItemId,
} from "./http";

// One public session for Core. Couch owns page and live-state expiry. Kit can
// still reuse protocol state such as client IDs across requests.
// Kit scopes cached responses to the fetch function as well as the cache.
const sessions = new WeakMap<
  typeof fetch,
  {
    cache: SourceCacheShape;
    fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  }
>();
function sourceSession(request: typeof fetch) {
  let session = sessions.get(request);
  if (!session) {
    session = {
      cache: createSourceCache(),
      fetch: (input, init) => catalogueFetch(request, input, init),
    };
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
    const response = await request(
      hop === 0 && input instanceof Request ? input : url.href,
      options,
    );
    if (url.href === animeTracker && response.ok) {
      const text = await readProviderText(
        response,
        1024 * 1024,
        options.signal ?? AbortSignal.timeout(12000),
        new ProviderError("Invalid domain tracker response."),
      );
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ProviderError("Invalid domain tracker response.");
      }
      const entry = object(data) && object(data.animeunity) ? data.animeunity.full_url : undefined;
      const next = typeof entry === "string" ? URL.parse(entry) : undefined;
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
      throw new ProviderError("Invalid catalogue redirect.");
    options.headers = {};
    url = new URL(next.origin);
    url.pathname = original.pathname;
    url.search = original.search;
  }
}

// Reuse one bounded GET within a single resolution when two sequential Kit operations read the same page.
export function reuseDocumentFetch(
  upstream: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  match: (url: URL) => boolean,
  options?: { maxBytes?: number; normalizeUrl?: (url: URL) => URL },
): typeof fetch {
  const maxBytes = options?.maxBytes ?? 4 * 1024 * 1024;
  const normalizeUrl = options?.normalizeUrl;
  type Entry = {
    status: number;
    statusText: string;
    headers: [string, string][];
    body: Uint8Array<ArrayBuffer> | null;
    url: string;
  };
  let cached: { key: string; promise: Promise<Entry> } | undefined;
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    callerSignal?.throwIfAborted();
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const raw = new URL(input instanceof Request ? input.url : String(input));
    const parsed = normalizeUrl ? normalizeUrl(raw) : raw;
    if (method !== "GET" || !match(parsed)) return upstream(input, init);
    const key = parsed.href;
    if (cached?.key !== key) {
      const promise = upstream(input, init).then(async (response): Promise<Entry> => {
        const headers = [...response.headers.entries()].filter(
          ([name]) => name !== "content-encoding" && name !== "content-length",
        );
        const url = response.url || key;
        if (!response.ok || !response.body) {
          if (!response.ok && cached?.promise === promise) cached = undefined;
          await response.body?.cancel().catch(() => {});
          return {
            status: response.status,
            statusText: response.statusText,
            headers,
            body: null,
            url,
          };
        }
        const signal = callerSignal ?? AbortSignal.timeout(12_000);
        const body = await readProviderBytes(
          response,
          maxBytes,
          signal,
          new ProviderError("The provider returned too much data."),
        );
        return {
          status: response.status,
          statusText: response.statusText,
          headers,
          body,
          url,
        };
      });
      promise.catch(() => {
        if (cached?.promise === promise) cached = undefined;
      });
      cached = { key, promise };
    }
    const entry = await cached.promise;
    callerSignal?.throwIfAborted();
    const response = new Response(entry.body, {
      status: entry.status,
      statusText: entry.statusText,
      headers: entry.headers,
    });
    Object.defineProperty(response, "url", { value: entry.url });
    return response;
  };
  return Object.assign(fetcher, { preconnect: () => {} });
}

export function executeSourceEffect<A>(
  effect: Effect.Effect<A, SourceError, HttpClient.HttpClient>,
  options: {
    signal?: AbortSignal;
    cacheKey: typeof fetch;
    fetch?: typeof fetch;
    config?: Partial<{
      cacheTtlMs: number;
      maxBytes: number;
      maxRedirects: number;
      timeoutMs: number;
    }>;
  },
) {
  const session = sourceSession(options.cacheKey);
  return runSourceEffect(
    effect.pipe(
      Effect.provideService(SourceRequestConfig, {
        cacheTtlMs: 0,
        timeoutMs: 12_000,
        ...options.config,
      }),
      Effect.result,
    ),
    {
      cache: session.cache,
      fetch: options.fetch ?? session.fetch,
      signal: options.signal,
    },
  );
}

export async function runSource<A>(
  effect: Effect.Effect<A, SourceError, HttpClient.HttpClient>,
  signal?: AbortSignal,
  request: typeof fetch = catalogueTransport.fetch,
  schemaDriftMessage = "The provider changed this page or it is unavailable.",
): Promise<A> {
  signal?.throwIfAborted();
  const result = await executeSourceEffect(effect, { signal, cacheKey: request }).catch(
    (error: unknown) => {
      signal?.throwIfAborted();
      throw error;
    },
  );
  signal?.throwIfAborted();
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
      throw new ProviderError(schemaDriftMessage);
    default:
      throw new ProviderError("The provider did not load this page. Try again shortly.");
  }
}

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
