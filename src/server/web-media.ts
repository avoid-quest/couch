import { catalogueTransport } from "./providers/http";
import { withPageCache } from "./providers/source";
import { runtime } from "./runtime";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import type { Chapter } from "@avoid.quest/sources";
import { Effect, Result } from "effect";
import { inspectKitVideo, resolveKitVideo } from "./kit-video";
import { INSPECT_TIMEOUT_MS, playbackFailure, RESOLVE_TIMEOUT_MS } from "./kit-video-transport";
import { buildKitWebMedia, mediaUrl, normalizeQuality, sourceMetadata } from "./kit-video-media";
import { resolveYouTube, inspectYouTube } from "./youtube-playback";
import { ExtractionError } from "./media-errors";
import type { ExternalSubtitle, VideoQuality, VideoQualityLabels } from "../shared/protocol";
import type { PreviewInput } from "./preview-manifest";
import { providerForUrl, publicProviderMediaUrl } from "../shared/providers";
import { isMovies123Host } from "../shared/movies123";
import { isAnimeSaturnHost } from "../shared/animesaturn";
import { isAnimeUnityHost } from "../shared/animeunity";
import { animeSaturnTitle, animeUnityTitle, movies123Title } from "./providers/video";
import { archiveLink, isArchiveHost } from "../shared/archives";
import { archiveEpisode } from "./providers/archives";
import type { SelectedChannels } from "./source-preparation";
import type { CollectionLink, CoverSizes } from "../shared/media";
import { browseSpotify, matchSpotifyTrack } from "./providers/spotify";

