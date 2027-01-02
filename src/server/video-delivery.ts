import { dedupeSubtitleTitles } from "@avoid.quest/media/hls";
import {
  isSourceError,
  SchemaDrift,
  Session,
  SourceRequestConfig,
  type MediaDelivery,
} from "@avoid.quest/sources";
import { Effect } from "effect";
import { constVoid } from "effect/Function";
import { FetchHttpClient } from "effect/http";

import { animeSaturnPageUrl } from "../shared/animesaturn";
import { animeUnityPageUrl, isAnimeUnityHost } from "../shared/animeunity";
import { movies123PageUrl, movies123SiteOrigin } from "../shared/movies123";
import type { ExternalSubtitle } from "../shared/protocol";
import {
  isCleanHttps,
  MAX_HLS_MANIFEST_BYTES,
  PLAYLIST_TOO_LARGE,
  RESOLVE_TIMEOUT_MS,
} from "./kit-video-transport";
import { ExtractionError } from "./media-errors";
import {
  previewFromStoryboard,
  vttPreview,
  type PreviewInput,
} from "./preview-manifest";
import { catalogueFetch, ProviderError } from "./providers/http";
import { sourceItem, withPageCache } from "./providers/source";
import { videoEffects, type VideoSite } from "./providers/video";
import { runtime } from "./runtime";
import type { WebMediaMetadata } from "./web-media";

type Policy = (url: URL, use: "request" | "stream") => boolean;

const movies123Policy: Policy = (url, use) => {
  if (url.origin === movies123SiteOrigin || url.hostname === "new.vidnest.fun")
    return use === "request";
  if (url.hostname === "ployan.me") {
    if (!url.pathname.startsWith("/hls/")) return use === "request";
    return (
      !url.search &&
      /^\/hls\/[\da-f]{16}-[\da-f]{24}-(?:[\da-f]{2}){17,1024}\/master\.m3u8$/iu.test(
        url.pathname
      )
    );
  }
  return (
    url.hostname === "noisy-king-5904.streamed-7.workers.dev" &&
    !url.search &&
    /^\/hls\/[\w-]+\/master\.m3u8$/u.test(url.pathname)
  );
};

const animeSaturnPolicy =
  (page: URL): Policy =>
  (url, use) => {
    if (url.origin === page.origin) return use === "request";
    if (
      /^cdn\d{1,3}\.megaplay\.su$/u.test(url.hostname) &&
      /^\/e\/[a-f\d]{16,128}$/u.test(url.pathname)
    )
      return use === "request" && (!url.search || url.search === "?autoplay=1");
    return (
      /^(?:cdn\d{1,3}\.megaplay\.su|srv\d{1,3}\.[a-z\d-]+\.streampeaker\.org)$/u.test(
        url.hostname
      ) && /\.(?:m3u8|mp4)$/u.test(url.pathname)
    );
  };

const isVixPlaylist = (url: URL, embed: URL) =>
  url.pathname === embed.pathname.replace("/embed/", "/playlist/") &&
  [...url.searchParams.keys()].every((key) =>
    ["b", "h", "token", "expires", "asn"].includes(key)
  ) &&
  /^[a-f\d]{32}$/iu.test(url.searchParams.get("token") ?? "") &&
  /^[1-9]\d{8,12}$/u.test(url.searchParams.get("expires") ?? "");

function animeUnityPolicy(): Policy {
  let embed: URL | undefined;
  return (url, use) => {
    if (
      use === "stream" &&
      /^(?:[a-z\d-]+\.)*sweetpixel\.org$/iu.test(url.hostname)
    )
      return /\.mp4$/iu.test(url.pathname);
    if (isAnimeUnityHost(url.hostname)) return use === "request";
    if (!/^vixcloud\.[a-z]{2,63}$/u.test(url.hostname)) return false;
    if (/^\/embed\/[1-9]\d*$/u.test(url.pathname)) {
      if (use !== "request") return false;
      embed = url;
      return true;
    }
    if (!embed || url.origin !== embed.origin) return false;
    return url.pathname.endsWith(".vtt")
      ? use === "request"
      : isVixPlaylist(url, embed);
  };
}

function playerPolicy(site: VideoSite, page: URL): Policy {
  const allows = {
    movies123: () => movies123Policy,
    animesaturn: () => animeSaturnPolicy(page),
    animeunity: animeUnityPolicy,
  }[site]();
  return (url, use) => isCleanHttps(url) && !url.hash && allows(url, use);
}

function episodePage(site: VideoSite, value: string): URL {
  const page = {
    animesaturn: animeSaturnPageUrl,
    animeunity: animeUnityPageUrl,
    movies123: movies123PageUrl,
  }[site](value);
  const isWhole =
    site === "animeunity"
      ? page?.pathname.split("/").length !== 4
      : site === "animesaturn"
        ? page?.pathname.startsWith("/anime/")
        : page?.pathname.startsWith("/season/") && !page.search;
  if (page && !isWhole) return page;
  throw new ProviderError(
    site === "animesaturn"
      ? "Choose an AnimeSaturn episode to play."
      : "Choose an episode or film to play.",
    400
  );
}

