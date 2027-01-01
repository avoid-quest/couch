import {
  hlsImageTrack as parseImageTrack,
  hlsPreviewVod as isPreviewVod,
  parseHlsImages as parseImages,
  type HlsPreviewImageTrack,
} from "@avoid.quest/media/hls";

import { guideUrl } from "./iptv-feeds";
import type { PreviewSource } from "./playback-preview";
import { previewManifestLimit } from "./preview-manifest";

export type HlsPreviewManifest = {
  kind: "hls";
  url: string;
  text?: string;
  media?: { url: string; text?: string };
  metadata?: never;
};
const limits = () => ({ maxManifestBytes: previewManifestLimit });

export const hlsImageTrack = (text: string, base: string) =>
  parseImageTrack(text, base, limits());

export function hlsPreview(
  value: unknown,
  text?: string,
  media?: HlsPreviewManifest["media"]
): HlsPreviewManifest | undefined {
  try {
    const url = guideUrl(value);
    if (
      (text !== undefined && !hlsImageTrack(text, url)) ||
      Buffer.byteLength(text ?? "") + Buffer.byteLength(media?.text ?? "") >
        previewManifestLimit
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

export const hlsPreviewVod = (text: string) => isPreviewVod(text, limits());

export function parseHlsImages(
  text: string,
  track: HlsPreviewImageTrack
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
