import {
  parseHlsManifest,
  type HlsMasterPlaylist,
  type HlsVariantStream,
  type MediaDelivery,
  type SourceItem,
  type StreamFormat,
} from "@avoid.quest/sources";
import type { CollectionLink } from "../shared/media";
import type { ExternalSubtitle, VideoQuality, VideoQualityLabels } from "../shared/protocol";
import { hlsPreview } from "./hls-preview";
import { logMediaDiagnostic, mediaAddress, mediaHeaders } from "./media-diagnostics";
import { previewFromStoryboard, type PreviewInput } from "./preview-manifest";
import { stripCrossOriginHeaders } from "./public-network";
import type { SelectedChannels } from "./source-preparation";
import { sourceSubtitle } from "./subtitles";
import type { VideoDeliveryResult } from "./video-delivery";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";
import { ExtractionError, UnavailableError } from "./media-errors";

export type VideoDeliveryOptions = {
  quality?: VideoQuality;
  subtitleLanguage?: string;
  playbackId?: string;
  output?: SelectedChannels;
};

type QualityChoice = Exclude<VideoQuality, "auto">;
type SizedCandidate = {
  url: string;
  height: number;
  width: number;
  fps: number;
  bandwidth: number;
};
type SubtitleInput = { url: string; label?: string; language?: string; mimeType?: string };

const QUALITY_CHOICES = ["best", "1080p", "720p", "480p"] as const;
const MAX_SUBTITLES = 16;
const HLS_DRM_RE =
  /#EXT-X-(?:SESSION-)?KEY:.*?(?:URI="skd:\/\/|KEYFORMAT="com\.(?:apple\.streamingkeydelivery|microsoft\.playready)")/i;
const AUDIO_CODEC_RE = /^(?:mp4a(?:\.|$)|ac-3$|ec-3$|opus$|flac$|vorbis$)/i;
const cleanText = (value: unknown, limit = 200) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, limit) || undefined
    : undefined;

const INVALID_MEDIA_URL = "Web media must use an HTTP or HTTPS URL without embedded credentials.";

export function mediaUrl(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    !/^https?:\/\//i.test(value) ||
    /[\u0000-\u0020\u007f\\]/.test(value)
  )
    throw new Error(INVALID_MEDIA_URL);
  const url = new URL(value);
  if (url.username || url.password) throw new Error(INVALID_MEDIA_URL);
  return url.href;
}

export function normalizeQuality(quality: VideoQuality = "auto"): QualityChoice {
  if (quality === "auto") return "1080p";
  if (QUALITY_CHOICES.includes(quality)) return quality;
  throw new Error("Choose an available video quality.");
}

export function rejectHlsDrm(text: string): void {
  if (HLS_DRM_RE.test(text))
    throw new UnavailableError("This item requires DRM playback, which is not supported.");
}

export function sanitizeHeaders(
  value: Record<string, unknown> | undefined,
): Record<string, string> {
  if (!value) return {};
  const entries = Object.entries(value);
  if (entries.length > 64) throw new Error("The website returned invalid media headers.");
  const result: Record<string, string> = {};
  let size = 0;
  for (const [name, field] of entries) {
    if (
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(name) ||
      typeof field !== "string" ||
      /[\u0000-\u001f\u007f]/.test(field)
    )
      throw new Error("The website returned invalid media headers.");
    size += Buffer.byteLength(name) + Buffer.byteLength(field);
    if (size > 16 * 1024) throw new Error("The website returned too many media headers.");
    const key = name.toLowerCase();
    if (["host", "content-length", "transfer-encoding", "connection"].includes(key)) continue;
    if (result[key] !== undefined && result[key] !== field)
      throw new Error("The website returned conflicting media headers.");
    result[key] = field;
  }
  return result;
}

function cleanCreator(creator: CollectionLink | undefined): CollectionLink | undefined {
  const title = cleanText(creator?.title, 200);
  if (!creator || !title) return undefined;
  try {
    return { title, url: mediaUrl(creator.url) };
  } catch {
    return undefined;
  }
}

export function sanitizeMetadata(input: WebMediaMetadata | undefined): WebMediaMetadata {
  if (!input) return {};
  const metadata: WebMediaMetadata = {};
  const creator = cleanCreator(input.creator);
  if (creator) metadata.creator = creator;
  const title = cleanText(input.title, 200);
  if (title) metadata.title = title;
  if (typeof input.thumbnail === "string") {
    try {
      metadata.thumbnail = mediaUrl(input.thumbnail);
    } catch {
      /* An invalid thumbnail must not prevent playback. */
    }
  }
  if (
    typeof input.duration === "number" &&
    Number.isFinite(input.duration) &&
    input.duration >= 0 &&
    input.duration <= Number.MAX_SAFE_INTEGER
  )
    metadata.duration = input.duration;
  if (typeof input.endless === "boolean") metadata.endless = input.endless;
  return metadata;
}

