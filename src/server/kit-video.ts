import { InvalidInput, type SourceItem } from "@avoid.quest/sources";
import { parseRaiPlayUrl, RaiPlay, type RaiPlayRef } from "@avoid.quest/sources/raiplay";
import { StreamingCommunity } from "@avoid.quest/sources/streamingcommunity";
import { Twitch } from "@avoid.quest/sources/twitch";
import { Effect, Option } from "effect";
import { isAnimeSaturnHost } from "../shared/animesaturn";
import { isAnimeUnityHost } from "../shared/animeunity";
import { isMovies123Host } from "../shared/movies123";
import { providerForUrl } from "../shared/providers";
import { resolveAnimeSaturnLink } from "./animesaturn";
import { resolveAnimeUnityLink } from "./animeunity";
import {
  buildKitWebMedia,
  mediaUrl,
  normalizeQuality,
  resolveVideoDelivery,
  sanitizeMetadata,
  type VideoDeliveryOptions,
} from "./kit-video-media";
import {
  createGuardedFetch,
  fetchHlsMaster,
  MAX_HLS_MANIFEST_BYTES,
  runKitEffect,
} from "./kit-video-transport";
import { resolveMovies123Link } from "./movies123";
import { sourceItem } from "./providers/source";
import { publicFetch, stripCrossOriginHeaders } from "./public-network";
import { streamingCommunityLink } from "./streamingcommunity";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";
import { ExtractionError, UnavailableError } from "./media-errors";

type KitVideoOptions = KitInspectOptions & VideoDeliveryOptions;

type KitInspectOptions = {
  signal?: AbortSignal;
  streamingCommunityOrigin?: string;
  fetch?: typeof fetch;
};

const RESOLVE_TIMEOUT_MS = 25_000;
const INSPECT_TIMEOUT_MS = 15_000;
const TWITCH_MEDIA_HOST_RE =
  /^(?:[a-z\d-]+\.)*(?:twitch\.tv|ttvnw\.net|jtvnw\.net|twitchcdn\.net|cloudfront\.net)$/i;
const RAI_HOST_RE = /^(?:[a-z\d-]+\.)*(?:raiplay\.it|rai\.it|rai\.tv)$/i;
const VIX_EMBED_HOST_RE = /^vix(?:cloud|src)\.[a-z]{2,63}$/i;
const VIX_CONTENT_HOST_RE = /^[a-z\d-]+\.vix-content\.net$/i;

const isCleanHttps = (url: URL) =>
  url.protocol === "https:" && !url.port && !url.username && !url.password;

type TwitchTarget =
  | { kind: "channel"; login: string; canonicalUrl: string }
  | { kind: "video" | "clip"; canonicalUrl: string };

function parseTwitchTarget(source: string): TwitchTarget {
  const parsed = new URL(source);
  if (parsed.port) throw new ExtractionError("Open a specific Twitch channel, video or clip.");
  const ref = Twitch.parseUrl(source);
  if (ref?.kind === "video" || ref?.kind === "clip")
    return { kind: ref.kind, canonicalUrl: ref.canonicalUrl };
  if (ref?.kind === "channel" && ref.id && parsed.pathname.split("/").filter(Boolean).length === 1)
    return { kind: "channel", login: ref.id, canonicalUrl: ref.canonicalUrl };
  throw new ExtractionError("Open a specific Twitch channel, video or clip.");
}

const isTwitchStreamUrl = (url: URL) =>
  isCleanHttps(url) && TWITCH_MEDIA_HOST_RE.test(url.hostname);

function createTwitchFetch(request: typeof fetch): typeof fetch {
  return createGuardedFetch(request, {
    maxRedirects: 3,
    allow: (url, method, hop) => {
      if (!isCleanHttps(url)) return false;
      if (url.origin === "https://gql.twitch.tv")
        return (
          hop === 0 && method === "POST" && url.pathname === "/gql" && !url.search && !url.hash
        );
      if (method !== "GET") return false;
      if (url.origin === "https://usher.ttvnw.net")
        return /^\/(?:api\/channel\/hls\/|vod\/)/.test(url.pathname);
      return TWITCH_MEDIA_HOST_RE.test(url.hostname);
    },
    sanitizeHeaders: (url, headers) => {
      if (url.origin !== "https://gql.twitch.tv") headers.delete("client-id");
    },
  });
}

