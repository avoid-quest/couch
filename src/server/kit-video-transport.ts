import {
  fetchWithValidatedRedirectResult,
  isSourceError,
  type SourceError,
} from "@avoid.quest/sources";
import { Cause } from "effect";
import { constVoid } from "effect/Function";

import { rejectHlsDrm, type VideoDeliveryOptions } from "./kit-video-media";
import { ExtractionError, UnavailableError } from "./media-errors";
import { catalogueTransport, readProviderText } from "./providers/http";

export type KitVideoOptions = KitInspectOptions & VideoDeliveryOptions;

export type KitInspectOptions = {
  signal?: AbortSignal;
  streamingCommunityOrigin?: string;
};

export const RESOLVE_TIMEOUT_MS = 25_000;
export const INSPECT_TIMEOUT_MS = 15_000;
export const isCleanHttps = (url: URL) =>
  url.protocol === "https:" && !url.port && !url.username && !url.password;

export const MAX_HLS_MANIFEST_BYTES = 512 * 1024;
export const PLAYLIST_TOO_LARGE =
  "The website sent something Couch can't play.";

// oxlint-disable-next-line complexity -- a plain table: one sentence for each failure
function mapSourceError(error: SourceError): ExtractionError {
  switch (error._tag) {
    case "NotFound":
      return new UnavailableError("This isn't available, or was removed.");
    case "PlaybackUnavailable":
      if (error.reason === "offline")
        return new UnavailableError(
          "This stream is offline or hasn't started yet."
        );
      if (error.reason === "drm")
        return new UnavailableError(
          "This is copy-protected, so Couch can't play it."
        );
      if (
        error.reason === "no-access-token" ||
        error.reason === "LOGIN_REQUIRED"
      )
        return new UnavailableError(
          "This website asks for an account. Couch can't sign in yet."
        );
      if (
        error.reason === "invalid-manifest" ||
        error.reason === "missing-embed" ||
        error.reason === "js-challenge"
      )
        return new ExtractionError("The website changed, or this was removed.");
      return new UnavailableError("This isn't available, or was removed.");
    case "Blocked":
      if (error.reason === "geo")
        return new UnavailableError("This isn't available in your region.");
      if (error.reason === "login-wall" || error.reason === "forbidden")
        return new UnavailableError(
          "This website asks for an account. Couch can't sign in yet."
        );
      if (error.reason === "bot-challenge")
        return new ExtractionError(
          "The website refused to send this. Try again shortly."
        );
      return new ExtractionError("The website doesn't offer this to play.");
    case "RateLimited": {
      const ms = error.retryAfterMs;
      return new ExtractionError(
        ms
          ? `The website is busy. Try again in ${Math.max(1, Math.ceil(ms / 1000))} s.`
          : "The website is busy. Try again shortly."
      );
    }
    case "InvalidInput":
      return new ExtractionError(
        error.source === "streamingcommunity"
          ? "Paste a StreamingCommunity film or episode link. Browsing, series and season links are not supported."
          : "Couch can't play this page."
      );
    case "SchemaDrift":
      return new ExtractionError("The website changed, or this was removed.");
    case "Upstream":
      if (error.maxBytes !== undefined && error.source !== "youtube")
        return new ExtractionError(PLAYLIST_TOO_LARGE);
      break;
    case "NetworkError":
      break;
  }
  return new ExtractionError("The website did not respond. Try again shortly.");
}

export const playbackFailure =
  (signal: AbortSignal | undefined, deadline?: AbortSignal) =>
  (error: unknown): never => {
    signal?.throwIfAborted();
    if (deadline?.aborted || Cause.isTimeoutError(error))
      throw new ExtractionError(
        "The website took too long to respond. Try again."
      );
    throw isSourceError(error) ? mapSourceError(error) : error;
  };

export type GuardedFetchOptions = {
  allow: (url: URL, method: string, hop: number) => boolean;
  maxRedirects?: number;
  transformUrl?: (url: URL) => URL;
  sanitizeHeaders?: (url: URL, headers: Headers) => void;
  defaultUserAgent?: string;
};

const refused = () =>
  new TypeError("The website sent something Couch can't play.");

export function createGuardedFetch({
  allow,
  maxRedirects = 0,
  transformUrl = (url) => url,
  sanitizeHeaders,
  defaultUserAgent,
}: GuardedFetchOptions): typeof fetch {
  const guarded = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input instanceof Request) throw refused();
    let hop = 0;
    const result = await fetchWithValidatedRedirectResult({
      url: transformUrl(new URL(input)).href,
      init: { ...init, credentials: "omit" },
      maxRedirects,
      rewriteRedirect: transformUrl,
      stripCrossOriginHeaders: true,
      invalidUrlReason: "invalid-url",
      validateUrl: (url) => ({ ok: true, url }),
      fetchImpl: (href, request = {}) => {
        const url = new URL(href);
        if (!allow(url, request.method?.toUpperCase() ?? "GET", hop++))
          throw refused();
        const headers = new Headers(request.headers);
        sanitizeHeaders?.(url, headers);
        if (defaultUserAgent && !headers.has("user-agent"))
          headers.set("user-agent", defaultUserAgent);
        request.headers = headers;
        return catalogueTransport.fetch(href, request);
      },
    });
    if (!result.ok) throw refused();
    const { response, resolvedUrl } = result;
    if (!response.url)
      Object.defineProperty(response, "url", { value: resolvedUrl });
    return response;
  };
  return Object.assign(guarded, { preconnect: (): void => undefined });
}

export async function fetchHlsMaster(
  url: string,
  headers: Record<string, string>,
  guarded: typeof fetch,
  signal: AbortSignal,
  live: boolean
): Promise<{ url: string; text: string }> {
  let response: Response;
  try {
    response = await guarded(url, {
      method: "GET",
      headers: {
        ...headers,
        Accept:
          "application/vnd.apple.mpegurl, application/x-mpegURL, text/plain",
      },
      signal,
    });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ExtractionError) throw error;
    throw new ExtractionError(
      "The website didn't send this. Try again shortly."
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(constVoid);
    if (response.status === 404 || response.status === 410)
      throw new UnavailableError(
        live
          ? "This stream is offline or hasn't started yet."
          : "This isn't available, or was removed."
      );
    if (response.status === 401 || response.status === 403)
      throw new UnavailableError(
        "This website asks for an account. Couch can't sign in yet."
      );
    throw new ExtractionError(
      "The website didn't send this. Try again shortly."
    );
  }
  const text = await readProviderText(
    response,
    MAX_HLS_MANIFEST_BYTES,
    signal,
    new ExtractionError(PLAYLIST_TOO_LARGE),
    new ExtractionError("The website didn't send this. Try again shortly.")
  ).catch((error: unknown) => {
    signal.throwIfAborted();
    if (error instanceof ExtractionError) throw error;
    throw new ExtractionError(
      "The website didn't send this. Try again shortly.",
      { cause: error }
    );
  });
  if (!/^\uFEFF?#EXTM3U(?:\r?\n|$)/u.test(text))
    throw new ExtractionError("The website sent something Couch can't play.");
  rejectHlsDrm(text);
  return { url: response.url || url, text };
}
