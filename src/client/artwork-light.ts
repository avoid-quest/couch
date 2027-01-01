import { ApiError, apiFetch, type ApiCredentials } from "./api/client";

/**
 * The light of a picture (docs/design.md, Light): a 16×16 copy of it, dimmed so that the quietest ink keeps 4.5:1 over
 * its brightest spot, softened and handed to the browser as a very small picture, which it stretches behind the page.
 * Core fetches the picture for the read (src/server/artwork.ts), since most artwork hosts don't let a page read theirs;
 * the picture on screen is never touched.
 */
/** The small copy's side, in pixels. */
const size = 16;
export type Rgb = readonly [number, number, number];
type Crop = { across: number; down: number };
/** What a read learns of a picture. */
export type Art = {
  /** A small picture to stretch behind the page, as a data: URL. None where there is nothing to see. */
  light: string | null;
  /** How bright it is, 0 to 1, where a title lies over it (the lower left) and where the header does. */
  glare: { title: number; top: number };
  /** How much larger it must be, each way, for the black bars in it to fall outside its frame, as around a film. */
  crop: Crop;
  /** Whether its edges are see-through (a logo). */
  clear: boolean;
};

const linear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
// Rounded down, so a colour never ends brighter than asked.
const encoded = (value: number) =>
  Math.floor(
    255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055) + 1e-9,
  );
/** WCAG relative luminance. */
export const luminance = ([r, g, b]: Rgb) =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
/** WCAG contrast ratio between two colours. */
export const contrast = (one: Rgb, two: Rgb) => {
  const [high, low] = [luminance(one), luminance(two)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
};

/**
 * The colour at a luminance: its hue and saturation kept, its light scaled in linear light (so it reads as the same
 * colour, dimmer). A colour that can't reach it (a deep blue) stays as bright as it can.
 */
function atLuminance(colour: Rgb, target: number): Rgb {
  const channels = colour.map(linear),
    current = luminance(colour);
  if (current <= 0) return [0, 0, 0];
  const scale = Math.min(target / current, 1 / Math.max(...channels));
  return channels.map((value) => encoded(Math.min(1, value * scale))) as unknown as Rgb;
}

/** The page's own ground, which the light is mixed into. */
const ground: Rgb = [8, 8, 7];
/** The quietest ink (#a19d97) keeps 4.5:1 over the light at its brightest: (.336 + .05) / 4.5 − .05. */
export const lightPeak = 0.0355;
const strength = 0.46,
  colourfulness = 1.45;

/** A picture's pixels as light: more colour, less of it, and never brighter than `lightPeak`. */
export function dimmed(pixels: ArrayLike<number>): Rgb[] {
  const light: Rgb[] = [];
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const alpha = pixels[index + 3]! / 255;
    const own: Rgb = [pixels[index]!, pixels[index + 1]!, pixels[index + 2]!];
    const grey = 0.2126 * own[0] + 0.7152 * own[1] + 0.0722 * own[2];
    const mixed = own.map((value, channel) => {
      const vivid = Math.min(255, Math.max(0, grey + (value - grey) * colourfulness));
      const share = strength * alpha;
      return Math.round(vivid * share + ground[channel]! * (1 - share));
    }) as unknown as Rgb;
    light.push(luminance(mixed) > lightPeak ? atLuminance(mixed, lightPeak) : mixed);
  }
  return light;
}

/** Neighbours run into each other twice, so that no spot of the small copy shows once it is as large as a window. */
function softened(light: Rgb[], side: number): Rgb[] {
  const at = (x: number, y: number) =>
    light[Math.min(side - 1, Math.max(0, y)) * side + Math.min(side - 1, Math.max(0, x))]!;
  return light.map((_, index) => {
    const x = index % side,
      y = Math.floor(index / side);
    const sum = [0, 0, 0];
    for (let down = -1; down <= 1; down++)
      for (let across = -1; across <= 1; across++) {
        const share = (2 - Math.abs(down)) * (2 - Math.abs(across));
        for (const channel of [0, 1, 2] as const)
          sum[channel]! += at(x + across, y + down)[channel] * share;
      }
    return sum.map((value) => value / 16) as unknown as Rgb;
  });
}

