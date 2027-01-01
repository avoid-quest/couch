import { ApiError, apiFetch, type ApiCredentials } from "./api/client";

const size = 16;
export type Rgb = readonly [number, number, number];
const each = (
  [red, green, blue]: Rgb,
  change: (value: number, channel: 0 | 1 | 2) => number
): Rgb => [change(red, 0), change(green, 1), change(blue, 2)];
type Pixels = ArrayLike<number>;
const colourAt = (pixels: Pixels, index: number): Rgb => [
  pixels[index] ?? 0,
  pixels[index + 1] ?? 0,
  pixels[index + 2] ?? 0,
];
type Crop = { across: number; down: number };
export type Art = {
  light: string | null;
  glare: { title: number; top: number };
  crop: Crop;
  clear: boolean;
};

const linear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const encoded = (value: number) =>
  Math.floor(
    255 *
      (value <= 0.0031308
        ? value * 12.92
        : 1.055 * value ** (1 / 2.4) - 0.055) +
      1e-9
  );
export const luminance = ([r, g, b]: Rgb) =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
export const contrast = (one: Rgb, two: Rgb) => {
  const lights = [luminance(one), luminance(two)];
  return (Math.max(...lights) + 0.05) / (Math.min(...lights) + 0.05);
};

function atLuminance(colour: Rgb, target: number): Rgb {
  const channels = each(colour, linear),
    current = luminance(colour);
  if (current <= 0) return [0, 0, 0];
  const scale = Math.min(target / current, 1 / Math.max(...channels));
  return each(channels, (value) => encoded(Math.min(1, value * scale)));
}

const ground: Rgb = [8, 8, 7];
export const lightPeak = 0.0355;
const strength = 0.46,
  colourfulness = 1.45;

export function dimmed(pixels: Pixels): Rgb[] {
  const light: Rgb[] = [];
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const alpha = (pixels[index + 3] ?? 0) / 255;
    const own = colourAt(pixels, index);
    const grey = 0.2126 * own[0] + 0.7152 * own[1] + 0.0722 * own[2];
    const mixed = each(own, (value, channel) => {
      const vivid = Math.min(
        255,
        Math.max(0, grey + (value - grey) * colourfulness)
      );
      const share = strength * alpha;
      return Math.round(vivid * share + ground[channel] * (1 - share));
    });
    light.push(
      luminance(mixed) > lightPeak ? atLuminance(mixed, lightPeak) : mixed
    );
  }
  return light;
}

function softened(light: Rgb[], side: number): Rgb[] {
  const at = (x: number, y: number) =>
    light[
      Math.min(side - 1, Math.max(0, y)) * side +
        Math.min(side - 1, Math.max(0, x))
    ] ?? ground;
  return light.map((_, index) => {
    const x = index % side,
      y = Math.floor(index / side);
    let sum: Rgb = [0, 0, 0];
    for (let down = -1; down <= 1; down++)
      for (let across = -1; across <= 1; across++) {
        const share = (2 - Math.abs(down)) * (2 - Math.abs(across));
        const near = at(x + across, y + down);
        sum = each(sum, (value, channel) => value + near[channel] * share);
      }
    return each(sum, (value) => value / 16);
  });
}

function glareOf(
  pixels: Pixels,
  rows: [from: number, to: number],
  columns: number
) {
  const spots: number[] = [];
  for (let y = rows[0]; y < rows[1]; y++)
    for (let x = 0; x < columns; x++) {
      const index = (y * size + x) * 4;
      spots.push(luminance(colourAt(pixels, index)));
    }
  return spots.toSorted((a, b) => a - b)[Math.floor(spots.length * 0.9)] ?? 0;
}

export function cropOf(pixels: Pixels, wide: number): Crop {
  const isDark = (x: number, y: number) =>
    colourAt(pixels, (y * wide + x) * 4).every((value) => value < 20);
  const all = Array.from({ length: wide }, (_, index) => index);
  const barAt = (isBar: (line: number) => boolean) =>
    all.findIndex((line) => !isBar(line));
  const between = (isBar: (line: number) => boolean) => {
    const bar = Math.min(
      barAt(isBar),
      barAt((line) => isBar(wide - 1 - line))
    );
    return bar <= 0 || bar > wide / 4 ? 1 : wide / (wide - 2 * bar - 1);
  };
  return {
    across: between((x) => all.every((y) => isDark(x, y))),
    down: between((y) => all.every((x) => isDark(x, y))),
  };
}

