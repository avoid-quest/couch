// @effect-diagnostics globalDate:off -- Core module in plain Node code, outside the Effect runtime.
import { parsePreviewVtt as readCues, type PreviewStoryboard } from "@avoid.quest/sources";
import type { PreviewSource } from "./playback-preview";
import { boundedBytes, guideUrl } from "./iptv-feeds";
import { publicFetch } from "./public-network";
import {
  hlsImageTrack,
  hlsPreviewVod,
  parseHlsImages,
  type HlsPreviewManifest,
} from "./hls-preview";

export type PreviewManifest = { kind: "vtt"; url: string; metadata?: never } | HlsPreviewManifest;
export type PreviewInput = PreviewSource | PreviewManifest;
export const previewManifestLimit = 512 * 1024;

export function vttPreview(value: unknown, base?: string): PreviewManifest | undefined {
  try {
    return { kind: "vtt", url: guideUrl(value, base) };
  } catch {
    return;
  }
}

const MAX_PREVIEW_IMAGES = 128;
const MAX_PREVIEW_CUES = 4000;
const MAX_PREVIEW_DURATION = 86400;
const MAX_PREVIEW_PIXELS = 4_000_000;
const positiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function previewExpiry(url: URL): number | undefined {
  const raw = url.searchParams.get("expire");
  if (raw === null) return undefined;
  return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw) * 1000) ? Number(raw) * 1000 : NaN;
}

