import {
  buildQualityLabels as qualityLabels,
  pickQualityVariant,
} from "@avoid.quest/media/hls";
import {
  parseHlsManifest,
  type HlsMasterPlaylist,
  type HlsVariantStream,
  type MediaDelivery,
  type StreamFormat,
} from "@avoid.quest/sources";

import type { VideoQuality, VideoQualityLabels } from "../shared/protocol";
import type { SelectedChannels } from "./source-preparation";

type QualityChoice = Exclude<VideoQuality, "auto">;
type SizedCandidate = {
  url: string;
  height: number;
  width: number;
  fps: number;
  bandwidth: number;
};
type Selection = {
  source: string;
  hls?: boolean;
  hlsMaxHeight?: number;
  audioOnly?: boolean;
  videoQualities?: VideoQualityLabels;
  hasSubtitles?: boolean;
};

const QUALITY_CHOICES = ["best", "1080p", "720p", "480p"] as const;
const AUDIO_CODEC_RE = /^(?:mp4a(?:\.|$)|ac-3$|ec-3$|opus$|flac$|vorbis$)/u;
const INVALID_MEDIA_URL = "Couch can't play this link.";

export function mediaUrl(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    !/^https?:\/\//u.test(value.toLowerCase()) ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    throw new Error(INVALID_MEDIA_URL);
  const url = new URL(value);
  if (url.username || url.password) throw new Error(INVALID_MEDIA_URL);
  return url.href;
}

export function normalizeQuality(
  quality: VideoQuality = "auto"
): QualityChoice {
  if (quality === "auto") return "1080p";
  if (QUALITY_CHOICES.includes(quality)) return quality;
  throw new Error("That quality isn't there. Choose another.");
}

const isSessionBoundUri = (url: string) => /[?&]aka_me_session_id=/iu.test(url);

export const pickForChoice = (
  candidates: readonly SizedCandidate[],
  choice: QualityChoice
) => pickQualityVariant(candidates, choice);

export const buildQualityLabels = (
  candidates: readonly SizedCandidate[],
  cappedHls: boolean
): VideoQualityLabels | undefined =>
  qualityLabels(candidates, cappedHls, QUALITY_CHOICES);

const qualitiesOf = (
  candidates: readonly SizedCandidate[],
  cappedHls: boolean
): Pick<Selection, "videoQualities"> => {
  const videoQualities = buildQualityLabels(candidates, cappedHls);
  return videoQualities ? { videoQualities } : {};
};

function isAudioOnlyVariant(variant: HlsVariantStream): boolean {
  if (variant.resolution) return false;
  const codecs = variant.codecs
    ?.split(",")
    .map((codec) => codec.trim())
    .filter(Boolean);
  return (
    (!!codecs?.length &&
      codecs.every((codec) => AUDIO_CODEC_RE.test(codec.toLowerCase()))) ||
    variant.attributes.VIDEO?.toLowerCase() === "audio_only"
  );
}

function candidatesFromFormats(
  formats: readonly StreamFormat[],
  protocol: "hls" | "progressive"
): SizedCandidate[] {
  return formats.flatMap((format) => {
    if (format.protocol !== protocol || !format.height || format.height <= 0)
      return [];
    try {
      return [
        {
          url: mediaUrl(format.url),
          height: format.height,
          width: format.width ?? 0,
          fps: format.fps ?? 0,
          bandwidth: format.bitrate ?? 0,
        },
      ];
    } catch {
      return [];
    }
  });
}

