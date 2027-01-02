import {
  dedupeSubtitleTitles,
  hasHlsDrm,
  sanitizeMediaHeaders,
} from "@avoid.quest/media/hls";
import type { MediaDelivery, SourceItem } from "@avoid.quest/sources";
import { Twitch } from "@avoid.quest/sources/twitch";
import { YouTubeDirect } from "@avoid.quest/sources/youtube-direct";
import { Result } from "effect";

import type { CollectionLink } from "../shared/media";
import type { ExternalSubtitle, VideoQuality } from "../shared/protocol";
import { hlsPreview } from "./hls-preview";
import {
  logMediaDiagnostic,
  mediaAddress,
  mediaHeaders,
} from "./media-diagnostics";
import { ExtractionError, UnavailableError } from "./media-errors";
import {
  mediaUrl,
  normalizeQuality,
  selectFile,
  selectHls,
} from "./media-selection";
import { previewFromStoryboard, type PreviewInput } from "./preview-manifest";
import { stripCrossOriginHeaders } from "./public-network";
import { runtime } from "./runtime";
import type { SelectedChannels } from "./source-preparation";
import { sourceSubtitle } from "./subtitles";
import type { VideoDeliveryResult } from "./video-delivery";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";

export type VideoDeliveryOptions = {
  quality?: VideoQuality;
  subtitleLanguage?: string;
  playbackId?: string;
  output?: SelectedChannels;
};

type SubtitleInput = {
  url: string;
  label?: string;
  language?: string;
  mimeType?: string;
};

const MAX_SUBTITLES = 16;
const cleanText = (value: unknown, limit = 200) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/gu, " ")
        .trim()
        .slice(0, limit) || undefined
    : undefined;

export function rejectHlsDrm(text: string): void {
  if (hasHlsDrm(text))
    throw new UnavailableError(
      "This is copy-protected, so Couch can't play it."
    );
}

function cleanCreator(
  creator: CollectionLink | undefined
): CollectionLink | undefined {
  const title = cleanText(creator?.title, 200);
  if (!creator || !title) return undefined;
  try {
    return { title, url: mediaUrl(creator.url) };
  } catch {
    return undefined;
  }
}