const twitchItemMetadata = (item: SourceItem | undefined, fallbackTitle?: string) =>
  sanitizeMetadata({
    title: item?.title ?? fallbackTitle,
    thumbnail: item?.images?.[0]?.url,
    duration: item?.durationSec,
    creator: item?.creator?.url ? { title: item.creator.name, url: item.creator.url } : undefined,
    endless: false,
  });

async function resolveTwitch(
  source: string,
  options: KitVideoOptions,
  request: typeof fetch,
): Promise<WebMediaSource> {
  const target = parseTwitchTarget(source);
  const guarded = createTwitchFetch(request);
  const effect = Effect.gen(function* () {
    if (target.kind === "channel") {
      const [status, delivery] = yield* Effect.all(
        [
          Twitch.getLiveStatus(target.login).pipe(Effect.option),
          Twitch.getMedia(target.canonicalUrl),
        ],
        { concurrency: 2 },
      );
      const liveStatus = Option.getOrUndefined(status) ?? undefined;
      return {
        delivery,
        metadata: sanitizeMetadata({
          title: liveStatus?.title || delivery.title || liveStatus?.channelName,
          thumbnail: liveStatus?.images?.[0]?.url,
          creator: liveStatus?.channelUrl
            ? { title: liveStatus.channelName ?? target.login, url: liveStatus.channelUrl }
            : undefined,
          endless: true,
        }),
      };
    }
    const [item, delivery] = yield* Effect.all(
      [Twitch.get(target.canonicalUrl).pipe(Effect.option), Twitch.getMedia(target.canonicalUrl)],
      { concurrency: 2 },
    );
    return { delivery, metadata: twitchItemMetadata(Option.getOrUndefined(item), delivery.title) };
  });
  const { value, cancellation } = await runKitEffect(
    effect,
    options.signal,
    RESOLVE_TIMEOUT_MS,
    request,
    guarded,
  );
  const { delivery, metadata } = value;
  const primary = delivery.primary;
  if (!primary) throw new UnavailableError("This video is unavailable or was removed.");
  let primaryUrl: URL;
  try {
    primaryUrl = new URL(mediaUrl(primary.url));
  } catch {
    throw new ExtractionError("The direct stream is unavailable.");
  }
  if (!isTwitchStreamUrl(primaryUrl))
    throw new ExtractionError("The direct stream is unavailable.");

  const live = target.kind === "channel" || delivery.live === true;
  let manifest: { url: string; text: string } | undefined;
  let filtered = delivery;
  if (primary.protocol === "hls") {
    manifest = await fetchHlsMaster(
      primaryUrl.href,
      primary.requiredHeaders ?? {},
      guarded,
      cancellation,
      live,
    );
  } else {
    const safeVideos = (delivery.video ?? []).filter((format) => {
      try {
        return isTwitchStreamUrl(new URL(mediaUrl(format.url)));
      } catch {
        return false;
      }
    });
    if (!safeVideos.length) throw new ExtractionError("The direct stream is unavailable.");
    filtered = { ...delivery, primary: safeVideos[0], video: safeVideos };
  }
  return buildKitWebMedia({
    extractor: "twitch",
    url: primaryUrl.href,
    delivery: filtered,
    manifest,
    metadata,
    quality: options.quality,
    subtitleLanguage: options.subtitleLanguage,
    playbackId: options.playbackId,
    output: options.output,
  });
}