function selectHlsFromMaster(
  masterUrl: string,
  master: HlsMasterPlaylist,
  choice: QualityChoice,
  output: SelectedChannels | undefined,
  hasOriginHeaders: boolean
): Selection {
  const videoVariants = master.variants.filter(
    (variant) => !isAudioOnlyVariant(variant)
  );
  const audioVariants = master.variants
    .filter(isAudioOnlyVariant)
    .toSorted((a, b) => b.bandwidth - a.bandwidth);
  const audioRenditions = master.renditions.filter(
    (row) => row.type.toUpperCase() === "AUDIO"
  );
  const audioUris = audioRenditions.filter((row) => !!row.url);
  let hasSubtitles = master.renditions.some(
    (row) => row.type.toUpperCase() === "SUBTITLES"
  );
  const candidates: SizedCandidate[] = videoVariants.flatMap((variant) =>
    variant.resolution && variant.resolution.height > 0
      ? [
          {
            url: variant.url,
            height: variant.resolution.height,
            width: variant.resolution.width,
            fps: variant.frameRate ?? 0,
            bandwidth: variant.bandwidth,
          },
        ]
      : []
  );
  const chosen = pickForChoice(candidates, choice);
  const soundOnly = output?.picture === false && output.sound;
  const audioOnly =
    videoVariants.length === 0 &&
    (soundOnly || audioVariants.length > 0 || audioUris.length > 0);

  let source = masterUrl;
  let hlsMaxHeight = chosen?.height;

  if (soundOnly) {
    if (audioRenditions.length > 1) {
      hlsMaxHeight = undefined;
    } else {
      const singleAudioUrl = audioVariants[0]?.url ?? audioUris[0]?.url;
      if (singleAudioUrl && !isSessionBoundUri(singleAudioUrl)) {
        try {
          const audioUrl = mediaUrl(singleAudioUrl);
          if (
            !hasOriginHeaders ||
            new URL(audioUrl).origin === new URL(masterUrl).origin
          ) {
            source = audioUrl;
            hlsMaxHeight = undefined;
            hasSubtitles = false;
          }
        } catch {}
      }
    }
  }

  return {
    source,
    hls: true,
    ...(hlsMaxHeight ? { hlsMaxHeight } : {}),
    ...(audioOnly ? { audioOnly } : qualitiesOf(candidates, !!hlsMaxHeight)),
    hasSubtitles,
  };
}

export function selectHls(
  source: string,
  {
    delivery,
    manifest,
    output,
  }: {
    delivery?: MediaDelivery;
    manifest?: { url: string; text: string };
    output?: SelectedChannels;
  },
  choice: QualityChoice,
  hasOriginHeaders: boolean
): Selection {
  const parsed = manifest && parseHlsManifest(manifest.text, manifest.url);
  if (parsed?.kind === "master")
    return selectHlsFromMaster(
      source,
      parsed,
      choice,
      output,
      hasOriginHeaders
    );
  const candidates = parsed
    ? []
    : candidatesFromFormats(delivery?.video ?? [], "hls");
  const chosen = pickForChoice(candidates, choice);
  return {
    source,
    hls: true,
    ...(chosen
      ? {
          hlsMaxHeight: chosen.height,
          ...qualitiesOf(candidates, true),
        }
      : {}),
  };
}

function bestSound(
  formats: readonly StreamFormat[],
  videoUrl: string | undefined
) {
  let best: { source: string; format: StreamFormat } | undefined;
  let invalid: Error | undefined;
  for (const format of formats) {
    if (
      (format.protocol !== "progressive" && format.protocol !== "hls") ||
      format.videoOnly ||
      format.height ||
      format.url === videoUrl ||
      (best && (best.format.bitrate ?? 0) >= (format.bitrate ?? 0))
    )
      continue;
    try {
      best = { source: mediaUrl(format.url), format };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      invalid = error;
    }
  }
  if (!best && videoUrl === undefined && invalid) throw invalid;
  return best;
}

export function selectFile(
  source: string,
  { delivery, output }: { delivery?: MediaDelivery; output?: SelectedChannels },
  choice: QualityChoice
): Selection {
  const videos = (delivery?.video ?? []).filter(
    (format) => format.protocol === "progressive"
  );
  const candidates = candidatesFromFormats(videos, "progressive");
  const qualities = candidates.length ? qualitiesOf(candidates, false) : {};
  const isSoundOnly = output?.picture === false && output.sound;
  const sound =
    isSoundOnly || !videos.length
      ? bestSound(delivery?.audio ?? [], videos.length ? source : undefined)
      : undefined;
  if (!sound)
    return {
      source: pickForChoice(candidates, choice)?.url ?? source,
      ...qualities,
    };
  return {
    source: sound.source,
    ...(sound.format.protocol === "hls" ? { hls: true } : {}),
    ...(videos.length ? qualities : { audioOnly: true }),
  };
}
