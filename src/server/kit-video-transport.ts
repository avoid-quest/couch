import {
  PlaybackUnavailable,
  runSourceEffect,
  SourceRequestConfig,
  type SourceError,
} from "@avoid.quest/sources";
import { Effect, Result } from "effect";
import type { HttpClient } from "effect/http";
import { boundedBytes, GuideError } from "./iptv-feeds";
import { rejectHlsDrm, type VideoDeliveryOptions } from "./kit-video-media";
import { sourceSession } from "./providers/source";
import { stripCrossOriginHeaders } from "./public-network";
import { ExtractionError, UnavailableError } from "./media-errors";

export type KitVideoOptions = KitInspectOptions & VideoDeliveryOptions;

export type KitInspectOptions = {
  signal?: AbortSignal;
  streamingCommunityOrigin?: string;
  fetch?: typeof fetch;
};

export const RESOLVE_TIMEOUT_MS = 25_000;
export const INSPECT_TIMEOUT_MS = 15_000;
export const isCleanHttps = (url: URL) =>
  url.protocol === "https:" && !url.port && !url.username && !url.password;

export const MAX_HLS_MANIFEST_BYTES = 512 * 1024;
export const PLAYLIST_TOO_LARGE = "The website returned too much playlist data.";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// Read an HLS master once with the manifest size bound and return a fresh Response for Kit.
export async function captureBoundedManifest(
  response: Response,
  source: string,
  signal: AbortSignal,
): Promise<{ text: string; response: Response }> {
  const bytes = await boundedBytes(response, MAX_HLS_MANIFEST_BYTES, signal).catch((error) => {
    signal.throwIfAborted();
    if (!(error instanceof GuideError && error.status === 413)) throw error;
    throw new PlaybackUnavailable({
      source,
      reason: "playlist-too-large",
      message: error.message,
    });
  });
  const text = new TextDecoder().decode(bytes);
  const copy = new Response(text, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  if (response.url) Object.defineProperty(copy, "url", { value: response.url });
  return { text, response: copy };
}

function mapSourceError(error: SourceError, timedOut: boolean): ExtractionError {
  if (timedOut) return new ExtractionError("The website took too long to respond. Try again.");
  switch (error._tag) {
    case "NotFound":
      return new UnavailableError("This video is unavailable or was removed.");
    case "PlaybackUnavailable":
      if (error.reason === "playlist-too-large") return new ExtractionError(PLAYLIST_TOO_LARGE);
      if (error.reason === "offline")
        return new UnavailableError("This live stream is offline or has not started yet.");
      if (error.reason === "drm")
        return new UnavailableError("This item requires DRM playback, which is not supported.");
      if (error.reason === "no-access-token" || error.reason === "LOGIN_REQUIRED")
        return new UnavailableError(
          "This website requires an account or browser session. Website sign-in is not supported yet.",
        );
      if (error.reason === "invalid-manifest" || error.reason === "missing-embed")
        return new ExtractionError("The website changed its player or this item is unavailable.");
      return new UnavailableError("This video is unavailable or was removed.");
    case "Blocked":
      if (error.reason === "geo")
        return new UnavailableError("This isn't available in your region.");
      if (error.reason === "login-wall" || error.reason === "forbidden")
        return new UnavailableError(
          "This website requires an account or browser session. Website sign-in is not supported yet.",
        );
      if (error.reason === "bot-challenge")
        return new ExtractionError("The website refused this request. Try again shortly.");
      return new ExtractionError("The direct stream is unavailable.");
    case "RateLimited": {
      const ms = error.retryAfterMs;
      return new ExtractionError(
        ms
          ? `The website is busy. Try again in ${Math.max(1, Math.ceil(ms / 1000))} s.`
          : "The website is busy. Try again shortly.",
      );
    }
    case "InvalidInput":
      return new ExtractionError(
        error.source === "streamingcommunity"
          ? "Paste a StreamingCommunity film or episode link. Browsing, series and season links are not supported."
          : "Couldn't open this page. It may be unsupported.",
      );
    case "SchemaDrift":
      return new ExtractionError("The website changed its player or this item is unavailable.");
    default:
      return new ExtractionError("The website did not respond. Try again shortly.");
  }
}

export async function runKitEffect<A>(
  effect: Effect.Effect<A, SourceError, HttpClient.HttpClient>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  cacheKey: typeof fetch,
  fetchImpl: typeof fetch,
): Promise<{ value: A; cancellation: AbortSignal }> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const cancellation = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const outcome = await runSourceEffect(
    effect.pipe(
      Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0, timeoutMs: 12_000 }),
      Effect.result,
    ),
    { signal: cancellation, cache: sourceSession(cacheKey).cache, fetch: fetchImpl },
  ).catch((error: unknown) => {
    signal?.throwIfAborted();
    if (deadline.aborted)
      throw new ExtractionError("The website took too long to respond. Try again.");
    throw error;
  });
  signal?.throwIfAborted();
  if (Result.isFailure(outcome)) throw mapSourceError(outcome.failure, deadline.aborted);
  return { value: outcome.success, cancellation };
}

