import { apiFetch, type ApiCredentials } from "./api/client";

/**
 * The player's tone from artwork (docs/design.md, Colour): one deep, flat colour read from a 16×16 copy of the picture.
 * Core fetches the picture for the read (src/server/artwork.ts), since most artwork hosts don't let a page read theirs;
 * artwork it can't read gives the neutral tone, and the picture on screen is never touched.
 */
export type Rgb = readonly [number, number, number];
/**
 * What a read learns of a picture: its tone (a CSS colour), whether its edges are see-through (a logo), and whether what
 * it draws is light (a logo's ink, so its plate can be dark, or ink under a dark one).
 */
export type Art = { tone: string; clear: boolean; light: boolean };

/** The tone without a picture, or of a picture with no colour to speak of. */
export const neutralTone = "#1c1c1b";
/** Every tone's OKLCH lightness, and its most chroma: dark enough that ink and its 64% read on it (AA), whatever the hue. */
const toneLightness = 0.255,
  toneChroma = 0.045,
  greyChroma = 0.01,
  /** A warm picture's least chroma: sand, wood, skin or a white wall stay a warm grey, never brown. */
  warmGreyChroma = 0.008;

const linear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const encoded = (value: number) =>
  Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
/** WCAG relative luminance. */
const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
/** WCAG contrast ratio between two colours. */
export const contrast = (one: Rgb, two: Rgb) => {
  const [high, low] = [luminance(one), luminance(two)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
};

/** sRGB to OKLab (Björn Ottosson's matrices). */
function oklab([r, g, b]: Rgb) {
  const [lr, lg, lb] = [r, g, b].map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb),
    m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb),
    s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
}
/** OKLab to linear sRGB, unclamped. */
function linearFromOklab(L: number, a: number, b: number) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const inGamut = (channels: number[]) => channels.every((value) => value >= 0 && value <= 1);

/**
 * The tone of a colour: its hue kept, its OKLCH lightness set to 0.255 and its chroma held to 0.045, so every picture's
 * tone is as deep as the next and only its hue (and a little of its strength) says which picture it is. Orange to
 * yellow (40° to 115°) turns to mud at that strength: a pale or dull one (sand, beige, wood, skin) becomes a warm grey,
 * and only a vivid one climbs towards half the chroma. A hue a screen can't show at its chroma gives up chroma, never
 * hue. A colour with hardly any chroma gives the neutral tone.
 */
export function toneOf(colour: Rgb): string {
  const [, a, b] = oklab(colour),
    chroma = Math.hypot(a, b);
  if (chroma < greyChroma) return neutralTone;
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
    warm = hue >= 40 && hue <= 115,
    at = (strength: number) =>
      linearFromOklab(toneLightness, (a / chroma) * strength, (b / chroma) * strength);
  let strength = Math.min(
    chroma,
    warm
      ? warmGreyChroma +
          (toneChroma / 2 - warmGreyChroma) * Math.max(0, Math.min(1, (chroma - 0.04) / 0.08))
      : toneChroma,
  );
  while (strength > 0.002 && !inGamut(at(strength))) strength -= 0.002;
  return `rgb(${at(strength)
    .map((value) => encoded(Math.max(0, Math.min(1, value))))
    .join(" ")})`;
}

/**
 * The picture's dominant colour (RGBA pixels, as getImageData gives them): the mean of its strongest hue, weighted by
 * how vivid its pixels are. Near-black, near-white and transparent pixels carry none; a picture under a tenth coloured
 * gives its own grey, and one of only those pixels gives none.
 */
function dominant(pixels: ArrayLike<number>): Rgb | null {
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
  const first = bins.reduce((best, bin) => (bin.weight > best.weight ? bin : best));
  if (!first.weight || coloured < (coloured + grey.weight) * 0.1)
    return grey.weight ? mean(grey) : null;
  return mean(first);
}

/** A picture whose edge is mostly see-through (a logo on nothing) is a mark: it stands without a corner or a box. */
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

/**
 * Whether what a picture draws is light: the mean luminance of its pixels, each by how much of it is there (a thin line
 * drawn at 16×16 is mostly see-through, its colour still its own).
 */
function drawsLight(pixels: ArrayLike<number>) {
  let weight = 0,
    total = 0;
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const alpha = pixels[index + 3]! / 255;
    weight += alpha;
    total += alpha * luminance([pixels[index]!, pixels[index + 1]!, pixels[index + 2]!]);
  }
  return weight > 0 && total / weight > 0.3;
}

const size = 16;
const cache = new Map<string, Art>();
/** What was already read of a picture, if it was. */
export const cachedArt = (src: string) => cache.get(src) ?? null;
const pending = new Map<string, Promise<Art | null>>();

const fetching = new Map<string, Promise<Blob>>();
/**
 * The picture's bytes: through Core, which reads hosts that don't allow a page to (CORS) or a browser to at all; a blob:
 * is the page's own. One fetch at a time per picture, which its tone and its image share.
 */
const artworkBytes = (src: string, credentials: ApiCredentials | null | undefined) => {
  let bytes = fetching.get(src);
  if (!bytes) {
    bytes = (async () =>
      (src.startsWith("blob:") || !credentials
        ? await fetch(src, { referrerPolicy: "no-referrer" })
        : await apiFetch(credentials, `/api/artwork?${new URLSearchParams({ url: src })}`)
      ).blob())().finally(() => fetching.delete(src));
    fetching.set(src, bytes);
  }
  return bytes;
};

// Pictures read through Core, by address, as object URLs: the side player, the full player, the desk and a tile whose
// host refused the browser show one picture from one read, at once where another already has it. Kept while the page
// lives, the oldest let go past 64.
const pictures = new Map<string, string>();
const reading = new Map<string, Promise<string>>();
export const readPicture = (src: string, credentials: ApiCredentials | null | undefined) => {
  let read = reading.get(src);
  if (!read) {
    read = artworkBytes(src, credentials)
      .then((bytes) => {
        const url = URL.createObjectURL(bytes);
        pictures.set(src, url);
        for (const [old, oldUrl] of pictures) {
          if (pictures.size <= 64) break;
          pictures.delete(old);
          URL.revokeObjectURL(oldUrl);
        }
        return url;
      })
      .finally(() => reading.delete(src));
    reading.set(src, read);
  }
  return read;
};

/** The object URL of a picture already read through Core. */
export const pictureRead = (src: string) => pictures.get(src);

/**
 * The picture's tone and edges: one read per address, apart from the shown image, so the picture on screen is never
 * changed or broken by it. A picture's answer is kept; a read that failed (Core unreachable, a host that
 * timed out) isn't, so the next time the artwork shows it is read again.
 */
export function readArt(src: string, credentials?: ApiCredentials | null): Promise<Art | null> {
  if (cache.has(src)) return Promise.resolve(cache.get(src)!);
  let read = pending.get(src);
  if (!read) {
    read = (async () => {
      const bitmap = await createImageBitmap(await artworkBytes(src, credentials));
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return null;
        context.drawImage(bitmap, 0, 0, size, size);
        const pixels = context.getImageData(0, 0, size, size).data,
          colour = dominant(pixels);
        return {
          tone: colour ? toneOf(colour) : neutralTone,
          clear: clearEdges(pixels, size),
          light: drawsLight(pixels),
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
        () => null,
      )
      .finally(() => pending.delete(src));
    pending.set(src, read);
  }
  return read;
}