export function sourceMetadata(
  item: SourceItem | undefined,
  overrides: WebMediaMetadata = {},
): WebMediaMetadata {
  return sanitizeMetadata({
    title: item?.title,
    thumbnail: item?.images?.[0]?.url,
    duration: item?.durationSec,
    endless: item?.live,
    creator: item?.creator?.url ? { title: item.creator.name, url: item.creator.url } : undefined,
    ...overrides,
  });
}

export function dedupeSubtitleTitles<T extends { title: string }>(tracks: T[]): T[] {
  const used = new Set<string>();
  for (const track of tracks) {
    const base = track.title;
    let suffix = 1;
    while (used.has(track.title)) track.title = `${base} ${++suffix}`;
    used.add(track.title);
  }
  return tracks;
}

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function isSupportedSubtitle(track: SubtitleInput, url: URL): boolean {
  const path = url.pathname.toLowerCase();
  if (path.endsWith(".m3u8")) return false;
  if (path.endsWith(".vtt") || path.endsWith(".srt")) return true;
  if (!track.mimeType) return true;
  const mime = track.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return ["text/vtt", "application/x-subrip", "text/srt"].includes(mime);
}

export function formatSubtitles(
  tracks: readonly SubtitleInput[] | undefined,
  preferredLanguage = "",
  originalLanguage = "",
): ExternalSubtitle[] {
  if (!tracks?.length) return [];
  const preferred = [preferredLanguage, originalLanguage].map((language) =>
    language.trim().toLowerCase().slice(0, 2),
  );
  const seen = new Set<string>();
  const accepted: Array<{ track: ExternalSubtitle; match: number }> = [];
  for (const entry of tracks) {
    let url: URL;
    try {
      url = new URL(mediaUrl(entry.url));
    } catch {
      continue;
    }
    if (!isSupportedSubtitle(entry, url) || seen.has(url.href)) continue;
    seen.add(url.href);
    const language = cleanText(entry.language, 35);
    const title = cleanText(entry.label, 100) ?? (language ? languageName(language) : "Subtitles");
    const rank = preferred.findIndex(
      (prefix) => !!prefix && language?.toLowerCase().startsWith(prefix),
    );
    accepted.push({
      match: rank < 0 ? 2 : rank,
      track: { source: sourceSubtitle(url.href), title, ...(language ? { language } : {}) },
    });
  }
  const ordered = accepted
    .toSorted((a, b) => a.match - b.match)
    .slice(0, MAX_SUBTITLES)
    .map((row) => row.track);
  return dedupeSubtitleTitles(ordered);
}

export const sizeLabel = (height: number, fps: number) =>
  `${height}p${fps > 30 ? Math.round(fps) : ""}`;
const isSessionBoundUri = (url: string) => /[?&]aka_me_session_id=/i.test(url);

export function pickForChoice(
  candidates: readonly SizedCandidate[],
  choice: QualityChoice,
): SizedCandidate {
  if (choice === "best") {
    return candidates.toSorted((a, b) => {
      const resA = a.width > 0 ? Math.min(a.width, a.height) : a.height;
      const resB = b.width > 0 ? Math.min(b.width, b.height) : b.height;
      return resB - resA || b.height - a.height || b.fps - a.fps || b.bandwidth - a.bandwidth;
    })[0]!;
  }
  const cap = Number(choice.slice(0, -1));
  const under = candidates.filter((candidate) => candidate.height <= cap);
  if (under.length)
    return under.toSorted(
      (a, b) => b.height - a.height || b.fps - a.fps || b.bandwidth - a.bandwidth,
    )[0]!;
  return candidates.toSorted(
    (a, b) => a.height - b.height || b.fps - a.fps || b.bandwidth - a.bandwidth,
  )[0]!;
}

export function buildQualityLabels(
  candidates: readonly SizedCandidate[],
  cappedHls: boolean,
): VideoQualityLabels | undefined {
  if (!candidates.length) return undefined;
  const labels: VideoQualityLabels = {};
  for (const choice of QUALITY_CHOICES) {
    const picked = pickForChoice(candidates, choice);
    const name = sizeLabel(picked.height, picked.fps);
    labels[choice] = cappedHls ? `Up to ${name}` : name;
  }
  return labels;
}