export type GuardedFetchOptions = {
  allow: (url: URL, method: string, hop: number) => boolean;
  maxRedirects?: number;
  transformUrl?: (url: URL) => URL;
  sanitizeHeaders?: (url: URL, headers: Headers) => void;
  defaultUserAgent?: string;
};

// Enforce each provider's host/path allowlist and strip cross-origin headers on every redirect hop.
export function createGuardedFetch(
  request: typeof fetch,
  options: GuardedFetchOptions,
): typeof fetch {
  const maxRedirects = options.maxRedirects ?? 0;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    let method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let body = init?.body ?? (input instanceof Request ? input.body : undefined);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const original = new URL(rawUrl);
    let current = options.transformUrl ? options.transformUrl(original) : original;
    for (let hop = 0; ; hop++) {
      if (!options.allow(current, method, hop)) throw new TypeError("Unexpected video host.");
      options.sanitizeHeaders?.(current, headers);
      if (options.defaultUserAgent && !headers.has("user-agent"))
        headers.set("user-agent", options.defaultUserAgent);
      const response = await request(current.href, {
        ...init,
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : body,
        credentials: "omit",
        redirect: maxRedirects > 0 ? "manual" : "error",
      });
      const location = response.headers.get("location");
      if (!maxRedirects || !location || !REDIRECT_STATUSES.has(response.status)) {
        if (current.href !== original.href && !response.url)
          Object.defineProperty(response, "url", { value: current.href });
        return response;
      }
      await response.body?.cancel().catch(() => {});
      if (hop >= maxRedirects) throw new TypeError("Too many video redirects.");
      let next = new URL(location, current);
      if (options.transformUrl) next = options.transformUrl(next);
      if (next.origin !== current.origin) stripCrossOriginHeaders(headers);
      if (
        (response.status === 303 && method !== "HEAD") ||
        ([301, 302].includes(response.status) && method === "POST")
      ) {
        method = "GET";
        body = undefined;
        for (const name of ["content-type", "content-length", "transfer-encoding"])
          headers.delete(name);
      }
      current = next;
    }
  }) as typeof fetch;
}

export async function fetchHlsMaster(
  url: string,
  headers: Record<string, string>,
  guarded: typeof fetch,
  signal: AbortSignal,
  live: boolean,
): Promise<{ url: string; text: string }> {
  let response: Response;
  try {
    response = await guarded(url, {
      method: "GET",
      headers: {
        ...headers,
        Accept: "application/vnd.apple.mpegurl, application/x-mpegURL, text/plain",
      },
      signal,
    });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ExtractionError) throw error;
    throw new ExtractionError("The website did not load this stream. Try again shortly.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 410)
      throw new UnavailableError(
        live
          ? "This live stream is offline or has not started yet."
          : "This video is unavailable or was removed.",
      );
    if (response.status === 401 || response.status === 403)
      throw new UnavailableError(
        "This website requires an account or browser session. Website sign-in is not supported yet.",
      );
    throw new ExtractionError("The website did not load this stream. Try again shortly.");
  }
  const bytes = await boundedBytes(response, MAX_HLS_MANIFEST_BYTES, signal).catch((error) => {
    signal.throwIfAborted();
    throw new ExtractionError(
      error instanceof GuideError && error.status === 413
        ? PLAYLIST_TOO_LARGE
        : "The website did not load this stream. Try again shortly.",
    );
  });
  const text = new TextDecoder().decode(bytes);
  if (!/^\uFEFF?#EXTM3U(?:\r?\n|$)/.test(text))
    throw new ExtractionError("The website returned an invalid HLS playlist.");
  rejectHlsDrm(text);
  return { url: response.url || url, text };
}