// Mirror Couch's playback-preview raster and cue bounds so optional storyboards stay safe.
export function previewFromStoryboard(
  storyboard: PreviewStoryboard | undefined,
  durationSec?: number,
  now = Date.now(),
): PreviewSource | undefined {
  if (!storyboard) return undefined;
  if (storyboard.kind === "grid") {
    const { width, height, columns, rows, intervalSec, count } = storyboard;
    const cells = columns * rows;
    const frames = count ?? cells;
    if (
      !positiveInt(width) ||
      width > 1024 ||
      !positiveInt(height) ||
      height > 1024 ||
      !positiveInt(columns) ||
      !positiveInt(rows) ||
      !Number.isFinite(intervalSec) ||
      intervalSec <= 0 ||
      intervalSec > MAX_PREVIEW_DURATION ||
      cells > MAX_PREVIEW_CUES ||
      width * columns > 8192 ||
      height * rows > 8192 ||
      width * height * cells > MAX_PREVIEW_PIXELS ||
      !positiveInt(frames) ||
      frames > cells
    )
      return undefined;
    let url: URL;
    try {
      url = new URL(guideUrl(storyboard.url));
    } catch {
      return undefined;
    }
    const expiresAt = previewExpiry(url);
    if (Number.isNaN(expiresAt) || (expiresAt !== undefined && expiresAt <= now)) return undefined;
    const span = frames * intervalSec;
    const duration =
      typeof durationSec === "number" &&
      Number.isFinite(durationSec) &&
      durationSec > 0 &&
      durationSec <= MAX_PREVIEW_DURATION
        ? Math.min(durationSec, span)
        : Math.min(MAX_PREVIEW_DURATION, span);
    const images = [url.href];
    return {
      images,
      metadata: {
        kind: "grid",
        width,
        height,
        columns,
        rows,
        interval: intervalSec,
        duration,
        frames,
        images: images.length,
      },
      ...(expiresAt === undefined ? {} : { expiresAt }),
    };
  }
  if (!storyboard.cues.length || storyboard.cues.length > MAX_PREVIEW_CUES) return undefined;
  const images: string[] = [];
  const cues: Array<{
    image: number;
    startTime: number;
    endTime: number;
    width?: number;
    height?: number;
    coords?: { x: number; y: number };
  }> = [];
  let expiresAt: number | undefined;
  for (const cue of storyboard.cues) {
    if (
      !Number.isFinite(cue.startSec) ||
      !Number.isFinite(cue.endSec) ||
      cue.startSec < (cues.at(-1)?.endTime ?? 0) ||
      cue.endSec <= cue.startSec ||
      cue.endSec > MAX_PREVIEW_DURATION
    )
      return undefined;
    let url: URL;
    try {
      url = new URL(guideUrl(cue.url));
    } catch {
      return undefined;
    }
    let image = images.indexOf(url.href);
    if (image < 0) {
      if (images.length >= MAX_PREVIEW_IMAGES) return undefined;
      const expiry = previewExpiry(url);
      if (Number.isNaN(expiry)) return undefined;
      if (expiry !== undefined) expiresAt = Math.min(expiresAt ?? Infinity, expiry);
      image = images.push(url.href) - 1;
    }
    if (cue.x !== undefined || cue.y !== undefined) {
      if (
        !Number.isSafeInteger(cue.x) ||
        !Number.isSafeInteger(cue.y) ||
        cue.x! < 0 ||
        cue.y! < 0 ||
        !positiveInt(cue.width) ||
        !positiveInt(cue.height) ||
        cue.x! + cue.width > 8192 ||
        cue.y! + cue.height > 8192 ||
        cue.width * cue.height > MAX_PREVIEW_PIXELS
      )
        return undefined;
    }
    cues.push({
      image,
      startTime: cue.startSec,
      endTime: cue.endSec,
      ...(cue.width !== undefined ? { width: cue.width } : {}),
      ...(cue.height !== undefined ? { height: cue.height } : {}),
      ...(cue.x !== undefined && cue.y !== undefined ? { coords: { x: cue.x, y: cue.y } } : {}),
    });
  }
  if (expiresAt !== undefined && expiresAt <= now) return undefined;
  return {
    images,
    metadata: { kind: "cues", cues, images: images.length, duration: cues.at(-1)!.endTime },
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

export function parsePreviewVtt(text: string, base: string): PreviewSource | undefined {
  return previewFromStoryboard(readCues(text, base, { maxBytes: previewManifestLimit }));
}

// Successful metadata belongs to this resolved source, never a URL shared
// across playbacks. Concurrent controllers share work; the last leaving cancels.
export function createPreviewResolver(fetcher: typeof fetch = publicFetch) {
  const completed = new WeakMap<
    PreviewManifest,
    { result: PreviewSource | undefined; expiresAt: number }
  >();
  const pending = new WeakMap<
    PreviewManifest,
    { promise: Promise<PreviewSource | undefined>; controller: AbortController; readers: number }
  >();
  let running = 0;
  const load = async (source: PreviewManifest, cancellation: AbortSignal) => {
    if (running >= 4) throw new Error("Preview manifests are busy.");
    running++;
    try {
      const signal = AbortSignal.any([cancellation, AbortSignal.timeout(5000)]);
      // At most master + one A/V playlist + one declared image playlist. Their
      // reused/downloaded bodies share 512 KiB and three redirects (six requests).
      let remaining = previewManifestLimit,
        redirects = 0;
      const read = async (
        url: string,
        text?: string,
      ): Promise<{ url: string; text: string } | undefined> => {
        if (text !== undefined) {
          remaining -= Buffer.byteLength(text);
          if (remaining < 0) throw new Error("Preview manifests exceed their size limit.");
          return { url, text };
        }
        for (;;) {
          signal.throwIfAborted();
          const response = await fetcher(url, {
            signal,
            redirect: "manual",
            credentials: "omit",
            headers: {
              "user-agent": "Couch",
              accept: source.kind === "vtt" ? "text/vtt" : "application/vnd.apple.mpegurl",
            },
          });
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            await response.body?.cancel();
            if (++redirects > 3) throw new Error("Preview manifests redirected too often.");
            url = guideUrl(response.headers.get("location"), response.url || url);
            continue;
          }
          if (!response.ok) {
            await response.body?.cancel();
            if ([404, 410].includes(response.status)) return;
            throw new Error("Preview manifest is unavailable.");
          }
          const bytes = await boundedBytes(response, remaining, signal);
          remaining -= bytes.byteLength;
          return { url: response.url || url, text: new TextDecoder().decode(bytes) };
        }
      };
      const root = await read(source.url, source.kind === "hls" ? source.text : undefined);
      if (!root) return;
      if (source.kind === "vtt") return parsePreviewVtt(root.text, root.url);
      const track = hlsImageTrack(root.text, root.url);
      if (!track) return;
      const media = await read(source.media?.url ?? track.media, source.media?.text);
      if (!media || !hlsPreviewVod(media.text)) return;
      const images = await read(track.image.url);
      return images ? parseHlsImages(images.text, { ...track.image, url: images.url }) : undefined;
    } finally {
      running--;
    }
  };
  return async (
    source: PreviewInput | undefined,
    signal: AbortSignal,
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
          completed.set(source, { result, expiresAt: result ? Infinity : Date.now() + 30_000 });
          return result;
        })
        .finally(() => {
          if (pending.get(source)?.controller === controller) pending.delete(source);
        });
      work = { promise, controller, readers: 0 };
      pending.set(source, work);
    }
    work.readers++;
    let abort!: () => void;
    try {
      return await new Promise((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        work.promise.then(resolve, reject);
      });
    } finally {
      signal.removeEventListener("abort", abort);
      if (--work.readers === 0 && pending.get(source) === work) {
        pending.delete(source);
        work.controller.abort();
      }
    }
  };
}
