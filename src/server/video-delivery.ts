import {
  runSourceEffect,
  SchemaDrift,
  SourceRequestConfig,
  type MediaDelivery,
} from "@avoid.quest/sources";
import { Effect, Result } from "effect";
import { ExtractionError } from "./media-errors";
import { videoEffects, type VideoSite } from "./providers/video";
import { ProviderError } from "./providers/http";
import { catalogueFetch, animeTracker, sourceItem, sourceSession } from "./providers/source";
import { animeSaturnPageUrl } from "../shared/animesaturn";
import { animeUnityPageUrl, isAnimeUnityHost } from "../shared/animeunity";
import { movies123PageUrl, movies123SiteOrigin } from "../shared/movies123";
import { publicFetch } from "./public-network";
import type { ExternalSubtitle } from "../shared/protocol";
import type { WebMediaMetadata } from "./web-media";
import { previewFromStoryboard, vttPreview, type PreviewInput } from "./preview-manifest";

// Keep Couch's public player allowlists at the network boundary. A player
// response cannot grant a new host permission to receive its tokens.
function playerPolicy(site: VideoSite, page: URL) {
  let embed: URL | undefined;
  return (url: URL, use: "request" | "stream") => {
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash)
      return false;
    if (site === "movies123") {
      if (url.origin === movies123SiteOrigin || url.hostname === "new.vidnest.fun")
        return use === "request";
      if (url.hostname === "ployan.me") {
        if (!url.pathname.startsWith("/hls/")) return use === "request";
        return (
          !url.search &&
          /^\/hls\/[\da-f]{16}-[\da-f]{24}-(?:[\da-f]{2}){17,1024}\/master\.m3u8$/i.test(
            url.pathname,
          )
        );
      }
      return (
        url.hostname === "noisy-king-5904.streamed-7.workers.dev" &&
        !url.search &&
        /^\/hls\/[\w-]+\/master\.m3u8$/.test(url.pathname)
      );
    }
    if (site === "animesaturn") {
      if (url.origin === page.origin) return use === "request";
      if (
        /^cdn\d{1,3}\.megaplay\.su$/.test(url.hostname) &&
        /^\/e\/[a-f\d]{16,128}$/.test(url.pathname)
      )
        return use === "request" && (!url.search || url.search === "?autoplay=1");
      return (
        /^(?:cdn\d{1,3}\.megaplay\.su|srv\d{1,3}\.[a-z\d-]+\.streampeaker\.org)$/.test(
          url.hostname,
        ) && /\.(?:m3u8|mp4)$/.test(url.pathname)
      );
    }
    if (use === "stream" && /^(?:[a-z\d-]+\.)*sweetpixel\.org$/i.test(url.hostname))
      return /\.mp4$/i.test(url.pathname);
    if (isAnimeUnityHost(url.hostname) || url.href === animeTracker) return use === "request";
    if (!/^vixcloud\.[a-z]{2,63}$/.test(url.hostname)) return false;
    if (/^\/embed\/[1-9]\d*$/.test(url.pathname)) {
      if (use !== "request") return false;
      embed = url;
      return true;
    }
    if (!embed || url.origin !== embed.origin) return false;
    if (url.pathname.endsWith(".vtt")) return use === "request";
    return (
      url.pathname === embed.pathname.replace("/embed/", "/playlist/") &&
      [...url.searchParams.keys()].every((key) =>
        ["b", "h", "token", "expires", "asn"].includes(key),
      ) &&
      /^[a-f\d]{32}$/i.test(url.searchParams.get("token") ?? "") &&
      /^[1-9]\d{8,12}$/.test(url.searchParams.get("expires") ?? "")
    );
  };
}

export type VideoDeliveryResult = {
  url: string;
  headers: Record<string, string>;
  metadata: WebMediaMetadata;
  subtitles: ExternalSubtitle[];
  preview?: PreviewInput;
  delivery?: MediaDelivery;
  manifest?: { url: string; text: string };
};

