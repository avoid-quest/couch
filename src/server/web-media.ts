import type { Chapter } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Effect, Result } from "effect";

import { isAnimeSaturnHost } from "../shared/animesaturn";
import { isAnimeUnityHost } from "../shared/animeunity";
import { archiveLink, isArchiveHost } from "../shared/archives";
import type { CollectionLink, CoverSizes } from "../shared/media";
import { isMovies123Host } from "../shared/movies123";
import type {
  ExternalSubtitle,
  VideoQuality,
  VideoQualityLabels,
} from "../shared/protocol";
import { providerForUrl, publicProviderMediaUrl } from "../shared/providers";
import { inspectKitVideo, resolveKitVideo } from "./kit-video";
import { buildKitWebMedia, sourceMetadata } from "./kit-video-media";
import {
  INSPECT_TIMEOUT_MS,
  playbackFailure,
  RESOLVE_TIMEOUT_MS,
} from "./kit-video-transport";
import { ExtractionError } from "./media-errors";
import { mediaUrl, normalizeQuality } from "./media-selection";
import type { PreviewInput } from "./preview-manifest";
import { archiveEpisode } from "./providers/archives";
import { catalogueTransport } from "./providers/http";
import { withPageCache } from "./providers/source";
import { browseSpotify, matchSpotifyTrack } from "./providers/spotify";
import {
  animeSaturnTitle,
  animeUnityTitle,
  movies123Title,
} from "./providers/video";
import { runtime } from "./runtime";
import type { SelectedChannels } from "./source-preparation";
import { resolveYouTube, inspectYouTube } from "./youtube-playback";

