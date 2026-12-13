import { catalogueTransport } from "./providers/http";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import type { SourceItem } from "@avoid.quest/sources";
import { publicFetch } from "./public-network";
import { inspectKitVideo, resolveKitVideo } from "./kit-video";
import { runKitEffect } from "./kit-video-transport";
import { buildKitWebMedia, mediaUrl, normalizeQuality, sanitizeMetadata } from "./kit-video-media";
import { resolveYouTube, inspectYouTube } from "./youtube-playback";
import { ExtractionError } from "./media-errors";
import type { ExternalSubtitle, VideoQuality, VideoQualityLabels } from "../shared/protocol";
import type { PreviewInput } from "./preview-manifest";
import { providerForUrl } from "../shared/providers";
import { isMovies123Host } from "../shared/movies123";

import { movies123Title } from "./providers/movies123";
import { isAnimeSaturnHost } from "../shared/animesaturn";
import { isAnimeUnityHost } from "../shared/animeunity";

import { animeSaturnTitle } from "./providers/animesaturn";
import { animeUnityTitle } from "./providers/animeunity";
import { isArchiveHost } from "../shared/archives";
import { archiveEpisode, resolveArchiveLink } from "./providers/archives";
import type { SelectedChannels } from "./source-preparation";
import type { CollectionLink } from "../shared/media";
import { browseSpotify, matchSpotifyTrack } from "./providers/spotify";

export type WebMediaMetadata = {
  creator?: CollectionLink;
  title?: string;
  thumbnail?: string;
  duration?: number;
  endless?: boolean;
};
// Relay headers stay on Core.
// audioOnly: the one stream has no video (Bandcamp, SoundCloud).
export type WebMediaSource = {
  preview?: PreviewInput;
  publicNetwork?: boolean;
  source: string;
  audioSource?: string;
  hlsSelection?: { video: string; audio: string; bandwidth: number };
  // The tallest variant a live HLS master may offer this Device (the chosen quality).
  hlsMaxHeight?: number;
  videoQualities?: VideoQualityLabels;
  audioOnly?: boolean;
  hls?: boolean;
  subtitles?: ExternalSubtitle[];
  headers?: Record<string, string>;
  metadata?: WebMediaMetadata;
  expiry?: { at: number; recover: (signal: AbortSignal) => Promise<WebMediaSource | null> };
  // The same resolution run again, for a link that expires or is refused: Core's relay swaps the
  // fresh one in under the same item (pass-through.ts). current: the resolution in use; headers:
  // its request headers, which stay on Core. tried: the addresses that already renewed it.
  // failed: one renewal failed, so the next is the last try. dead: spent, and still refused.
  // stale: after an endless stream's segment renewed it, the segments its playlists named before;
  // a segment that answers clears it.
  renewal?: {
    current: Pick<WebMediaSource, "source" | "audioSource" | "hlsSelection">;
    renew: (signal: AbortSignal) => Promise<WebMediaSource>;
    headers?: Record<string, string>;
    pending?: Promise<boolean>;
    tried?: Set<string>;
    failed?: boolean;
    stale?: Set<string>;
    spent?: boolean;
    dead?: boolean;
  };
};

// The track's own name and cover from Spotify; the stream from its YouTube match.
async function spotifyMatch(source: string, signal?: AbortSignal) {
  const { url, item } = await matchSpotifyTrack(source, signal).catch((error: unknown) => {
    signal?.throwIfAborted();
    throw new ExtractionError(
      error instanceof Error ? error.message : "Couch found no YouTube upload of this track.",
    );
  });
  const metadata: WebMediaMetadata = {
    title: item.title,
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
  };
  return { url, headers: {}, metadata, subtitles: [] };
}

function musicProvider(url: string) {
  switch (providerForUrl(url)) {
    case "bandcamp":
      return Bandcamp;
    case "soundcloud":
      return SoundCloud;
    case "mixcloud":
      return Mixcloud;
  }
}

function metadataOf(item: SourceItem | undefined) {
  return sanitizeMetadata({
    title: item?.title,
    thumbnail: item?.images?.[0]?.url,
    duration: item?.durationSec,
    endless: item?.live,
    creator: item?.creator?.url ? { title: item.creator.name, url: item.creator.url } : undefined,
  });
}

