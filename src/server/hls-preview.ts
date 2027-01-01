import {
  hlsImageTrack as parseImageTrack,
  hlsPreviewVod as isPreviewVod,
  parseHlsImages as parseImages,
  type HlsPreviewImageTrack,
} from "@avoid.quest/media/hls";
import type { PreviewSource } from "./playback-preview";
import { guideUrl } from "./iptv-feeds";
import { previewManifestLimit } from "./preview-manifest";

export type HlsPreviewManifest = {
  kind: "hls";
  url: string;
  text?: string;
  media?: { url: string; text?: string };
  metadata?: never;
};
// Read on use: preview-manifest.ts imports this module back.
const limits = () => ({ maxManifestBytes: previewManifestLimit });

// Image Media Playlist v0.4: one JPEG track near 160px from a master; no alternates or nested masters.
export const hlsImageTrack = (text: string, base: string) => parseImageTrack(text, base, limits());

// Reuse bytes already read for playback, or defer a known HLS master until a
// controller asks. Never retain unbounded manifest bodies on a resolved source.
export function hlsPreview(
  value: unknown,
  text?: string,
  media?: HlsPreviewManifest["media"],
): HlsPreviewManifest | undefined {
  try {
    const url = guideUrl(value);
    if (
      (text !== undefined && !hlsImageTrack(text, url)) ||
      Buffer.byteLength(text ?? "") + Buffer.byteLength(media?.text ?? "") > previewManifestLimit
    )
      return;
    return {
      kind: "hls",
      url,
      ...(text === undefined ? {} : { text }),
      ...(media ? { media: { ...media, url: guideUrl(media.url) } } : {}),
    };
  } catch {
    return;
  }
}

// A complete, zero-based VOD playlist: no sliding windows, edits or discontinuities.
export const hlsPreviewVod = (text: string) => isPreviewVod(text, limits());

export function parseHlsImages(
  text: string,
  track: HlsPreviewImageTrack,
): PreviewSource | undefined {
  const parsed = parseImages(text, track, limits());
  if (!parsed) return;
  const { images, cues, imageType, expiresAt } = parsed;
  return {
    metadata: {
      kind: "cues",
      cues: cues.map(({ image, startTime, endTime, coords, ...size }) => ({
        ...size,
        ...coords,
        url: `${image}`,
        startSec: startTime,
        endSec: endTime,
      })),
    },
    images: [...images],
    imageType,
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}