export const shapeWithin = (ratio: number, { across, down }: Crop) =>
  (ratio * down) / across;

function clearEdges(pixels: Pixels, side = size) {
  let edge = 0,
    clear = 0;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      if (x && y && x < side - 1 && y < side - 1) continue;
      edge++;
      if ((pixels[(y * side + x) * 4 + 3] ?? 0) < 128) clear++;
    }
  return clear > edge / 2;
}

function paint(pixels: Pixels) {
  const light = softened(softened(dimmed(pixels), size), size);
  const small = document.createElement("canvas");
  small.width = small.height = size;
  const image = new ImageData(size, size);
  for (const [index, colour] of light.entries())
    image.data.set([...colour, 255], index * 4);
  small.getContext("2d")?.putImageData(image, 0, 0);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * 4;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(small, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL();
}
const cache = new Map<string, Art>();
export const cachedArt = (src: string) => cache.get(src) ?? null;
const pending = new Map<string, Promise<Art | null>>();

const mostReads = 3;
let reads = 0;
const queued: { src: string; start: (go: boolean) => void }[] = [];
const throughCore = async (src: string, credentials: ApiCredentials) => {
  if (reads < mostReads) reads++;
  else {
    const { promise: isWanted, resolve: start } =
      Promise.withResolvers<boolean>();
    queued.push({ src, start });
    if (!(await isWanted))
      throw new Error("Nobody shows this picture any more.");
  }
  try {
    const response = await apiFetch(
      credentials,
      `/api/artwork?${new URLSearchParams({ url: src })}`,
      {},
      30_000
    );
    return await response.blob();
  } finally {
    let next = queued.shift();
    for (; next && !held.has(next.src); next = queued.shift())
      next.start(false);
    if (next) next.start(true);
    else reads--;
  }
};

const picture = (src: string, credentials: ApiCredentials | null | undefined) =>
  src.startsWith("blob:") || !credentials
    ? fetch(src, { referrerPolicy: "no-referrer" }).then((answer) =>
        answer.blob()
      )
    : throughCore(src, credentials);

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
export const readPicture = (src: string, credentials: ApiCredentials) => {
  const release = holdPicture(src);
  const kept = pictures.get(src);
  let url = kept ? Promise.resolve(kept) : reading.get(src);
  if (!url) {
    url = picture(src, credentials)
      .then((bytes) => {
        const objectUrl = URL.createObjectURL(bytes);
        pictures.set(src, objectUrl);
        trim();
        return objectUrl;
      })
      .finally(() => reading.delete(src));
    reading.set(src, url);
  }
  return { url, release };
};

export const holdPicture = (src: string) => {
  held.set(src, (held.get(src) ?? 0) + 1);
  return () => {
    const count = (held.get(src) ?? 1) - 1;
    if (count) held.set(src, count);
    else held.delete(src);
    trim();
  };
};

export const pictureRead = (src: string) => pictures.get(src);

export function readArt(
  src: string,
  credentials?: ApiCredentials | null
): Promise<Art | null> {
  const known = cache.get(src);
  if (known) return Promise.resolve(known);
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
        const wide = 64;
        canvas.width = canvas.height = wide;
        context.drawImage(bitmap, 0, 0, wide, wide);
        const crop = cropOf(context.getImageData(0, 0, wide, wide).data, wide);
        return {
          light: paint(data),
          glare: {
            title: glareOf(data, [5, 16], 9),
            top: glareOf(data, [0, 3], 16),
          },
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
        (reason: unknown) => {
          if (!(reason instanceof ApiError) || reason.status !== 415)
            return null;
          const unread = {
            light: null,
            glare: { title: 1, top: 1 },
            crop: { across: 1, down: 1 },
            clear: false,
          };
          cache.set(src, unread);
          return unread;
        }
      )
      .finally(() => pending.delete(src));
    pending.set(src, read);
  }
  return read;
}