/** How bright a part of a picture is: its brighter spots, not one alone. */
function glareOf(pixels: ArrayLike<number>, rows: [from: number, to: number], columns: number) {
  const spots: number[] = [];
  for (let y = rows[0]; y < rows[1]; y++)
    for (let x = 0; x < columns; x++) {
      const index = (y * size + x) * 4;
      spots.push(luminance([pixels[index]!, pixels[index + 1]!, pixels[index + 2]!]));
    }
  return spots.sort((a, b) => a - b)[Math.floor(spots.length * 0.9)] ?? 0;
}

/** What black bars at both sides, or above and below, of a picture `wide` spots across and as many down ask for. */
export function cropOf(pixels: ArrayLike<number>, wide: number): Crop {
  const isDark = (x: number, y: number) =>
    [0, 1, 2].every((channel) => pixels[(y * wide + x) * 4 + channel]! < 20);
  const all = Array.from({ length: wide }, (_, index) => index);
  const barAt = (isBar: (line: number) => boolean) => all.findIndex((line) => !isBar(line));
  const between = (isBar: (line: number) => boolean) => {
    const bar = Math.min(
      barAt(isBar),
      barAt((line) => isBar(wide - 1 - line)),
    );
    // More than a quarter at either side is a dark picture, not one between bars.
    return bar <= 0 || bar > wide / 4 ? 1 : wide / (wide - 2 * bar - 1);
  };
  return {
    across: between((x) => all.every((y) => isDark(x, y))),
    down: between((y) => all.every((x) => isDark(x, y))),
  };
}

/** The shape of what is between a picture's bars, width over height. */
export const shapeWithin = (ratio: number, { across, down }: Crop) => (ratio * down) / across;

/** A picture whose edge is mostly see-through (a logo on nothing) stands without a shadow, which would outline its box. */
function clearEdges(pixels: ArrayLike<number>, side = size) {
  let edge = 0,
    clear = 0;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      if (x && y && x < side - 1 && y < side - 1) continue;
      edge++;
      if (pixels[(y * side + x) * 4 + 3]! < 128) clear++;
    }
  return clear > edge / 2;
}

function paint(pixels: ArrayLike<number>) {
  const light = softened(softened(dimmed(pixels), size), size);
  const small = document.createElement("canvas");
  small.width = small.height = size;
  const image = new ImageData(size, size);
  for (const [index, colour] of light.entries()) image.data.set([...colour, 255], index * 4);
  small.getContext("2d")?.putImageData(image, 0, 0);
  // Four times as large it is smooth between its spots, which the browser's own stretching isn't.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * 4;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(small, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL();
}
const cache = new Map<string, Art>();
/** What was already read of a picture, if it was. */
export const cachedArt = (src: string) => cache.get(src) ?? null;
const pending = new Map<string, Promise<Art | null>>();

// A browser has six connections to Core, and Core waits up to ten seconds for a picture's host. Without internet each
// picture on a page comes to that, so they take three of the six: sound and lists never wait behind them. One nobody
// shows any more when its turn comes isn't read: a page's pictures don't wait for those of the page before it.
const mostReads = 3;
let reads = 0;
const queued: { src: string; start: (go: boolean) => void }[] = [];
const throughCore = async (src: string, credentials: ApiCredentials) => {
  if (reads < mostReads) reads++;
  else if (!(await new Promise<boolean>((start) => queued.push({ src, start }))))
    throw new Error("Nobody shows this picture any more.");
  try {
    // Core may read two addresses, ten seconds each, and look the second one up in between.
    const response = await apiFetch(
      credentials,
      `/api/artwork?${new URLSearchParams({ url: src })}`,
      {},
      30_000,
    );
    return await response.blob();
  } finally {
    let next = queued.shift();
    for (; next && !held.has(next.src); next = queued.shift()) next.start(false);
    if (next) next.start(true);
    else reads--;
  }
};

