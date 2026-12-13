import { parseRaiPlayUrl, RaiPlay, type RaiPlayRef } from "@avoid.quest/sources/raiplay";
import { Effect, Option } from "effect";
import { ExtractionError, UnavailableError } from "./media-errors";
import { buildKitWebMedia, mediaUrl, sanitizeMetadata } from "./kit-video-media";
import {
  createGuardedFetch,
  isCleanHttps,
  fetchHlsMaster,
  runKitEffect,
  INSPECT_TIMEOUT_MS,
  RESOLVE_TIMEOUT_MS,
  type KitVideoOptions,
  type KitInspectOptions,
} from "./kit-video-transport";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";

const RAI_HOST_RE = /^(?:[a-z\d-]+\.)*(?:raiplay\.it|rai\.it|rai\.tv)$/i;
// Rai directs live broadcasts to Akamai, and recordings and preview sheets to Akamai or NetRW.
const RAI_CDN_RE =
  /^(?:(?:rai[a-z\d-]*-live|[a-z\d-]+-rai-it|creativemedia)\.akamaized\.net|rai-vod\d+\.cdn\.netrw\.it)$/i;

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

export async function resolveRaiPlay(
  source: string,
  options: KitVideoOptions,
  request: typeof fetch,
): Promise<WebMediaSource> {
  const ref = parseRaiPlayTarget(source);
  const jsonPath =
    ref.kind === "channel" ? `/dirette/${ref.slug}.json` : ref.path.replace(/\.html$/i, ".json");
  let document: { url: string; response: Response } | undefined;
  let relinkerReached = false;
  const allowed = (url: URL) =>
    isCleanHttps(url) &&
    (RAI_HOST_RE.test(url.hostname) || (relinkerReached && RAI_CDN_RE.test(url.hostname)));
  const guarded = createGuardedFetch(request, {
    maxRedirects: 5,
    transformUrl: upgradeRaiHttp,
    // RaiPlay's mediapolis preview VTT endpoint answers 403 when User-Agent is omitted.
    defaultUserAgent: "Couch",
    allow: (url, method) => method === "GET" && allowed(url),
    sanitizeHeaders(url, headers) {
      if (!RAI_HOST_RE.test(url.hostname)) {
        for (const key of [...headers.keys()]) if (key !== "accept") headers.delete(key);
      }
    },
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
    if (!allowed(streamUrl)) throw new ExtractionError("The direct stream is unavailable.");

    const endless = ref.kind === "channel" || delivery.live === true;
    const manifest =
      primary.protocol === "hls"
        ? await fetchHlsMaster(streamUrl.href, {}, guarded, cancellation, endless)
        : undefined;
    // Keep the relinker master URL (never a child playlist carrying an Akamai session token).
    return buildKitWebMedia({
      extractor: "raiplay",
      url: streamUrl.href,
      delivery: {
        ...delivery,
        primary: { ...primary, url: streamUrl.href, requiredHeaders: undefined },
      },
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

export async function inspectRaiPlay(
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
