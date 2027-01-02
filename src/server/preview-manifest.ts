import {
  parsePreviewVtt as readCues,
  type PreviewCue,
  type PreviewStoryboard,
} from "@avoid.quest/sources";

import {
  hlsImageTrack,
  hlsPreviewVod,
  parseHlsImages,
  previewManifestLimit,
  type HlsPreviewManifest,
} from "./hls-preview";
import { boundedBytes, guideUrl } from "./iptv-feeds";
import { orAborted } from "./or-aborted";
import type { PreviewSource } from "./playback-preview";
import { publicFetch } from "./public-network";

export type PreviewManifest =
  | { kind: "vtt"; url: string; metadata?: never }
  | HlsPreviewManifest;
export type PreviewInput = PreviewSource | PreviewManifest;
export { previewManifestLimit };

export function vttPreview(
  value: unknown,
  base?: string
): PreviewManifest | undefined {
  try {
    return { kind: "vtt", url: guideUrl(value, base) };
  } catch {}
}

const MAX_PREVIEW_IMAGES = 128;
const MAX_PREVIEW_CUES = 4000;
const MAX_PREVIEW_DURATION = 86400;
const MAX_PREVIEW_PIXELS = 4_000_000;
const positiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const isOffset = (value: unknown): value is number =>
  value === 0 || positiveInt(value);

function previewExpiry(url: URL): number | undefined {
  const raw = url.searchParams.get("expire");
  if (raw === null) return undefined;
  return /^\d+$/u.test(raw) && Number.isSafeInteger(Number(raw) * 1000)
    ? Number(raw) * 1000
    : Number.NaN;
}

function pictureUrl(link: string): URL | undefined {
  try {
    return new URL(guideUrl(link));
  } catch {}
}

