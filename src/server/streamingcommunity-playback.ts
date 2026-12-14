import { InvalidInput } from "@avoid.quest/sources";
import { StreamingCommunity } from "@avoid.quest/sources/streamingcommunity";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { sourceItem, withPageCache } from "./providers/source";
import { stripCrossOriginHeaders } from "./public-network";
import { ExtractionError } from "./media-errors";
import { buildKitWebMedia, mediaUrl, sanitizeMetadata } from "./kit-video-media";
import {
  captureBoundedManifest,
  createGuardedFetch,
  isCleanHttps,
  playbackFailure,
  INSPECT_TIMEOUT_MS,
  RESOLVE_TIMEOUT_MS,
  type KitVideoOptions,
  type KitInspectOptions,
} from "./kit-video-transport";
import { runtime } from "./runtime";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";

const VIX_EMBED_HOST_RE = /^vix(?:cloud|src)\.[a-z]{2,63}$/i;
const VIX_CONTENT_HOST_RE = /^[a-z\d-]+\.vix-content\.net$/i;

const isVixCloudMasterPlaylist = (url: URL, embed: URL) =>
  url.origin === embed.origin &&
  url.pathname === embed.pathname.replace("/embed/", "/playlist/") &&
  [...url.searchParams.keys()].every((key) =>
    ["b", "h", "token", "expires", "asn"].includes(key),
  ) &&
  /^[a-z\d_-]{16,128}$/i.test(url.searchParams.get("token") ?? "") &&
  /^[1-9]\d{8,12}$/.test(url.searchParams.get("expires") ?? "");

export async function resolveStreamingCommunity(
  target: string,
  options: KitVideoOptions,
): Promise<WebMediaSource> {
  const origin = new URL(target).origin;
  const scOptions = { servers: [origin], trackers: [] as const };
  let embed: URL | undefined;
  let manifest: { url: string; text: string } | undefined;

  const guarded = createGuardedFetch({
    maxRedirects: 0,
    allow: (url, method) => {
      if (method !== "GET" || !isCleanHttps(url) || url.hash) return false;
      if (url.origin === origin) return true;
      if (VIX_EMBED_HOST_RE.test(url.hostname) && /^\/embed\/[1-9]\d*$/.test(url.pathname)) {
        embed = url;
        return true;
      }
      if (!embed) return false;
      if (url.pathname.endsWith(".vtt") && !url.search)
        return url.origin === embed.origin || VIX_CONTENT_HOST_RE.test(url.hostname);
      return isVixCloudMasterPlaylist(url, embed);
    },
    sanitizeHeaders: (url, headers) => {
      // Never forward the signed VixCloud iframe Referer to the separate thumbnail CDN origin.
      if (embed && url.origin !== embed.origin && url.pathname.endsWith(".vtt")) {
        stripCrossOriginHeaders(headers);
        headers.delete("referer");
      }
    },
  });

  const capturing = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      const parsed = new URL(input instanceof Request ? input.url : String(input));
      const response = await guarded(input, init);
      if (method === "GET" && response.ok && embed && isVixCloudMasterPlaylist(parsed, embed)) {
        const captured = await captureBoundedManifest(
          response,
          "streamingcommunity",
          init?.signal ?? options.signal ?? AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
        );
        manifest = { url: parsed.href, text: captured.text };
        return captured.response;
      }
      return response;
    },
    { preconnect: () => {} },
  );

  const read = Effect.gen(function* () {
    const site = yield* StreamingCommunity.StreamingCommunity;
    const item = yield* site.get(target, scOptions);
    if (item.type === "collection") {
      return yield* new InvalidInput({
        input: target,
        message: "Series links are not playable without an episode.",
        source: "streamingcommunity",
      });
    }
    return [item, yield* site.getMedia(target, scOptions)] as const;
  }).pipe(
    Effect.timeout(RESOLVE_TIMEOUT_MS),
    withPageCache,
    // Its own session (Kit README.md:135; Layer.fresh "will not be shared", Layer.d.ts:3434): the page
    // read serves get() and getMedia() and no other call, so every request passes these host rules.
    Effect.provide(Layer.fresh(StreamingCommunity.layer)),
    Effect.provideService(FetchHttpClient.Fetch, capturing),
  );
  const [item, delivery] = await runtime
    .runPromise(read, { signal: options.signal })
    .catch(playbackFailure(options.signal));
  const primary = delivery.primary;
  if (!primary || !embed) throw new ExtractionError("The direct stream is unavailable.");
  const streamUrl = new URL(mediaUrl(primary.url));
  if (!isVixCloudMasterPlaylist(streamUrl, embed))
    throw new ExtractionError("The direct stream is unavailable.");

  const mapped = sourceItem("streamingcommunity", item);
  return buildKitWebMedia({
    extractor: "streamingcommunity",
    url: streamUrl.href,
    delivery,
    manifest: manifest?.url === streamUrl.href ? manifest : undefined,
    metadata: {
      title: mapped.title,
      ...(mapped.thumbnail ? { thumbnail: mapped.thumbnail } : {}),
      ...(mapped.duration ? { duration: mapped.duration } : {}),
      endless: false,
    },
    quality: options.quality,
    subtitleLanguage: options.subtitleLanguage,
    playbackId: options.playbackId,
    output: options.output,
    allowExternalSubtitlesOnMaster: false,
  });
}

export async function inspectStreamingCommunity(
  target: string,
  options: KitInspectOptions,
): Promise<WebMediaMetadata> {
  const origin = new URL(target).origin;
  const guarded = createGuardedFetch({
    maxRedirects: 0,
    allow: (url, method) =>
      method === "GET" && isCleanHttps(url) && !url.hash && url.origin === origin,
  });
  const read = StreamingCommunity.StreamingCommunity.use((site) =>
    site.get(target, { servers: [origin], trackers: [] }),
  ).pipe(Effect.timeout(INSPECT_TIMEOUT_MS), Effect.provideService(FetchHttpClient.Fetch, guarded));
  const item = await runtime
    .runPromise(read, { signal: options.signal })
    .catch(playbackFailure(options.signal));
  if (item.type === "collection") {
    throw new ExtractionError(
      "Paste a StreamingCommunity film or episode link. Browsing, series and season links are not supported.",
    );
  }
  const mapped = sourceItem("streamingcommunity", item);
  return sanitizeMetadata({
    title: mapped.title,
    thumbnail: mapped.thumbnail,
    duration: mapped.duration,
    endless: false,
  });
}