/** The picture's bytes: through Core, which reads hosts that don't allow a page to (CORS); a blob: is the page's own. */
const picture = async (src: string, credentials: ApiCredentials | null | undefined) =>
  src.startsWith("blob:") || !credentials
    ? (await fetch(src, { referrerPolicy: "no-referrer" })).blob()
    : throughCore(src, credentials);

// Pictures read through Core, by address, as object URLs, for a host that refused the browser its picture (RaiPlay's
// CDN refuses some phones). Kept while the page lives; past 64, the oldest no artwork shows is let go.
const pictures = new Map<string, string>();
const reading = new Map<string, Promise<string>>();
const held = new Map<string, number>();
const trim = () => {
  for (const [old, oldUrl] of pictures) {
    if (pictures.size <= 64) break;
    if (held.has(old)) continue;
    pictures.delete(old);
    URL.revokeObjectURL(oldUrl);
  }
};
/**
 * Reads a picture through Core. It is held from the read until its caller lets it go (`release`), so no other read
 * trims it first; one let go of before its turn isn't read.
 */
export const readPicture = (src: string, credentials: ApiCredentials) => {
  const release = holdPicture(src);
  const kept = pictures.get(src);
  let url = kept ? Promise.resolve(kept) : reading.get(src);
  if (!url) {
    url = picture(src, credentials)
      .then((bytes) => {
        const url = URL.createObjectURL(bytes);
        pictures.set(src, url);
        trim();
        return url;
      })
      .finally(() => reading.delete(src));
    reading.set(src, url);
  }
  return { url, release };
};

/** Keeps a picture read through Core, or its turn to be, while an artwork shows it; the returned function lets it go. */
export const holdPicture = (src: string) => {
  held.set(src, (held.get(src) ?? 0) + 1);
  return () => {
    const count = (held.get(src) ?? 1) - 1;
    if (count) held.set(src, count);
    else held.delete(src);
    trim();
  };
};

/** The object URL of a picture already read through Core. */
export const pictureRead = (src: string) => pictures.get(src);

/**
 * The picture's light, glare and edges: one read per address, apart from the shown image, so the picture on screen is never
 * changed or broken by it. A picture's answer is kept, light or none, and so is Core's that it never reads its kind
 * (415); a read that failed (Core unreachable, a host that timed out) isn't, so the next time the artwork shows it is
 * read again. The caller holds the picture meanwhile.
 */
export function readArt(src: string, credentials?: ApiCredentials | null): Promise<Art | null> {
  if (cache.has(src)) return Promise.resolve(cache.get(src)!);
  let read = pending.get(src);
  if (!read) {
    read = (async () => {
      const bitmap = await createImageBitmap(await picture(src, credentials));
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return null;
        context.drawImage(bitmap, 0, 0, size, size);
        const { data } = context.getImageData(0, 0, size, size);
        // Bars are narrower than a spot of the small copy.
        const wide = 64;
        canvas.width = canvas.height = wide;
        context.drawImage(bitmap, 0, 0, wide, wide);
        const crop = cropOf(context.getImageData(0, 0, wide, wide).data, wide);
        return {
          light: paint(data),
          glare: { title: glareOf(data, [5, 16], 9), top: glareOf(data, [0, 3], 16) },
          crop,
          clear: clearEdges(data),
        };
      } finally {
        bitmap.close();
      }
    })()
      .then(
        (art) => {
          if (art) cache.set(src, art);
          return art;
        },
        (error) => {
          if (!(error instanceof ApiError) || error.status !== 415) return null;
          const unread = {
            light: null,
            glare: { title: 1, top: 1 },
            crop: { across: 1, down: 1 },
            clear: false,
          };
          cache.set(src, unread);
          return unread;
        },
      )
      .finally(() => pending.delete(src));
    pending.set(src, read);
  }
  return read;
}