function gridPreview(
  storyboard: Extract<PreviewStoryboard, { kind: "grid" }>,
  now: number
): PreviewSource | undefined {
  const { width, height, columns, rows, intervalSec, count } = storyboard;
  const cells = columns * rows;
  const frames = count ?? cells;
  const isSheet =
    [width, height, columns, rows, frames].every(positiveInt) &&
    width <= 1024 &&
    height <= 1024 &&
    frames <= cells &&
    cells <= MAX_PREVIEW_CUES &&
    width * columns <= 8192 &&
    height * rows <= 8192 &&
    width * height * cells <= MAX_PREVIEW_PIXELS;
  const isTimed = intervalSec > 0 && intervalSec <= MAX_PREVIEW_DURATION;
  const url = isSheet && isTimed ? pictureUrl(storyboard.url) : undefined;
  if (!url) return;
  const expiresAt = previewExpiry(url);
  if (expiresAt !== undefined && !(expiresAt > now)) return;
  return {
    images: [url.href],
    metadata: {
      kind: "grid",
      width,
      height,
      columns,
      rows,
      intervalSec,
      count: frames,
      url: "0",
    },
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

const isInOrder = ({ startSec, endSec }: PreviewCue, after: number) =>
  Number.isFinite(startSec) &&
  Number.isFinite(endSec) &&
  startSec >= after &&
  endSec > startSec &&
  endSec <= MAX_PREVIEW_DURATION;

const isInPicture = ({ x, y, width, height }: PreviewCue) =>
  (x === undefined && y === undefined) ||
  (isOffset(x) &&
    isOffset(y) &&
    positiveInt(width) &&
    positiveInt(height) &&
    x + width <= 8192 &&
    y + height <= 8192 &&
    width * height <= MAX_PREVIEW_PIXELS);

function cuesPreview(
  given: readonly PreviewCue[],
  now: number
): PreviewSource | undefined {
  if (!given.length || given.length > MAX_PREVIEW_CUES) return;
  const images: string[] = [];
  const cues: PreviewCue[] = [];
  let expiresAt = Infinity;
  for (const cue of given) {
    const url =
      isInOrder(cue, cues.at(-1)?.endSec ?? 0) && isInPicture(cue)
        ? pictureUrl(cue.url)
        : undefined;
    if (!url) return;
    let image = images.indexOf(url.href);
    if (image < 0) {
      const expiry = previewExpiry(url) ?? Infinity;
      if (images.length >= MAX_PREVIEW_IMAGES || Number.isNaN(expiry)) return;
      expiresAt = Math.min(expiresAt, expiry);
      image = images.push(url.href) - 1;
    }
    cues.push({ ...cue, url: `${image}` });
  }
  if (expiresAt <= now) return;
  return {
    images,
    metadata: { kind: "cues", cues },
    ...(expiresAt === Infinity ? {} : { expiresAt }),
  };
}

export function previewFromStoryboard(
  storyboard: PreviewStoryboard | undefined,
  now = Date.now()
): PreviewSource | undefined {
  if (!storyboard) return;
  return storyboard.kind === "grid"
    ? gridPreview(storyboard, now)
    : cuesPreview(storyboard.cues, now);
}

export function parsePreviewVtt(
  text: string,
  base: string
): PreviewSource | undefined {
  return previewFromStoryboard(
    readCues(text, base, { maxBytes: previewManifestLimit })
  );
}

export function createPreviewResolver(fetcher: typeof fetch = publicFetch) {
  const completed = new WeakMap<
    PreviewManifest,
    { result: PreviewSource | undefined; expiresAt: number }
  >();
  const pending = new WeakMap<
    PreviewManifest,
    {
      promise: Promise<PreviewSource | undefined>;
      controller: AbortController;
      readers: number;
    }
  >();
  let running = 0;
  const load = async (source: PreviewManifest, cancellation: AbortSignal) => {
    if (running >= 4) throw new Error("Preview manifests are busy.");
    running++;
    try {
      const signal = AbortSignal.any([cancellation, AbortSignal.timeout(5000)]);
      let remaining = previewManifestLimit,
        redirects = 0;
      const read = async (
        url: string,
        text?: string
      ): Promise<{ url: string; text: string } | undefined> => {
        if (text !== undefined) {
          remaining -= Buffer.byteLength(text);
          if (remaining < 0)
            throw new Error("Preview manifests exceed their size limit.");
          return { url, text };
        }
        signal.throwIfAborted();
        const response = await fetcher(url, {
          signal,
          redirect: "manual",
          credentials: "omit",
          headers: {
            "user-agent": "Couch",
            accept:
              source.kind === "vtt"
                ? "text/vtt"
                : "application/vnd.apple.mpegurl",
          },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          if (++redirects > 3)
            throw new Error("Preview manifests redirected too often.");
          return read(
            guideUrl(response.headers.get("location"), response.url || url)
          );
        }
        if (!response.ok) {
          await response.body?.cancel();
          if ([404, 410].includes(response.status)) return;
          throw new Error("Preview manifest is unavailable.");
        }
        const bytes = await boundedBytes(response, remaining, signal);
        remaining -= bytes.byteLength;
        return {
          url: response.url || url,
          text: new TextDecoder().decode(bytes),
        };
      };
      const root = await read(
        source.url,
        source.kind === "hls" ? source.text : undefined
      );
      if (!root) return;
      if (source.kind === "vtt") return parsePreviewVtt(root.text, root.url);
      const track = hlsImageTrack(root.text, root.url);
      if (!track) return;
      const media = await read(
        source.media?.url ?? track.media,
        source.media?.text
      );
      if (!media || !hlsPreviewVod(media.text)) return;
      const images = await read(track.image.url);
      return images
        ? parseHlsImages(images.text, { ...track.image, url: images.url })
        : undefined;
    } finally {
      running--;
    }
  };
  return async (
    source: PreviewInput | undefined,
    signal: AbortSignal
  ): Promise<PreviewSource | undefined> => {
    signal.throwIfAborted();
    if (!source || source.metadata) return source;
    const kept = completed.get(source);
    if (kept && kept.expiresAt > Date.now()) return kept.result;
    let work = pending.get(source);
    if (!work) {
      const controller = new AbortController();
      const promise = load(source, controller.signal)
        .then((result) => {
          controller.signal.throwIfAborted();
          completed.set(source, {
            result,
            expiresAt: result ? Infinity : Date.now() + 30_000,
          });
          return result;
        })
        .finally(() => {
          if (pending.get(source)?.controller === controller)
            pending.delete(source);
        });
      work = { promise, controller, readers: 0 };
      pending.set(source, work);
    }
    work.readers++;
    try {
      return await orAborted(work.promise, signal);
    } finally {
      if (--work.readers === 0 && pending.get(source) === work) {
        pending.delete(source);
        work.controller.abort();
      }
    }
  };
}