export function videoResolver(site: VideoSite) {
  return async function resolve(
    value: string,
    signal?: AbortSignal,
    request: typeof fetch = publicFetch,
    subtitleLanguage = "",
  ): Promise<VideoDeliveryResult> {
    signal?.throwIfAborted();
    const page =
      site === "animesaturn"
        ? animeSaturnPageUrl(value)
        : site === "animeunity"
          ? animeUnityPageUrl(value)
          : movies123PageUrl(value);
    if (
      !page ||
      (site === "animeunity" && page.pathname.split("/").length !== 4) ||
      (page.pathname.startsWith("/anime/") && site === "animesaturn") ||
      (page.pathname.startsWith("/season/") && !page.search)
    )
      throw new ProviderError(
        site === "animesaturn"
          ? "Choose an AnimeSaturn episode to play."
          : "Choose an episode or film to play.",
        400,
      );
    const allowed = playerPolicy(site, page);
    let playerAvailable = true;
    const { title, delivery } = videoEffects(site, page.href, subtitleLanguage);
    // The title, embed and playlist share the original player deadline.
    const deadline = AbortSignal.timeout(25_000);
    const cancellation = signal ? AbortSignal.any([deadline, signal]) : deadline;
    let preview: PreviewInput | undefined;
    // Both operations read the same title. Reuse that one bounded document
    // inside this resolution only, never signed URLs or player responses.
    let document: { url: string; response: Response } | undefined;
    // Retain the already-fetched HLS master playlist so playback selection does not fetch it twice.
    let manifest: { url: string; response: Response } | undefined;
    const isHlsManifestUrl = (parsed: URL) =>
      parsed.pathname.endsWith(".m3u8") ||
      (site === "animeunity" && /^\/playlist\/[1-9]\d*$/.test(parsed.pathname));
    try {
      const result = await runSourceEffect(
        Effect.all([title, delivery]).pipe(
          Effect.provideService(SourceRequestConfig, {
            ...(site === "animeunity" ? { maxBytes: 512 * 1024 } : {}),
            cacheTtlMs: 0,
            maxRedirects: 0,
            timeoutMs: 12_000,
          }),
          Effect.result,
        ),
        {
          signal: cancellation,
          cache: sourceSession(request).cache,
          fetch: async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            const method = init?.method ?? (input instanceof Request ? input.method : "GET");
            const parsed = new URL(url);
            if (!allowed(parsed, "request"))
              throw new SchemaDrift({ source: site, message: "Unexpected video host." });
            // Defer optional thumbnail manifests to the first seek. A slow
            // preview must never consume the remaining player deadline.
            if (site === "animeunity" && method === "GET" && parsed.pathname.endsWith(".vtt")) {
              preview = vttPreview(url);
              return new Response(null, { status: 204 });
            }
            if (document?.url === url && method === "GET") {
              const response = document.response;
              document = undefined;
              return response;
            }
            // Try the advertised alternate only after a missing direct server
            // or an unavailable playlist. Never follow malformed player data.
            const player = site === "movies123" && parsed.hostname === "ployan.me";
            const lookup = player && parsed.pathname.startsWith("/get/");
            if (lookup && !playerAvailable)
              throw new SchemaDrift({ source: site, message: "Invalid player response." });
            if (player && parsed.pathname.startsWith("/hls/")) playerAvailable = true;
            const response = await catalogueFetch(request, input, init);
            if (lookup) playerAvailable = response.status === 404 || response.status === 410;
            if (!document && method === "GET" && parsed.pathname === page.pathname && response.ok)
              document = { url, response: response.clone() };
            if (
              method === "GET" &&
              response.ok &&
              isHlsManifestUrl(parsed) &&
              !(Number(response.headers.get("content-length")) > 512 * 1024)
            ) {
              void manifest?.response.body?.cancel().catch(() => {});
              manifest = { url, response: response.clone() };
            }
            return response;
          },
        },
      );
      signal?.throwIfAborted();
      if (deadline.aborted)
        throw new ExtractionError("The website took too long to respond. Try again.");
      if (Result.isFailure(result)) {
        if (result.failure._tag === "NetworkError" || result.failure._tag === "Upstream")
          throw new ExtractionError("The website did not respond. Try again shortly.");
        if (result.failure._tag === "NotFound") throw new ProviderError("Title not found.", 404);
        throw new ExtractionError(
          site === "animeunity"
            ? "AnimeUnity changed its player or the direct stream is unavailable."
            : "The direct stream is unavailable. Try another source.",
        );
      }
      const [valueItem, media] = result.success;
      const { title: name, thumbnail, duration } = sourceItem(site, valueItem);
      const stream = media.primary;
      if (!stream) throw new ExtractionError("No direct stream is available.");
      // A progressive stream is returned without a manifest request. Check
      // its destination here as well as checking player requests above.
      if (!allowed(new URL(stream.url), "stream"))
        throw new ExtractionError("The direct stream is unavailable.");
      let manifestText: string | undefined;
      if (stream.protocol === "hls" && manifest?.url === stream.url) {
        const saved = manifest;
        manifest = undefined;
        const text = await saved.response.text().catch(() => undefined);
        if (text !== undefined && Buffer.byteLength(text) <= 512 * 1024) manifestText = text;
      }
      const subtitles = (media.subtitles ?? []).slice(0, 16).map((track) => ({
        source: track.url,
        title: track.label ?? track.language ?? "Subtitles",
        language: track.language,
      }));
      const labels = new Set<string>();
      for (const track of subtitles) {
        const label = track.title;
        let suffix = 1;
        while (labels.has(track.title)) track.title = `${label} ${++suffix}`;
        labels.add(track.title);
      }
      return {
        url: stream.url,
        headers: { ...stream.requiredHeaders },
        metadata: {
          title: name,
          ...(thumbnail ? { thumbnail } : {}),
          ...(duration ? { duration } : {}),
        },
        subtitles,
        preview: preview ?? previewFromStoryboard(media.previews, duration),
        delivery: media,
        ...(manifestText !== undefined
          ? { manifest: { url: stream.url, text: manifestText } }
          : {}),
      };
    } catch (error) {
      signal?.throwIfAborted();
      if (deadline.aborted)
        throw new ExtractionError("The website took too long to respond. Try again.");
      throw error;
    } finally {
      void document?.response.body?.cancel().catch(() => {});
      void manifest?.response.body?.cancel().catch(() => {});
    }
  };
}