export function createWebMediaResolver(options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
  // vp9: the Device plays VP9 (Chromium; #644 ticket 1). Other engines get H.264 and AAC, which every browser plays.
  return async function resolveWebMedia(
    url: string,
    signal?: AbortSignal,
    quality: VideoQuality = "auto",
    streamingCommunityOrigin?: string,
    vp9 = true,
    subtitleLanguage = "",
    playbackId?: string,
    output?: SelectedChannels,
  ): Promise<WebMediaSource> {
    const source = mediaUrl(url);

    signal?.throwIfAborted();
    normalizeQuality(quality);
    const request = options.fetch ?? catalogueTransport.fetch;
    const deadline = AbortSignal.timeout(options.timeoutMs ?? 30_000);
    const cancellation = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const settings = {
      signal: cancellation,
      quality,
      streamingCommunityOrigin,
      vp9,
      subtitleLanguage,
      playbackId,
      output,
      fetch: request,
    };
    const host = new URL(source).hostname;
    const direct = isArchiveHost(host)
      ? await resolveArchiveLink(source, cancellation)
      : host === "open.spotify.com"
        ? await spotifyMatch(source, cancellation)
        : undefined;
    const target = mediaUrl(direct?.url ?? source);
    const music = musicProvider(target);
    let media: WebMediaSource;
    if (music) {
      const { value } = await runKitEffect(
        music.getMedia(target),
        cancellation,
        25000,
        request,
        request,
      );
      if (!value.primary) throw new ExtractionError("The track has no playable stream.");
      media = buildKitWebMedia({
        ...settings,
        extractor: value.source,
        url: value.primary.url,
        delivery: { ...value, audio: undefined },
        metadata: metadataOf(value.item),
      });
      media.audioOnly = true;
    } else if (providerForUrl(target) === "youtube") {
      media = await resolveYouTube(target, settings);
    } else if (direct) {
      media = { source: target, audioOnly: true, headers: direct.headers, publicNetwork: true };
    } else {
      media =
        (await resolveKitVideo(target, settings)) ??
        (await (
          await import("./other-sites")
        ).resolveOtherSite(target, { ...settings, signal, timeoutMs: options.timeoutMs }));
    }
    if (direct) media.metadata = { ...media.metadata, ...direct.metadata };
    signal?.throwIfAborted();
    media.renewal = {
      current: {
        source: media.source,
        audioSource: media.audioSource,
        hlsSelection: media.hlsSelection,
      },
      renew: (cancellation) =>
        resolveWebMedia(
          source,
          cancellation,
          quality,
          streamingCommunityOrigin,
          vp9,
          subtitleLanguage,
          playbackId,
          output,
        ),
    };
    const transport = new URL(media.source);
    const at = Number(transport.searchParams.get("ts")) * 1000;
    // Qualified with Bandcamp's naturally aged mp3-128 URL returning 410 while a
    // fresh resolution of the same track returns the same media. Other 4xx errors
    // and providers do not establish transport expiry.
    if (
      host.endsWith(".bandcamp.com") &&
      music === Bandcamp &&
      !media.audioSource &&
      !media.metadata?.endless &&
      transport.protocol === "https:" &&
      /^t\d+\.bcbits\.com$/.test(transport.hostname) &&
      transport.pathname.startsWith("/stream/") &&
      Number.isSafeInteger(at) &&
      at > 0
    ) {
      media.expiry = {
        at,
        recover: async (cancellation) => {
          if (Date.now() < at) return null;
          cancellation.throwIfAborted();
          const response = await request(media.source, {
            headers: { ...media.headers, Range: "bytes=0-0" },
            redirect: "error",
            signal: AbortSignal.any([cancellation, AbortSignal.timeout(5000)]),
          }).catch(() => {
            throw new Error("Couldn't confirm the stream expired. Play it again.");
          });
          await response.body?.cancel();
          cancellation.throwIfAborted();
          if (response.status !== 410) return null;
          const fresh = await resolveWebMedia(
            source,
            cancellation,
            quality,
            streamingCommunityOrigin,
            vp9,
            subtitleLanguage,
            playbackId,
            output,
          );
          const replacement = new URL(fresh.source);
          if (
            replacement.origin !== transport.origin ||
            replacement.pathname !== transport.pathname ||
            fresh.metadata?.duration !== media.metadata?.duration ||
            fresh.source === media.source ||
            !fresh.expiry ||
            fresh.expiry.at <= Date.now()
          )
            throw new Error("Stream expired. Play it again.");
          return fresh;
        },
      };
    }

    return media;
  };
}

export async function inspectWebMedia(
  url: string,
  signal?: AbortSignal,
  streamingCommunityOrigin?: string,
): Promise<WebMediaMetadata> {
  const source = mediaUrl(url);
  const host = new URL(source).hostname;
  const inspectTitle = isMovies123Host(host)
    ? movies123Title
    : isAnimeSaturnHost(host)
      ? animeSaturnTitle
      : isAnimeUnityHost(host)
        ? animeUnityTitle
        : host === "open.spotify.com"
          ? spotifyTitle
          : undefined;
  if (inspectTitle) {
    const { title, thumbnail, duration } = (await inspectTitle(source, signal)).item;
    return { title, thumbnail, duration };
  }
  if (isArchiveHost(host)) {
    const { title, thumbnail, duration, creator } = await archiveEpisode(
      source,
      signal ?? AbortSignal.timeout(25_000),
    );
    return { title, thumbnail, duration, creator };
  }

  const music = musicProvider(source);
  if (music) {
    const { value } = await runKitEffect(
      music.get(source),
      signal,
      15000,
      publicFetch,
      publicFetch,
    );
    return metadataOf(value);
  }
  if (providerForUrl(source) === "youtube") return inspectYouTube(source, signal);
  return (
    (await inspectKitVideo(source, { signal, streamingCommunityOrigin })) ??
    (await import("./other-sites")).inspectOtherSite(source, signal)
  );
}
async function spotifyTitle(url: string, signal?: AbortSignal) {
  const { item } = await browseSpotify({ url }, signal);
  if (!item) throw new ExtractionError("Couldn't open this page. It may be unsupported.");
  return { item };
}

export const resolveWebMedia = createWebMediaResolver();
