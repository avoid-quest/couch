import {
  isSourceError,
  SchemaDrift,
  SourceRequestConfig,
  type MediaDelivery,
} from "@avoid.quest/sources";
import { AnimeSaturn } from "@avoid.quest/sources/animesaturn";
import { AnimeUnity } from "@avoid.quest/sources/animeunity";
import { Movies123 } from "@avoid.quest/sources/movies123";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { ExtractionError } from "./media-errors";
import { dedupeSubtitleTitles } from "./kit-video-media";
import {
  captureBoundedManifest,
  MAX_HLS_MANIFEST_BYTES,
  PLAYLIST_TOO_LARGE,
  RESOLVE_TIMEOUT_MS,
} from "./kit-video-transport";
import { videoEffects, type VideoSite } from "./providers/video";
import { ProviderError } from "./providers/http";
import { catalogueFetch, animeTracker, sourceItem, withPageCache } from "./providers/source";
import { runtime } from "./runtime";
import { animeSaturnPageUrl } from "../shared/animesaturn";
import { animeUnityPageUrl, isAnimeUnityHost } from "../shared/animeunity";
import { movies123PageUrl, movies123SiteOrigin } from "../shared/movies123";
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
    // The title, embed and playlist share the original player deadline.
    const deadline = AbortSignal.timeout(RESOLVE_TIMEOUT_MS);
    const cancellation = signal ? AbortSignal.any([deadline, signal]) : deadline;
    let preview: PreviewInput | undefined;
    // Retain the already-fetched HLS master playlist so playback selection does not fetch it twice.
    let manifest: { url: string; text: string } | undefined;
    const isHlsManifestUrl = (parsed: URL) =>
      parsed.pathname.endsWith(".m3u8") ||
      (site === "animeunity" && /^\/playlist\/[1-9]\d*$/.test(parsed.pathname));
    const pageFetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        const method = (
          init?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase();
        const parsed = new URL(url);
        if (!allowed(parsed, "request"))
          throw new SchemaDrift({ source: site, message: "Unexpected video host." });
        // Defer optional thumbnail manifests to the first seek. A slow
        // preview must never consume the remaining player deadline.
        if (site === "animeunity" && method === "GET" && parsed.pathname.endsWith(".vtt")) {
          preview = vttPreview(url);
          return new Response(null, { status: 204 });
        }
        // Try the advertised alternate only after a missing direct server
        // or an unavailable playlist. Never follow malformed player data.
        const player = site === "movies123" && parsed.hostname === "ployan.me";
        const lookup = player && parsed.pathname.startsWith("/get/");
        if (lookup && !playerAvailable)
          throw new SchemaDrift({ source: site, message: "Invalid player response." });
        if (player && parsed.pathname.startsWith("/hls/")) playerAvailable = true;
        const response = await catalogueFetch(input, init);
        if (lookup) playerAvailable = response.status === 404 || response.status === 410;
        if (method === "GET" && response.ok && isHlsManifestUrl(parsed)) {
          const captured = await captureBoundedManifest(
            response,
            site,
            init?.signal ?? cancellation,
          );
          manifest = { url, text: captured.text };
          return captured.response;
        }
        return response;
      },
      { preconnect: () => {} },
    );
    const [valueItem, media] = await runtime
      .runPromise(
        videoEffects(site, page.href, subtitleLanguage).pipe(
          withPageCache,
          Effect.updateService(SourceRequestConfig, (config) => ({
            ...config,
            ...(site === "animeunity" ? { maxBytes: MAX_HLS_MANIFEST_BYTES } : {}),
            maxRedirects: 0,
          })),
          // Its own sessions (Kit README.md:135; Layer.fresh "will not be shared", Layer.d.ts:3434):
          // the page read serves get() and getMedia() and no other call, so every request passes the policy.
          Effect.provide(
            Layer.fresh(Layer.mergeAll(AnimeUnity.layer, AnimeSaturn.layer, Movies123.layer)),
          ),
          Effect.provideService(FetchHttpClient.Fetch, pageFetch),
        ),
        { signal: cancellation },
      )
      .catch((error: unknown) => {
        signal?.throwIfAborted();
        if (deadline.aborted)
          throw new ExtractionError("The website took too long to respond. Try again.");
        if (!isSourceError(error)) throw error;
        if (error._tag === "PlaybackUnavailable" && error.reason === "playlist-too-large")
          throw new ExtractionError(PLAYLIST_TOO_LARGE);
        if (error._tag === "NetworkError" || error._tag === "Upstream")
          throw new ExtractionError("The website did not respond. Try again shortly.");
        if (error._tag === "NotFound") throw new ProviderError("Title not found.", 404);
        // These sites list other sources for the same title.
        throw new ExtractionError(
          site === "animeunity"
            ? "AnimeUnity changed its player or the direct stream is unavailable."
            : "The direct stream is unavailable. Try another source.",
        );
      });
    const { title: name, thumbnail, duration } = sourceItem(site, valueItem);
    const stream = media.primary;
    if (!stream) throw new ExtractionError("No direct stream is available.");
    const allowedStream = (raw: string) => {
      try {
        return allowed(new URL(raw), "stream");
      } catch {
        return false;
      }
    };
    // A progressive stream is returned without a manifest request. Check
    // every stream candidate against the host allowlist, not just primary.
    if (!allowedStream(stream.url)) throw new ExtractionError("The direct stream is unavailable.");
    const safeDelivery: MediaDelivery = {
      ...media,
      ...(media.video ? { video: media.video.filter((f) => allowedStream(f.url)) } : {}),
      ...(media.audio ? { audio: media.audio.filter((f) => allowedStream(f.url)) } : {}),
    };
    const subtitles = dedupeSubtitleTitles(
      (media.subtitles ?? []).slice(0, 16).map((track) => ({
        source: track.url,
        title: track.label ?? track.language ?? "Subtitles",
        language: track.language,
      })),
    );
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
      delivery: safeDelivery,
      ...(stream.protocol === "hls" && manifest?.url === stream.url ? { manifest } : {}),
    };
  };
}

export const resolveMovies123Link = videoResolver("movies123");
export const resolveAnimeUnityLink = videoResolver("animeunity");
export const resolveAnimeSaturnLink = videoResolver("animesaturn");
