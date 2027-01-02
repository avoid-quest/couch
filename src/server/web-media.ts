import type {
  Chapter,
  MediaDelivery,
  SourceError,
  SourceItem,
} from "@avoid.quest/sources";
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
  return { url, metadata };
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

type Settings = Parameters<typeof resolveYouTube>[1] & {
  signal: AbortSignal;
  streamingCommunityOrigin?: string;
};

function playSound(
  delivery: MediaDelivery,
  item: SourceItem | undefined,
  settings: Settings,
  what: string
): WebMediaSource {
  if (!delivery.primary)
    throw new ExtractionError(`This ${what} can't be played.`);
  const media = buildKitWebMedia({
    ...settings,
    extractor: delivery.source,
    url: delivery.primary.url,
    delivery: { ...delivery, audio: undefined },
    metadata: sourceMetadata(item),
  });
  return { ...media, audioOnly: true };
}

function youtubeCopy(item: SourceItem, failure: SourceError) {
  if (
    item.type !== "media" ||
    failure._tag !== "PlaybackUnavailable" ||
    (failure.reason !== "unsupported-recording" &&
      failure.reason !== "no-recording")
  )
    return;
  for (const copy of item.copies ?? []) {
    const url =
      providerForUrl(copy) === "youtube" && publicProviderMediaUrl(copy);
    if (url) return url;
  }
}

async function playEpisode(
  { url, shape }: NonNullable<ReturnType<typeof archiveLink>>,
  settings: Settings
): Promise<WebMediaSource> {
  if (shape !== "atom")
    throw new ExtractionError("Choose an episode before playing.");
  const read = Effect.gen(function* () {
    const item = yield* Radio.get(url);
    const result = yield* Effect.result(Radio.getMedia(url));
    if (Result.isSuccess(result)) return { item, delivery: result.success };
    const copy = youtubeCopy(item, result.failure);
    if (copy) return { item, copy };
    return yield* result.failure;
  }).pipe(Effect.timeout(RESOLVE_TIMEOUT_MS), withPageCache);
  const found = await runtime
    .runPromise(read, { signal: settings.signal })
    .catch(playbackFailure(settings.signal));
  const { item } = found;
  if (found.delivery)
    return playSound(found.delivery, item, settings, "episode");
  const media = await resolveYouTube(found.copy, settings);
  return {
    ...media,
    metadata: { ...media.metadata, ...sourceMetadata(item) },
  };
}

async function playTrack(
  music: NonNullable<ReturnType<typeof musicProvider>>,
  url: string,
  settings: Settings
) {
  const read = music.getMedia(url).pipe(Effect.timeout(RESOLVE_TIMEOUT_MS));
  const delivery = await runtime
    .runPromise(read, { signal: settings.signal })
    .catch(playbackFailure(settings.signal));
  return playSound(delivery, delivery.item, settings, "track");
}

async function playSpotify(
  link: string,
  settings: Settings
): Promise<WebMediaSource> {
  const { url, metadata } = await spotifyMatch(link, settings.signal);
  const media = await resolveYouTube(mediaUrl(url), {
    ...settings,
    output: { picture: false, sound: true },
  });
  return {
    ...media,
    audioOnly: true,
    videoQualities: undefined,
    preview: undefined,
    subtitles: undefined,
    metadata: { ...media.metadata, ...metadata },
  };
}

async function play(url: string, settings: Settings): Promise<WebMediaSource> {
  const episode = archiveLink(url);
  if (episode) return playEpisode(episode, settings);
  if (new URL(url).hostname === "open.spotify.com")
    return playSpotify(url, settings);
  const music = musicProvider(url);
  if (music) return playTrack(music, url, settings);
  if (providerForUrl(url) === "youtube") return resolveYouTube(url, settings);
  const video = await resolveKitVideo(url, settings);
  if (video) return video;
  const { resolveOtherSite } = await import("./other-sites");
  return resolveOtherSite(url, settings);
}

const stoppedSending = () =>
  new Error("The website stopped sending this. Try again.");

async function isGone({ source, headers }: WebMediaSource, until: AbortSignal) {
  const response = await catalogueTransport
    .fetch(source, {
      headers: { ...headers, Range: "bytes=0-0" },
      redirect: "error",
      signal: AbortSignal.any([until, AbortSignal.timeout(5000)]),
    })
    .catch(() => {
      throw stoppedSending();
    });
  await response.body?.cancel();
  until.throwIfAborted();
  return response.status === 410;
}

function bandcampExpiry(
  media: WebMediaSource,
  resolveAgain: (until: AbortSignal) => Promise<WebMediaSource>
): WebMediaSource["expiry"] {
  const stream = new URL(media.source);
  const at = Number(stream.searchParams.get("ts")) * 1000;
  if (
    media.audioSource ||
    media.metadata?.endless ||
    stream.protocol !== "https:" ||
    !/^t\d+\.bcbits\.com$/u.test(stream.hostname) ||
    !stream.pathname.startsWith("/stream/") ||
    !Number.isSafeInteger(at) ||
    at <= 0
  )
    return;
  return {
    at,
    recover: async (until) => {
      if (Date.now() < at) return null;
      until.throwIfAborted();
      if (!(await isGone(media, until))) return null;
      const fresh = await resolveAgain(until);
      const replacement = new URL(fresh.source);
      if (
        replacement.origin !== stream.origin ||
        replacement.pathname !== stream.pathname ||
        fresh.metadata?.duration !== media.metadata?.duration ||
        fresh.source === media.source ||
        !fresh.expiry ||
        fresh.expiry.at <= Date.now()
      )
        throw stoppedSending();
      return fresh;
    },
  };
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
    const resolveAgain = (until: AbortSignal, asPlaylist?: boolean) =>
      resolveWebMedia(
        source,
        until,
        quality,
        streamingCommunityOrigin,
        vp9,
        subtitleLanguage,
        playbackId,
        output,
        asPlaylist
      );
    const media = await play(source, {
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      quality,
      streamingCommunityOrigin,
      vp9,
      subtitleLanguage,
      playbackId,
      output,
      playlist,
    });
    signal?.throwIfAborted();
    media.renewal = {
      current: {
        source: media.source,
        audioSource: media.audioSource,
        hlsSelection: media.hlsSelection,
      },
      renew: (until) => resolveAgain(until, media.hls),
    };
    if (providerForUrl(source) === "bandcamp") {
      const expiry = bandcampExpiry(media, resolveAgain);
      if (expiry) media.expiry = expiry;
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