function playerFetch(
  site: VideoSite,
  allowed: Policy,
  onPreview: (preview: PreviewInput | undefined) => void
) {
  const unplayable = () =>
    new SchemaDrift({
      source: site,
      message: "The website sent something Couch can't play.",
    });
  let playerAvailable = true;
  return Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const { url, method } =
        input instanceof Request
          ? input
          : { url: String(input), method: "GET" };
      const parsed = new URL(url);
      if (!allowed(parsed, "request")) throw unplayable();
      if (
        site === "animeunity" &&
        (init?.method ?? method).toUpperCase() === "GET" &&
        parsed.pathname.endsWith(".vtt")
      ) {
        onPreview(vttPreview(url));
        return new Response(null, { status: 204 });
      }
      const player = site === "movies123" && parsed.hostname === "ployan.me";
      const lookup = player && parsed.pathname.startsWith("/get/");
      if (lookup && !playerAvailable) throw unplayable();
      if (player && parsed.pathname.startsWith("/hls/")) playerAvailable = true;
      const response = await catalogueFetch(input, init);
      if (lookup) playerAvailable = [404, 410].includes(response.status);
      return response;
    },
    { preconnect: constVoid }
  );
}

const deliveryFailure =
  (site: VideoSite, deadline: AbortSignal, signal?: AbortSignal) =>
  (error: unknown): never => {
    signal?.throwIfAborted();
    if (deadline.aborted)
      throw new ExtractionError(
        "The website took too long to respond. Try again."
      );
    if (!isSourceError(error)) throw error;
    if (error._tag === "Upstream" && error.maxBytes !== undefined)
      throw new ExtractionError(PLAYLIST_TOO_LARGE);
    if (error._tag === "NetworkError" || error._tag === "Upstream")
      throw new ExtractionError(
        "The website did not respond. Try again shortly."
      );
    if (error._tag === "NotFound")
      throw new ProviderError("Title not found.", 404);
    throw new ExtractionError(
      site === "animeunity"
        ? "AnimeUnity changed, or this was removed."
        : "The website doesn't offer this to play. Look for it elsewhere in Search."
    );
  };

function safeDelivery(media: MediaDelivery, allowed: Policy) {
  const { primary, video, audio } = media;
  const isSafe = ({ url }: { url: string }) => {
    const parsed = URL.parse(url);
    return !!parsed && allowed(parsed, "stream");
  };
  if (!primary || !isSafe(primary))
    throw new ExtractionError("The website doesn't offer this to play.");
  return {
    ...media,
    primary,
    ...(video ? { video: video.filter(isSafe) } : {}),
    ...(audio ? { audio: audio.filter(isSafe) } : {}),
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
    subtitleLanguage = ""
  ): Promise<VideoDeliveryResult> {
    signal?.throwIfAborted();
    const page = episodePage(site, value);
    const allowed = playerPolicy(site, page);
    const deadline = AbortSignal.timeout(RESOLVE_TIMEOUT_MS);
    const cancellation = signal
      ? AbortSignal.any([deadline, signal])
      : deadline;
    let preview: PreviewInput | undefined;
    const read = videoEffects(site, page.href, subtitleLanguage).pipe(
      withPageCache,
      Effect.updateService(SourceRequestConfig, (config) => ({
        ...config,
        ...(site === "animeunity" ? { maxBytes: MAX_HLS_MANIFEST_BYTES } : {}),
        maxRedirects: 0,
      })),
      Effect.provide(Session.layer),
      Effect.provideService(
        FetchHttpClient.Fetch,
        playerFetch(site, allowed, (found) => (preview = found))
      )
    );
    const [item, media] = await runtime
      .runPromise(read, { signal: cancellation })
      .catch(deliveryFailure(site, deadline, signal));
    const delivery = safeDelivery(media, allowed);
    const { title, thumbnail, duration } = sourceItem(site, item);
    const subtitles = dedupeSubtitleTitles(
      (media.subtitles ?? []).slice(0, 16).map((track) => ({
        source: track.url,
        title: track.label ?? track.language ?? "Subtitles",
        language: track.language,
      }))
    );
    return {
      url: delivery.primary.url,
      headers: { ...delivery.primary.requiredHeaders },
      metadata: {
        title,
        ...(thumbnail ? { thumbnail } : {}),
        ...(duration ? { duration } : {}),
      },
      subtitles,
      preview: preview ?? previewFromStoryboard(media.previews),
      delivery,
      manifest: media.manifest,
    };
  };
}

export const resolveMovies123Link = videoResolver("movies123");
export const resolveAnimeUnityLink = videoResolver("animeunity");
export const resolveAnimeSaturnLink = videoResolver("animesaturn");