export type WebMediaMetadata = {
  creator?: CollectionLink;
  title?: string;
  subtitle?: string;
  thumbnail?: string;
  images?: CoverSizes;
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
  // Asked for once it loads where they take a request of their own: the picture never waits for them.
  chapters?: readonly Chapter[] | ((signal: AbortSignal) => Promise<readonly Chapter[]>);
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

// The track's own name, artist and cover from Spotify; the stream from its YouTube match.
async function spotifyMatch(source: string, signal?: AbortSignal) {
  const { url, item } = await matchSpotifyTrack(source, signal).catch((error: unknown) => {
    signal?.throwIfAborted();
    throw new ExtractionError(
      error instanceof Error ? error.message : "Couch found no YouTube upload of this track.",
    );
  });
  const metadata: WebMediaMetadata = {
    title: item.title,
    subtitle: item.subtitle,
    // Its artist's page, where Spotify says it: never who put the upload on YouTube.
    creator: item.creator,
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
  };
  return { url, headers: {}, metadata, subtitles: [] };
}

// The music sites whose one stream plays as it is.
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

export function createWebMediaResolver(options: { timeoutMs?: number } = {}) {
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
    // A renewed link has to be of the kind it was: the relay puts one playlist's pieces in the place of another's.
    playlist?: boolean,
  ): Promise<WebMediaSource> {
    const source = mediaUrl(url);

    signal?.throwIfAborted();
    normalizeQuality(quality);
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
      playlist,
    };
    const host = new URL(source).hostname;
    const archive = archiveLink(source);
    const direct =
      host === "open.spotify.com" ? await spotifyMatch(source, cancellation) : undefined;
    const target = mediaUrl(direct?.url ?? source);
    const music = musicProvider(target);
    let media: WebMediaSource;
    if (archive) {
      if (archive.shape !== "atom") throw new ExtractionError("Choose an episode before playing.");
      const read = Effect.gen(function* () {
        const item = yield* Radio.get(archive.url);
        const mediaResult = yield* Effect.result(Radio.getMedia(archive.url));
        if (Result.isSuccess(mediaResult)) {
          return { kind: "direct" as const, item, delivery: mediaResult.success };
        }
        const youtubeUrl =
          item.type === "media" &&
          mediaResult.failure._tag === "PlaybackUnavailable" &&
          (mediaResult.failure.reason === "unsupported-recording" ||
            mediaResult.failure.reason === "no-recording")
            ? item.copies
                ?.map((copy) =>
                  providerForUrl(copy) === "youtube" ? publicProviderMediaUrl(copy) : undefined,
                )
                .find((candidate): candidate is string => candidate !== undefined)
            : undefined;
        if (youtubeUrl) return { kind: "youtube" as const, item, youtubeUrl };
        return yield* mediaResult.failure;
      }).pipe(Effect.timeout(RESOLVE_TIMEOUT_MS), withPageCache);
      const resolved = await runtime
        .runPromise(read, { signal: cancellation })
        .catch(playbackFailure(cancellation));
      if (resolved.kind === "youtube") {
        media = await resolveYouTube(resolved.youtubeUrl, settings);
        media.metadata = { ...media.metadata, ...sourceMetadata(resolved.item) };
      } else {
        if (!resolved.delivery.primary) {
          throw new ExtractionError("This episode can't be played.");
        }
        media = buildKitWebMedia({
          ...settings,
          extractor: resolved.delivery.source,
          url: resolved.delivery.primary.url,
          delivery: { ...resolved.delivery, audio: undefined },
          metadata: sourceMetadata(resolved.item),
        });
        media.audioOnly = true;
      }
    } else if (music) {
      const read = music.getMedia(target).pipe(Effect.timeout(RESOLVE_TIMEOUT_MS));
      const value = await runtime
        .runPromise(read, { signal: cancellation })
        .catch(playbackFailure(cancellation));
      if (!value.primary) throw new ExtractionError("This track can't be played.");
      media = buildKitWebMedia({
        ...settings,
        extractor: value.source,
        url: value.primary.url,
        delivery: { ...value, audio: undefined },
        metadata: sourceMetadata(value.item),
      });
      media.audioOnly = true;
    } else if (providerForUrl(target) === "youtube") {
      media = direct
        ? {
            // A song: the picture of its upload is whatever somebody put there.
            ...(await resolveYouTube(target, {
              ...settings,
              output: { picture: false, sound: true },
            })),
            audioOnly: true,
            videoQualities: undefined,
            preview: undefined,
            subtitles: undefined,
          }
        : await resolveYouTube(target, settings);
    } else if (direct) {
      media = { source: target, audioOnly: true, headers: direct.headers, publicNetwork: true };
    } else {
      media =
        (await resolveKitVideo(target, settings)) ??
        (await (await import("./other-sites")).resolveOtherSite(target, settings));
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
          media.hls,
        ),
    };
    const transport = new URL(media.source);
    const at = Number(transport.searchParams.get("ts")) * 1000;
    // Qualified with Bandcamp's naturally aged mp3-128 URL returning 410 while a
    // fresh resolution of the same track returns the same media. Other 4xx errors
    // and providers do not establish transport expiry.
    if (
      host.endsWith(".bandcamp.com") &&
      providerForUrl(target) === "bandcamp" &&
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
          const response = await catalogueTransport
            .fetch(media.source, {
              headers: { ...media.headers, Range: "bytes=0-0" },
              redirect: "error",
              signal: AbortSignal.any([cancellation, AbortSignal.timeout(5000)]),
            })
            .catch(() => {
              throw new Error("The website stopped sending this. Try again.");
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
            throw new Error("The website stopped sending this. Try again.");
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
    const read = music.get(source).pipe(Effect.timeout(INSPECT_TIMEOUT_MS));
    const value = await runtime.runPromise(read, { signal }).catch(playbackFailure(signal));
    return sourceMetadata(value);
  }
  if (providerForUrl(source) === "youtube") return inspectYouTube(source, signal);
  return (
    (await inspectKitVideo(source, { signal, streamingCommunityOrigin })) ??
    (await import("./other-sites")).inspectOtherSite(source, signal)
  );
}
async function spotifyTitle(url: string, signal?: AbortSignal) {
  const { item } = await browseSpotify({ url }, signal);
  if (!item) throw new ExtractionError("Couch can't play this page.");
  return { item };
}

export const resolveWebMedia = createWebMediaResolver();