export function sanitizeMetadata(
  input: WebMediaMetadata | undefined
): WebMediaMetadata {
  if (!input) return {};
  const metadata: WebMediaMetadata = {};
  const creator = cleanCreator(input.creator);
  if (creator) metadata.creator = creator;
  const title = cleanText(input.title, 200);
  if (title) metadata.title = title;
  if (typeof input.thumbnail === "string") {
    try {
      metadata.thumbnail = mediaUrl(input.thumbnail);
      if (input.images && input.images.length > 1)
        metadata.images = input.images;
    } catch {}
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
  overrides: WebMediaMetadata = {}
): WebMediaMetadata {
  return sanitizeMetadata({
    title: item?.title,
    thumbnail: item?.images?.[0]?.url,
    images: item?.images,
    duration: item?.durationSec,
    endless: item?.live,
    creator: item?.creator?.url
      ? { title: item.creator.name, url: item.creator.url }
      : undefined,
    ...overrides,
  });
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

function formatSubtitles(
  tracks: readonly SubtitleInput[] | undefined,
  preferredLanguage = "",
  originalLanguage = ""
): ExternalSubtitle[] {
  if (!tracks?.length) return [];
  const preferred = [preferredLanguage, originalLanguage].map((language) =>
    language.trim().toLowerCase().slice(0, 2)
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
    const title =
      cleanText(entry.label, 100) ??
      (language ? languageName(language) : "Subtitles");
    const rank = preferred.findIndex(
      (prefix) => !!prefix && language?.toLowerCase().startsWith(prefix)
    );
    accepted.push({
      match: rank < 0 ? 2 : rank,
      track: {
        source: sourceSubtitle(url.href),
        title,
        ...(language ? { language } : {}),
      },
    });
  }
  const ordered = accepted
    .toSorted((a, b) => a.match - b.match)
    .slice(0, MAX_SUBTITLES)
    .map((row) => row.track);
  return dedupeSubtitleTitles(ordered);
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

function hasCrossOriginRestrictedHeaders(
  headers: Record<string, string>
): boolean {
  const original = new Headers(headers);
  const sanitized = new Headers(headers);
  stripCrossOriginHeaders(sanitized);
  for (const [name, value] of original.entries()) {
    if (sanitized.get(name) !== value) return true;
  }
  return false;
}

function chaptersOf(
  delivery: MediaDelivery | undefined
): WebMediaSource["chapters"] {
  if (!delivery) return;
  const { source, url, chapters } = delivery;
  const site = [YouTubeDirect, Twitch].find(({ id }) => id === source);
  return (
    chapters ??
    (site &&
      ((signal) => runtime.runPromise(site.getChapters(url), { signal })))
  );
}

function headersOf({ delivery, headers }: BuildKitMediaInput) {
  const sanitized = sanitizeMediaHeaders({
    ...delivery?.primary?.requiredHeaders,
    ...headers,
  });
  return Result.isSuccess(sanitized) ? { ...sanitized.success } : {};
}

function headersFor(
  source: string,
  given: string,
  headers: Record<string, string>
) {
  if (new URL(source).origin === new URL(given).origin) return headers;
  const stripped = new Headers(headers);
  stripCrossOriginHeaders(stripped);
  return Object.fromEntries(stripped.entries());
}

const metadataOf = ({ delivery, metadata }: BuildKitMediaInput) =>
  sanitizeMetadata({
    ...metadata,
    ...(metadata?.endless === undefined && delivery?.live !== undefined
      ? { endless: delivery.live }
      : {}),
    ...(metadata?.title === undefined && delivery?.title
      ? { title: delivery.title }
      : {}),
  });

const isPlaylist = (
  { delivery, manifest }: BuildKitMediaInput,
  given: string
) =>
  delivery?.primary?.protocol === "hls" ||
  !!manifest ||
  /\.m3u8(?:[?#]|$)/iu.test(given);

function subtitlesOf(input: BuildKitMediaInput, hasOwn: boolean) {
  if (hasOwn && !input.allowExternalSubtitlesOnMaster) return [];
  return formatSubtitles(
    input.subtitles ?? input.delivery?.subtitles,
    input.subtitleLanguage
  );
}

const previewOf = (
  { delivery, manifest, preview }: BuildKitMediaInput,
  playlist: string | undefined
): PreviewInput | undefined =>
  preview ??
  previewFromStoryboard(delivery?.previews) ??
  (playlist
    ? hlsPreview(manifest?.url ?? playlist, manifest?.text)
    : undefined);

export function buildKitWebMedia(input: BuildKitMediaInput): WebMediaSource {
  const choice = normalizeQuality(input.quality);
  const { delivery, manifest } = input;
  const primary = delivery?.primary;
  const given = mediaUrl(primary?.url ?? input.url);
  if (primary?.protocol === "dash")
    throw new ExtractionError("Couch can't play from this website yet.");
  if (manifest) rejectHlsDrm(manifest.text);

  const metadata = metadataOf(input);
  const allHeaders = headersOf(input);
  const hasOriginHeaders = hasCrossOriginRestrictedHeaders(allHeaders);
  const { hasSubtitles = false, ...playing } = isPlaylist(input, given)
    ? selectHls(given, input, choice, hasOriginHeaders)
    : selectFile(given, input, choice);
  const { source, hls } = playing;
  const headers = hasOriginHeaders
    ? headersFor(source, given, allHeaders)
    : allHeaders;
  const isWhole = source === given;
  const subtitles = subtitlesOf(input, hasSubtitles && isWhole);
  const { preview, chapters } = metadata.endless
    ? {}
    : {
        preview: previewOf(input, hls && isWhole ? source : undefined),
        chapters: chaptersOf(delivery),
      };

  logMediaDiagnostic("resolved", input.playbackId, {
    extractor: input.extractor,
    forwardedHeaders: mediaHeaders(headers),
    streams: [
      { protocol: hls ? "hls" : "progressive", ...mediaAddress(source) },
    ],
  });

  return {
    ...playing,
    publicNetwork: true,
    ...(preview ? { preview } : {}),
    ...(subtitles.length ? { subtitles } : {}),
    ...(chapters ? { chapters } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
}

export function resolveVideoDelivery(
  direct: VideoDeliveryResult,
  options: VideoDeliveryOptions = {}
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
    allowExternalSubtitlesOnMaster: extractor === "movies123",
  });
}