async function inspectTwitch(
  source: string,
  options: KitInspectOptions,
  request: typeof fetch,
): Promise<WebMediaMetadata> {
  const target = parseTwitchTarget(source);
  const guarded = createTwitchFetch(request);
  if (target.kind === "channel") {
    const { value: status } = await runKitEffect(
      Twitch.getLiveStatus(target.login),
      options.signal,
      INSPECT_TIMEOUT_MS,
      request,
      guarded,
    );
    if (!status) throw new UnavailableError("This video is unavailable or was removed.");
    return sanitizeMetadata({
      title: status.title || status.channelName,
      thumbnail: status.images?.[0]?.url,
      creator: status.channelUrl
        ? { title: status.channelName ?? target.login, url: status.channelUrl }
        : undefined,
      endless: status.isLive,
    });
  }
  const { value } = await runKitEffect(
    Twitch.get(target.canonicalUrl),
    options.signal,
    INSPECT_TIMEOUT_MS,
    request,
    guarded,
  );
  return twitchItemMetadata(value);
}

function parseRaiPlayTarget(source: string): Extract<RaiPlayRef, { kind: "video" | "channel" }> {
  const parsed = new URL(source);
  if (parsed.port) throw new ExtractionError("Open a specific RaiPlay video or live channel.");
  // Strip harmless share tracking (?wt_mc=...) on playable RaiPlay pages before Kit parses them.
  if (
    ["raiplay.it", "www.raiplay.it"].includes(parsed.hostname.toLowerCase()) &&
    (/^\/video\/\d{4}\/\d{2}\/[a-z0-9_%.-]+\.(?:html|json)$/i.test(parsed.pathname) ||
      /^\/dirette\/[a-z0-9]+(?:\.json)?\/?$/i.test(parsed.pathname))
  ) {
    if (parsed.search !== "?json") parsed.search = "";
    parsed.hash = "";
  }
  const ref = parseRaiPlayUrl(parsed.href);
  if (!ref || (ref.kind !== "video" && ref.kind !== "channel"))
    throw new ExtractionError("Open a specific RaiPlay video or live channel.");
  return ref;
}

function upgradeRaiHttp(url: URL): URL {
  if (
    url.protocol === "http:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    RAI_HOST_RE.test(url.hostname)
  ) {
    const upgraded = new URL(url.href);
    upgraded.protocol = "https:";
    return upgraded;
  }
  return url;
}

async function resolveRaiPlay(
  source: string,
  options: KitVideoOptions,
  request: typeof fetch,
): Promise<WebMediaSource> {
  const ref = parseRaiPlayTarget(source);
  const jsonPath =
    ref.kind === "channel" ? `/dirette/${ref.slug}.json` : ref.path.replace(/\.html$/i, ".json");
  let document: { url: string; response: Response } | undefined;
  let relinkerReached = false;
  const guarded = createGuardedFetch(request, {
    maxRedirects: 5,
    transformUrl: upgradeRaiHttp,
    // RaiPlay's mediapolis preview VTT endpoint answers 403 when User-Agent is omitted.
    defaultUserAgent: "Couch",
    allow: (url, method) =>
      method === "GET" && isCleanHttps(url) && (RAI_HOST_RE.test(url.hostname) || relinkerReached),
  });
  const fetchWithReuse = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const parsed = upgradeRaiHttp(new URL(input instanceof Request ? input.url : String(input)));
    if (document?.url === parsed.href && method === "GET") {
      const saved = document.response;
      document = undefined;
      return saved;
    }
    const response = await guarded(input, init);
    if (
      !document &&
      method === "GET" &&
      parsed.pathname === jsonPath &&
      RAI_HOST_RE.test(parsed.hostname) &&
      response.ok
    )
      document = { url: parsed.href, response: response.clone() };
    if (
      method === "GET" &&
      response.ok &&
      RAI_HOST_RE.test(parsed.hostname) &&
      parsed.pathname.includes("/relinker/")
    )
      relinkerReached = true;
    return response;
  }) as typeof fetch;

  try {
    // Sequential execution lets getMedia reuse the single item JSON GET fetched by get().
    const { value, cancellation } = await runKitEffect(
      Effect.all([RaiPlay.get(ref.url).pipe(Effect.option), RaiPlay.getMedia(ref.url)]),
      options.signal,
      RESOLVE_TIMEOUT_MS,
      request,
      fetchWithReuse,
    );
    const [maybeItem, delivery] = value;
    const item = Option.getOrUndefined(maybeItem);
    const primary = delivery.primary;
    if (!primary) throw new UnavailableError("This video is unavailable or was removed.");
    const streamUrl = upgradeRaiHttp(new URL(mediaUrl(primary.url)));
    if (!isCleanHttps(streamUrl)) throw new ExtractionError("The direct stream is unavailable.");

    const endless = ref.kind === "channel" || delivery.live === true;
    relinkerReached = true;
    const manifest =
      primary.protocol === "hls"
        ? await fetchHlsMaster(
            streamUrl.href,
            primary.requiredHeaders ?? {},
            guarded,
            cancellation,
            endless,
          )
        : undefined;
    // Keep the relinker master URL (never a child playlist carrying an Akamai session token).
    return buildKitWebMedia({
      extractor: "raiplay",
      url: streamUrl.href,
      delivery: { ...delivery, primary: { ...primary, url: streamUrl.href } },
      manifest,
      metadata: {
        title: item?.title || delivery.title,
        thumbnail: item?.images?.[0]?.url,
        duration: endless ? undefined : item?.durationSec,
        endless,
      },
      quality: options.quality,
      subtitleLanguage: options.subtitleLanguage,
      playbackId: options.playbackId,
      output: options.output,
      allowExternalSubtitlesOnMaster: true,
    });
  } finally {
    void document?.response.body?.cancel().catch(() => {});
  }
}