function isAudioOnlyVariant(variant: HlsVariantStream): boolean {
  if (variant.resolution) return false;
  const codecs = variant.codecs
    ?.split(",")
    .map((codec) => codec.trim())
    .filter(Boolean);
  return (
    (!!codecs?.length && codecs.every((codec) => AUDIO_CODEC_RE.test(codec))) ||
    variant.attributes.VIDEO?.toLowerCase() === "audio_only"
  );
}

function candidatesFromFormats(
  formats: readonly StreamFormat[],
  protocol: "hls" | "progressive",
): SizedCandidate[] {
  return formats.flatMap((format) => {
    if (format.protocol !== protocol || !format.height || format.height <= 0) return [];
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
  hasOriginHeaders: boolean,
) {
  const videoVariants = master.variants.filter((variant) => !isAudioOnlyVariant(variant));
  const audioVariants = master.variants
    .filter(isAudioOnlyVariant)
    .toSorted((a, b) => b.bandwidth - a.bandwidth);
  const audioRenditions = master.renditions.filter((row) => row.type.toUpperCase() === "AUDIO");
  const audioUris = audioRenditions.filter((row) => !!row.url);
  const hasInBandSubtitles = master.renditions.some(
    (row) => row.type.toUpperCase() === "SUBTITLES",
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
      : [],
  );
  const chosen = candidates.length ? pickForChoice(candidates, choice) : undefined;
  const soundOnly = output?.picture === false && output.sound;
  const audioOnly =
    videoVariants.length === 0 && (soundOnly || audioVariants.length > 0 || audioUris.length > 0)
      ? true
      : undefined;

  let source = masterUrl;
  let hlsMaxHeight = chosen?.height;
  let inBandSubtitles = hasInBandSubtitles;

  if (soundOnly) {
    // Keep multi-language masters intact so Core's audioManifest preserves audio track switching.
    if (audioRenditions.length > 1) {
      hlsMaxHeight = undefined;
    } else {
      const singleAudioUrl = audioVariants[0]?.url ?? audioUris[0]?.url;
      if (singleAudioUrl && !isSessionBoundUri(singleAudioUrl)) {
        try {
          const audioUrl = mediaUrl(singleAudioUrl);
          // Keep cross-origin audio renditions behind the master whenever the master carries
          // origin-scoped headers so Core's source preparation preserves credential isolation.
          if (!hasOriginHeaders || new URL(audioUrl).origin === new URL(masterUrl).origin) {
            source = audioUrl;
            hlsMaxHeight = undefined;
            inBandSubtitles = false;
          }
        } catch {
          /* Fall back to the master playlist when a variant URI is malformed. */
        }
      }
    }
  }

  return {
    source,
    ...(hlsMaxHeight ? { hlsMaxHeight } : {}),
    audioOnly,
    videoQualities: audioOnly ? undefined : buildQualityLabels(candidates, !!hlsMaxHeight),
    hasInBandSubtitles: inBandSubtitles,
  };
}

export type BuildKitMediaInput = VideoDeliveryOptions & {
  extractor: string;
  url: string;
  delivery?: MediaDelivery;
  manifest?: { url: string; text: string };
  headers?: Record<string, string>;
  metadata?: WebMediaMetadata;
  subtitles?: readonly SubtitleInput[];
  preview?: PreviewInput;
  allowExternalSubtitlesOnMaster?: boolean;
};

function hasCrossOriginRestrictedHeaders(headers: Record<string, string>): boolean {
  const original = new Headers(headers);
  const sanitized = new Headers(headers);
  stripCrossOriginHeaders(sanitized);
  for (const [name, value] of original.entries()) {
    if (sanitized.get(name) !== value) return true;
  }
  return false;
}

export function buildKitWebMedia(input: BuildKitMediaInput): WebMediaSource {
  const choice = normalizeQuality(input.quality);
  const { delivery } = input;
  const primary = delivery?.primary;
  const fallbackUrl = mediaUrl(primary?.url ?? input.url);
  if (primary?.protocol === "dash")
    throw new ExtractionError("This website's media transport is not supported yet.");
  if (input.manifest) rejectHlsDrm(input.manifest.text);

  const isHls =
    primary?.protocol === "hls" || !!input.manifest || /\.m3u8(?:[?#]|$)/i.test(fallbackUrl);
  const metadata = sanitizeMetadata({
    ...input.metadata,
    ...(input.metadata?.endless === undefined && delivery?.live !== undefined
      ? { endless: delivery.live }
      : {}),
    ...(input.metadata?.title === undefined && delivery?.title ? { title: delivery.title } : {}),
  });
  const endless = metadata.endless === true;

  let source = fallbackUrl;
  let hls: boolean | undefined = isHls ? true : undefined;
  let hlsMaxHeight: number | undefined;
  let audioOnly: boolean | undefined;
  let videoQualities: VideoQualityLabels | undefined;
  let hasInBandSubtitles = false;

  let headers: Record<string, string> = {};
  try {
    headers = sanitizeHeaders({ ...primary?.requiredHeaders, ...input.headers });
  } catch {
    /* Invalid optional headers only cost a relay its extra headers. */
  }
  const hasOriginHeaders = hasCrossOriginRestrictedHeaders(headers);

  if (isHls) {
    const parsed = input.manifest
      ? parseHlsManifest(input.manifest.text, input.manifest.url)
      : undefined;
    if (parsed?.kind === "master") {
      const selected = selectHlsFromMaster(
        fallbackUrl,
        parsed,
        choice,
        input.output,
        hasOriginHeaders,
      );
      ({ source, hlsMaxHeight, audioOnly, videoQualities, hasInBandSubtitles } = selected);
    } else if (!parsed && delivery?.video?.length) {
      const candidates = candidatesFromFormats(delivery.video, "hls");
      const chosen = candidates.length ? pickForChoice(candidates, choice) : undefined;
      if (chosen) {
        hlsMaxHeight = chosen.height;
        videoQualities = buildQualityLabels(candidates, true);
      }
    }
  } else {
    const playableVideo = (delivery?.video ?? []).filter(
      (format) => format.protocol === "progressive",
    );
    const candidates = candidatesFromFormats(playableVideo, "progressive");
    const soundOnly = input.output?.picture === false && input.output.sound;
    let audio: StreamFormat | undefined;
    if (soundOnly || !playableVideo.length) {
      let invalidAudio: unknown;
      for (const format of delivery?.audio ?? []) {
        if (
          (format.protocol !== "progressive" && format.protocol !== "hls") ||
          format.videoOnly ||
          format.height ||
          (playableVideo.length > 0 && format.url === fallbackUrl) ||
          (audio && (audio.bitrate ?? 0) >= (format.bitrate ?? 0))
        )
          continue;
        try {
          source = mediaUrl(format.url);
          audio = format;
        } catch (error) {
          invalidAudio = error;
        }
      }
      if (!audio && !playableVideo.length && invalidAudio) throw invalidAudio;
    }
    if (audio) {
      hls = audio.protocol === "hls" ? true : undefined;
      audioOnly = playableVideo.length === 0 ? true : undefined;
    } else if (candidates.length) {
      source = pickForChoice(candidates, choice).url;
    }
    if (candidates.length) videoQualities = buildQualityLabels(candidates, false);
  }

  if (hasOriginHeaders && new URL(source).origin !== new URL(fallbackUrl).origin) {
    const stripped = new Headers(headers);
    stripCrossOriginHeaders(stripped);
    headers = Object.fromEntries(stripped.entries());
  }

  const omitInBand =
    hasInBandSubtitles && source === fallbackUrl && !input.allowExternalSubtitlesOnMaster;
  const subtitles = omitInBand
    ? []
    : formatSubtitles(input.subtitles ?? delivery?.subtitles, input.subtitleLanguage);
  const preview: PreviewInput | undefined = endless
    ? undefined
    : (input.preview ??
      previewFromStoryboard(delivery?.previews, metadata.duration) ??
      (hls && source === fallbackUrl
        ? hlsPreview(input.manifest?.url ?? source, input.manifest?.text)
        : undefined));

  logMediaDiagnostic("resolved", input.playbackId, {
    extractor: input.extractor,
    forwardedHeaders: mediaHeaders(headers),
    streams: [{ protocol: hls ? "hls" : "progressive", ...mediaAddress(source) }],
  });

  return {
    source,
    publicNetwork: true,
    ...(hls ? { hls: true } : {}),
    ...(preview ? { preview } : {}),
    ...(hlsMaxHeight ? { hlsMaxHeight } : {}),
    ...(videoQualities ? { videoQualities } : {}),
    ...(audioOnly ? { audioOnly: true } : {}),
    ...(subtitles.length ? { subtitles } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
}

export function resolveVideoDelivery(
  direct: VideoDeliveryResult,
  options: VideoDeliveryOptions = {},
): WebMediaSource {
  const extractor = direct.delivery?.source ?? "video-delivery";
  return buildKitWebMedia({
    extractor,
    url: direct.url,
    delivery: direct.delivery,
    manifest: direct.manifest,
    headers: direct.headers,
    metadata: { endless: false, ...direct.metadata },
    subtitles: direct.subtitles.map((track) => ({
      url: track.source,
      label: track.title,
      language: track.language,
    })),
    preview: direct.preview,
    ...options,
    // Movies123 subtitles live in Ployan/VidNest JSON outside the HLS master playlist.
    allowExternalSubtitlesOnMaster: extractor === "movies123",
  });
}
