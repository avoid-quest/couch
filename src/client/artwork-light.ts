import { ApiError, apiFetch, type ApiCredentials } from "./api/client";

/**
 * Ambient light from artwork (docs/design.md, Principles): two colours read from a 16×16 copy of the picture, then
 * dimmed so the ink over them keeps 7:1. Core fetches the picture for the read (src/server/artwork.ts), since most
 * artwork hosts don't let a page read theirs; artwork it can't read gives no light, and the picture on screen is
 * never touched.
 */
export type Rgb = readonly [number, number, number];
/**
 * `a` and `b` light the picture (the backlight and the haze); `room` and `deep` paint the room it stands in (the
 * Stage, the player's Now playing) and `tone` tints the now-playing bar's glass.
 */
export type Light = { key: string; a: Rgb; b: Rgb; room: Rgb; deep: Rgb; tone: Rgb };
/** What a read learns of a picture: its light, if it has colour, and whether its edges are see-through (a logo). */
export type Art = { light: Light | null; clear: boolean };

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

/**
 * How bright each colour may be. The first is a backlight that hugs the artwork and is gone a few rem out; at its
 * brightest white ink keeps 7:1 over it (1.05 / 7 − 0.05 = 0.1). The second is a wide haze that may lie under any
 * text, so it stays dark enough for muted ink (#a3a3a3) to keep 7:1 too (0.416 / 7 − 0.05 = 0.0094), with room for
 * the backlight's last trace where text comes near the artwork.
 */
export const peak = 0.07,
  haze = 0.004;
/**
 * The room may lie under any text, so muted ink (#bdbdbd, luminance .509) keeps 7:1 over its brightest colour
 * (.559 / 7 − .05 = .03), with room to spare; its second colour is deeper still. The bar's tone is mixed into glass
 * over a dimmed backdrop, and the bar's ink is checked over white behind it (docs/design.md, Glass).
 */
export const roomPeak = 0.022,
  deepPeak = 0.01,
  tonePeak = 0.03;

/**
 * The two colours of a picture's pixels (RGBA, as getImageData gives them): the strongest hue, by how vivid its pixels
 * are, and the strongest hue at least 60° from it (else the first again). Near-black, near-white and transparent
 * pixels carry no light; a picture of only those gives none, and one under a tenth coloured lights in its grey.
 */
function pickLight(pixels: ArrayLike<number>): [Rgb, Rgb] | null {
  const bins = Array.from({ length: 12 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  let grey = { weight: 0, r: 0, g: 0, b: 0 },
    coloured = 0;
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const r = pixels[index]!,
      g = pixels[index + 1]!,
      b = pixels[index + 2]!,
      alpha = pixels[index + 3]!;
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      value = max / 255,
      chroma = (max - min) / 255;
    if (alpha < 128 || value < 0.08 || min > 240) continue;
    if (chroma < 0.08) {
      grey = { weight: grey.weight + 1, r: grey.r + r, g: grey.g + g, b: grey.b + b };
      continue;
    }
    const hue =
      max === r
        ? ((g - b) / (max - min) + 6) % 6
        : max === g
          ? (b - r) / (max - min) + 2
          : (r - g) / (max - min) + 4;
    const bin = bins[Math.floor(hue * 2) % 12]!,
      weight = chroma * value;
    coloured++;
    bin.weight += weight;
    bin.r += r * weight;
    bin.g += g * weight;
    bin.b += b * weight;
  }
  const mean = (bin: { weight: number; r: number; g: number; b: number }): Rgb => [
    bin.r / bin.weight,
    bin.g / bin.weight,
    bin.b / bin.weight,
  ];
  const ranked = bins
    .map((bin, index) => ({ bin, index }))
    .filter(({ bin }) => bin.weight > 0)
    .sort((x, y) => y.bin.weight - x.bin.weight);
  const first = ranked[0];
  // A picture with hardly any colour (a black-and-white photo, a white cover) lights in its own grey.
  if (!first || coloured < (coloured + grey.weight) * 0.1)
    return grey.weight ? [mean(grey), mean(grey)] : null;
  const apart = (index: number) =>
    Math.min(Math.abs(index - first.index), 12 - Math.abs(index - first.index)) >= 2;
  const second =
    ranked.find(({ bin, index }) => apart(index) && bin.weight >= first.bin.weight * 0.15) ?? first;
  return [mean(first.bin), mean(second.bin)];
}

/** Light from two picked colours: the first as the backlight, the second as the haze. */
export const lightFrom = (key: string, [a, b]: [Rgb, Rgb]): Light => ({
  key,
  a: atLuminance(a, peak),
  b: atLuminance(b, haze),
  room: atLuminance(a, roomPeak),
  deep: atLuminance(b, deepPeak),
  tone: atLuminance(a, tonePeak),
});

/** A picture whose edge is mostly see-through (a logo on nothing) stands without a shadow, which would outline its box. */
function clearEdges(pixels: ArrayLike<number>, side = 16) {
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

const size = 16;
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
 * The picture's light and edges: one read per address, apart from the shown image, so the picture on screen is never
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
        const pixels = context.getImageData(0, 0, size, size).data,
          picked = pickLight(pixels);
        return { light: picked && lightFrom(src, picked), clear: clearEdges(pixels, size) };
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
          const unread = { light: null, clear: false };
          cache.set(src, unread);
          return unread;
        },
      )
      .finally(() => pending.delete(src));
    pending.set(src, read);
  }
  return read;
}