async function inspectRaiPlay(
  source: string,
  options: KitInspectOptions,
  request: typeof fetch,
): Promise<WebMediaMetadata> {
  const ref = parseRaiPlayTarget(source);
  const guarded = createGuardedFetch(request, {
    maxRedirects: 0,
    defaultUserAgent: "Couch",
    allow: (url, method) =>
      method === "GET" &&
      isCleanHttps(url) &&
      ["raiplay.it", "www.raiplay.it"].includes(url.hostname.toLowerCase()),
  });
  const { value: item } = await runKitEffect(
    RaiPlay.get(ref.url),
    options.signal,
    INSPECT_TIMEOUT_MS,
    request,
    guarded,
  );
  const endless = ref.kind === "channel" || item.live === true;
  return sanitizeMetadata({
    title: item.title,
    thumbnail: item.images?.[0]?.url,
    duration: endless ? undefined : item.durationSec,
    endless,
  });
}

const isVixCloudMasterPlaylist = (url: URL, embed: URL) =>
  url.origin === embed.origin &&
  url.pathname === embed.pathname.replace("/embed/", "/playlist/") &&
  [...url.searchParams.keys()].every((key) =>
    ["b", "h", "token", "expires", "asn"].includes(key),
  ) &&
  /^[a-z\d_-]{16,128}$/i.test(url.searchParams.get("token") ?? "") &&
  /^[1-9]\d{8,12}$/.test(url.searchParams.get("expires") ?? "");