export type WebMediaMetadata = {
  creator?: CollectionLink;
  title?: string;
  subtitle?: string;
  thumbnail?: string;
  images?: CoverSizes;
  duration?: number;
  endless?: boolean;
};
export type WebMediaSource = {
  preview?: PreviewInput;
  publicNetwork?: boolean;
  source: string;
  audioSource?: string;
  hlsSelection?: { video: string; audio: string; bandwidth: number };
  hlsMaxHeight?: number;
  videoQualities?: VideoQualityLabels;
  audioOnly?: boolean;
  hls?: boolean;
  subtitles?: ExternalSubtitle[];
  chapters?:
    | readonly Chapter[]
    | ((signal: AbortSignal) => Promise<readonly Chapter[]>);
  headers?: Record<string, string>;
  metadata?: WebMediaMetadata;
  expiry?: {
    at: number;
    recover: (signal: AbortSignal) => Promise<WebMediaSource | null>;
  };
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

async function spotifyMatch(source: string, signal?: AbortSignal) {
  const { url, item } = await matchSpotifyTrack(source, signal).catch(
    (error: unknown) => {
      signal?.throwIfAborted();
      throw new ExtractionError(
        error instanceof Error
          ? error.message
          : "Couch found no YouTube upload of this track."
      );
    }
  );
  const metadata: WebMediaMetadata = {
    title: item.title,
    subtitle: item.subtitle,
    creator: item.creator,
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
    default:
      return undefined;
  }
}

export function createWebMediaResolver(options: { timeoutMs?: number } = {}) {
  return async function resolveWebMedia(
    url: string,
    signal?: AbortSignal,
    quality: VideoQuality = "auto",
    streamingCommunityOrigin?: string,
    vp9 = true,
    subtitleLanguage = "",
    playbackId?: string,
    output?: SelectedChannels,
    playlist?: boolean
  ): Promise<WebMediaSource> {
    const source = mediaUrl(url);

    signal?.throwIfAborted();
    normalizeQuality(quality);
    const deadline = AbortSignal.timeout(options.timeoutMs ?? 30_000);
    const cancellation = signal
      ? AbortSignal.any([signal, deadline])
      : deadline;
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
      host === "open.spotify.com"
        ? await spotifyMatch(source, cancellation)
        : undefined;
    const target = mediaUrl(direct?.url ?? source);
    const music = musicProvider(target);
    let media: WebMediaSource;
    if (archive) {
      if (archive.shape !== "atom")
        throw new ExtractionError("Choose an episode before playing.");
      const read = Effect.gen(function* () {
        const item = yield* Radio.get(archive.url);
        const mediaResult = yield* Effect.result(Radio.getMedia(archive.url));
        if (Result.isSuccess(mediaResult)) {
          return {
            kind: "direct" as const,
            item,
            delivery: mediaResult.success,
          };
        }
        const youtubeUrl =
          item.type === "media" &&
          mediaResult.failure._tag === "PlaybackUnavailable" &&
          (mediaResult.failure.reason === "unsupported-recording" ||
            mediaResult.failure.reason === "no-recording")
            ? item.copies
                ?.map((copy) =>
                  providerForUrl(copy) === "youtube"
                    ? publicProviderMediaUrl(copy)
                    : undefined
                )
                .find(
                  (candidate): candidate is string => candidate !== undefined
                )
            : undefined;
        if (youtubeUrl) return { kind: "youtube" as const, item, youtubeUrl };
        return yield* mediaResult.failure;
      }).pipe(Effect.timeout(RESOLVE_TIMEOUT_MS), withPageCache);
      const resolved = await runtime
        .runPromise(read, { signal: cancellation })
        .catch(playbackFailure(cancellation));
      if (resolved.kind === "youtube") {
        media = await resolveYouTube(resolved.youtubeUrl, settings);
        media.metadata = {
          ...media.metadata,
          ...sourceMetadata(resolved.item),
        };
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
      const read = music
        .getMedia(target)
        .pipe(Effect.timeout(RESOLVE_TIMEOUT_MS));
      const value = await runtime
        .runPromise(read, { signal: cancellation })
        .catch(playbackFailure(cancellation));
      if (!value.primary)
        throw new ExtractionError("This track can't be played.");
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
      media = {
        source: target,
        audioOnly: true,
        headers: direct.headers,
        publicNetwork: true,
      };
    } else {
      const video = await resolveKitVideo(target, settings);
      if (video) media = video;
      else {
        const { resolveOtherSite } = await import("./other-sites");
        media = await resolveOtherSite(target, settings);
      }
    }
    if (direct) media.metadata = { ...media.metadata, ...direct.metadata };
    signal?.throwIfAborted();
    media.renewal = {
      current: {
        source: media.source,
        audioSource: media.audioSource,
        hlsSelection: media.hlsSelection,
      },
      renew: (until) =>
        resolveWebMedia(
          source,
          until,
          quality,
          streamingCommunityOrigin,
          vp9,
          subtitleLanguage,
          playbackId,
          output,
          media.hls
        ),
    };
    const transport = new URL(media.source);
    const at = Number(transport.searchParams.get("ts")) * 1000;
    if (
      host.endsWith(".bandcamp.com") &&
      providerForUrl(target) === "bandcamp" &&
      !media.audioSource &&
      !media.metadata?.endless &&
      transport.protocol === "https:" &&
      /^t\d+\.bcbits\.com$/u.test(transport.hostname) &&
      transport.pathname.startsWith("/stream/") &&
      Number.isSafeInteger(at) &&
      at > 0
    ) {
      media.expiry = {
        at,
        recover: async (until) => {
          if (Date.now() < at) return null;
          until.throwIfAborted();
          const response = await catalogueTransport
            .fetch(media.source, {
              headers: { ...media.headers, Range: "bytes=0-0" },
              redirect: "error",
              signal: AbortSignal.any([until, AbortSignal.timeout(5000)]),
            })
            .catch(() => {
              throw new Error("The website stopped sending this. Try again.");
            });
          await response.body?.cancel();
          until.throwIfAborted();
          if (response.status !== 410) return null;
          const fresh = await resolveWebMedia(
            source,
            until,
            quality,
            streamingCommunityOrigin,
            vp9,
            subtitleLanguage,
            playbackId,
            output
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

async function spotifyTitle(url: string, signal?: AbortSignal) {
  const { item } = await browseSpotify({ url }, signal);
  if (!item) throw new ExtractionError("Couch can't play this page.");
  return { item };
}

export async function inspectWebMedia(
  url: string,
  signal?: AbortSignal,
  streamingCommunityOrigin?: string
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
    const { item } = await inspectTitle(source, signal);
    const { title, thumbnail, duration } = item;
    return { title, thumbnail, duration };
  }
  if (isArchiveHost(host)) {
    const { title, thumbnail, duration, creator } = await archiveEpisode(
      source,
      signal ?? AbortSignal.timeout(25_000)
    );
    return { title, thumbnail, duration, creator };
  }

  const music = musicProvider(source);
  if (music) {
    const read = music.get(source).pipe(Effect.timeout(INSPECT_TIMEOUT_MS));
    const value = await runtime
      .runPromise(read, { signal })
      .catch(playbackFailure(signal));
    return sourceMetadata(value);
  }
  if (providerForUrl(source) === "youtube")
    return inspectYouTube(source, signal);
  const video = await inspectKitVideo(source, {
    signal,
    streamingCommunityOrigin,
  });
  if (video) return video;
  const { inspectOtherSite } = await import("./other-sites");
  return inspectOtherSite(source, signal);
}
export const resolveWebMedia = createWebMediaResolver();
