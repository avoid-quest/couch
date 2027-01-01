import {
  isSourceError,
  type MediaDelivery,
  type SourceError,
} from "@avoid.quest/sources";
import { Web } from "@avoid.quest/sources/web";

import {
  buildKitWebMedia,
  sanitizeMetadata,
  type VideoDeliveryOptions,
} from "./kit-video-media";
import { ExtractionError, UnavailableError } from "./media-errors";
import { runtime } from "./runtime";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";
import { inspectYouTube, resolveYouTube } from "./youtube-playback";

const unsupported = () =>
  new UnavailableError("Couch can't play from this website.");
const unanswered = () =>
  new ExtractionError("The website didn't answer. Try again shortly.");

const PAGE_TIMEOUT_MS = 6000;

type Options = VideoDeliveryOptions & { signal: AbortSignal; vp9: boolean };

function lasting(error: SourceError): boolean {
  switch (error._tag) {
    case "NetworkError":
    case "RateLimited":
      return false;
    case "Upstream":
      return (
        error.maxBytes !== undefined ||
        (error.status !== undefined && error.status < 500)
      );
    default:
      return true;
  }
}

async function read(
  source: string,
  signal: AbortSignal | undefined
): Promise<MediaDelivery> {
  return runtime
    .runPromise(Web.getMedia(source, { timeoutMs: PAGE_TIMEOUT_MS }), {
      signal,
    })
    .catch((error: unknown) => {
      signal?.throwIfAborted();
      if (!isSourceError(error)) throw error;
      throw lasting(error) ? unsupported() : unanswered();
    });
}

const embeddedYouTube = ({ embed }: MediaDelivery) =>
  embed?.source === "youtube" && embed.videoId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(embed.videoId)}`
    : undefined;

const metadataOf = (
  delivery: MediaDelivery,
  playlist?: MediaDelivery
): WebMediaMetadata => ({
  title: delivery.title ?? playlist?.title,
  thumbnail:
    delivery.item?.images?.[0]?.url ?? playlist?.item?.images?.[0]?.url,
  endless: playlist?.live ?? delivery.live,
});

function isAudioOnlyDelivery(
  delivery: MediaDelivery,
  primaryUrl: string
): boolean {
  if (delivery.audio?.some((format) => format.url === primaryUrl)) return true;
  return (
    delivery.audio !== undefined &&
    delivery.audio.length > 0 &&
    (!delivery.video || delivery.video.length === 0)
  );
}

export async function resolveOtherSite(
  source: string,
  options: Options
): Promise<WebMediaSource> {
  const { signal } = options;
  const delivery = await read(source, signal);
  const youtube = embeddedYouTube(delivery);
  if (youtube) return resolveYouTube(youtube, options);
  const { primary } = delivery;
  if (!primary || primary.protocol === "dash") throw unsupported();
  const playlist =
    !delivery.manifest && primary.protocol === "hls"
      ? await read(primary.url, signal)
      : undefined;
  const active = playlist ?? delivery;
  const activePrimary = playlist?.primary ?? primary;
  if (activePrimary.protocol === "dash") throw unsupported();
  const manifest = delivery.manifest ?? playlist?.manifest;
  const audioOnly = isAudioOnlyDelivery(active, activePrimary.url);
  const media = buildKitWebMedia({
    ...options,
    extractor: delivery.source,
    url: activePrimary.url,
    delivery: {
      ...active,
      audio: audioOnly ? [activePrimary] : undefined,
      video: audioOnly ? undefined : [activePrimary],
    },
    manifest,
    metadata: metadataOf(delivery, playlist),
  });
  if (audioOnly) media.audioOnly = true;
  return media;
}

export async function inspectOtherSite(source: string, signal?: AbortSignal) {
  const delivery = await read(source, signal);
  const youtube = embeddedYouTube(delivery);
  if (youtube) return inspectYouTube(youtube, signal);
  if (!delivery.primary || delivery.primary.protocol === "dash")
    throw unsupported();
  return sanitizeMetadata(metadataOf(delivery));
}