async function resolveStreamingCommunity(
  target: string,
  options: KitVideoOptions,
  request: typeof fetch,
): Promise<WebMediaSource> {
  const origin = new URL(target).origin;
  const scOptions = { servers: [origin], trackers: [] as const };
  let embed: URL | undefined;
  let document: { url: string; response: Response } | undefined;
  let manifest: { url: string; response: Response } | undefined;

  const guarded = createGuardedFetch(request, {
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

  const fetchWithReuse = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const parsed = new URL(input instanceof Request ? input.url : String(input));
    if (document?.url === parsed.href && method === "GET") {
      const saved = document.response;
      document = undefined;
      return saved;
    }
    const response = await guarded(input, init);
    if (
      !document &&
      method === "GET" &&
      parsed.origin === origin &&
      /\/(?:titles|watch)\//.test(parsed.pathname) &&
      response.ok
    )
      document = { url: parsed.href, response: response.clone() };
    if (
      method === "GET" &&
      response.ok &&
      embed &&
      isVixCloudMasterPlaylist(parsed, embed) &&
      !(Number(response.headers.get("content-length")) > MAX_HLS_MANIFEST_BYTES)
    ) {
      void manifest?.response.body?.cancel().catch(() => {});
      manifest = { url: parsed.href, response: response.clone() };
    }
    return response;
  }) as typeof fetch;

  try {
    const { value } = await runKitEffect(
      Effect.gen(function* () {
        const item = yield* StreamingCommunity.get(target, scOptions);
        if (item.type === "collection") {
          return yield* new InvalidInput({
            input: target,
            message: "Series links are not playable without an episode.",
            source: "streamingcommunity",
          });
        }
        return [item, yield* StreamingCommunity.getMedia(target, scOptions)] as const;
      }),
      options.signal,
      RESOLVE_TIMEOUT_MS,
      request,
      fetchWithReuse,
    );
    const [item, delivery] = value;
    const primary = delivery.primary;
    if (!primary || !embed) throw new ExtractionError("The direct stream is unavailable.");
    const streamUrl = new URL(mediaUrl(primary.url));
    if (!isVixCloudMasterPlaylist(streamUrl, embed))
      throw new ExtractionError("The direct stream is unavailable.");

    let manifestText: string | undefined;
    if (manifest?.url === streamUrl.href) {
      const saved = manifest;
      manifest = undefined;
      const text = await saved.response.text().catch(() => undefined);
      if (text !== undefined && Buffer.byteLength(text) <= MAX_HLS_MANIFEST_BYTES)
        manifestText = text;
    }
    const mapped = sourceItem("streamingcommunity", item);
    return buildKitWebMedia({
      extractor: "streamingcommunity",
      url: streamUrl.href,
      delivery,
      ...(manifestText !== undefined
        ? { manifest: { url: streamUrl.href, text: manifestText } }
        : {}),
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
  } finally {
    void document?.response.body?.cancel().catch(() => {});
    void manifest?.response.body?.cancel().catch(() => {});
  }
}

async function inspectStreamingCommunity(
  target: string,
  options: KitInspectOptions,
  request: typeof fetch,
): Promise<WebMediaMetadata> {
  const origin = new URL(target).origin;
  const guarded = createGuardedFetch(request, {
    maxRedirects: 0,
    allow: (url, method) =>
      method === "GET" && isCleanHttps(url) && !url.hash && url.origin === origin,
  });
  const { value: item } = await runKitEffect(
    StreamingCommunity.get(target, { servers: [origin], trackers: [] }),
    options.signal,
    INSPECT_TIMEOUT_MS,
    request,
    guarded,
  );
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

export async function resolveKitVideo(
  url: string,
  options: KitVideoOptions = {},
): Promise<WebMediaSource | undefined> {
  options.signal?.throwIfAborted();
  const source = mediaUrl(url);
  normalizeQuality(options.quality);
  const request = options.fetch ?? publicFetch;
  const host = new URL(source).hostname;

  const resolve = isMovies123Host(host)
    ? resolveMovies123Link
    : isAnimeSaturnHost(host)
      ? resolveAnimeSaturnLink
      : isAnimeUnityHost(host)
        ? resolveAnimeUnityLink
        : undefined;
  if (resolve) {
    const direct = await resolve(source, options.signal, request, options.subtitleLanguage);
    return resolveVideoDelivery(direct, options);
  }

  const scTarget = streamingCommunityLink(source, options.streamingCommunityOrigin);
  if (scTarget) return resolveStreamingCommunity(scTarget, options, request);

  const provider = providerForUrl(source);
  if (provider === "twitch") return resolveTwitch(source, options, request);
  if (provider === "raiplay") return resolveRaiPlay(source, options, request);
  return undefined;
}

export async function inspectKitVideo(
  url: string,
  options: KitInspectOptions = {},
): Promise<WebMediaMetadata | undefined> {
  options.signal?.throwIfAborted();
  const source = mediaUrl(url);
  const request = options.fetch ?? publicFetch;

  const scTarget = streamingCommunityLink(source, options.streamingCommunityOrigin);
  if (scTarget) return inspectStreamingCommunity(scTarget, options, request);

  const provider = providerForUrl(source);
  if (provider === "twitch") return inspectTwitch(source, options, request);
  if (provider === "raiplay") return inspectRaiPlay(source, options, request);
  return undefined;
}
