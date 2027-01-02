import type { PreviewStoryboard } from "@avoid.quest/sources";
import { JPG } from "image-size/types/jpg";
import { PNG } from "image-size/types/png";
import { View } from "image-size/types/view";
import { WEBP } from "image-size/types/webp";

import { createArtworkCache } from "./artwork";
import { boundedBytes } from "./iptv-feeds";
import { StatusError, wrongMethod } from "./messages";
import { createPreviewResolver, type PreviewInput } from "./preview-manifest";
import { publicFetch } from "./public-network";

export type PreviewSource = {
  metadata: PreviewStoryboard;
  images: string[];
  expiresAt?: number;
  imageType?: "image/jpeg";
};
export const previewImageLimit = 2 * 1024 * 1024;
const pixelLimit = 4_000_000;
const positiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function dimensions(bytes: Uint8Array) {
  try {
    const header = View.from(bytes.subarray(0, 64 * 1024));
    const found =
      bytes[0] === 0x89 && PNG.validate(header)
        ? { type: "image/png", format: PNG }
        : JPG.validate(header)
          ? { type: "image/jpeg", format: JPG }
          : WEBP.validate(header)
            ? { type: "image/webp", format: WEBP }
            : undefined;
    if (!found) return;
    const size = found.format.calculate(header);
    if (
      positiveInteger(size.width) &&
      positiveInteger(size.height) &&
      size.width <= 8192 &&
      size.height <= 8192 &&
      size.width * size.height <= pixelLimit
    )
      return { ...size, type: found.type };
  } catch {}
}

export function createPreviewImages(fetcher: typeof fetch = publicFetch) {
  const cache = createArtworkCache(16 * 1024 * 1024, 30_000);
  let running = 0;
  return (url: string, signal: AbortSignal) =>
    cache.read(
      url,
      async (cancellation) => {
        if (running >= 4) throw new Error("Preview downloads are busy.");
        running++;
        try {
          const until = AbortSignal.any([
            cancellation,
            AbortSignal.timeout(5000),
          ]);
          const response = await fetcher(url, {
            signal: until,
            credentials: "omit",
            headers: {
              "user-agent": "Couch",
              accept: "image/jpeg, image/webp, image/png",
            },
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error("Preview image is unavailable.");
          }
          const bytes = await boundedBytes(response, previewImageLimit, until);
          const size = dimensions(bytes);
          return size ? { type: size.type, bytes } : null;
        } finally {
          running--;
        }
      },
      signal
    );
}
const images = createPreviewImages();
const resolvePreview = createPreviewResolver();

class PreviewBusyError extends StatusError {
  override name = "PreviewBusyError";
}

function fitsPicture(
  metadata: PreviewSource["metadata"],
  size: { width: number; height: number },
  image: string
) {
  if (metadata.kind === "grid") {
    const { width, height, columns, rows, count = Infinity } = metadata;
    const shown = Math.min(
      columns * rows,
      count - Number(image) * columns * rows
    );
    return (
      size.width >= width * columns &&
      size.height >= height * Math.ceil(shown / columns)
    );
  }
  return metadata.cues.every(
    ({ url, x, y, width, height }) =>
      url !== image ||
      x === undefined ||
      (y !== undefined &&
        width !== undefined &&
        height !== undefined &&
        x + width <= size.width &&
        y + height <= size.height)
  );
}

export async function playbackPreviewResponse(
  request: Request,
  source: () => Promise<PreviewInput | undefined>,
  authorize: () => void,
  readImage = images,
  resolve = resolvePreview
): Promise<Response> {
  if (request.method !== "GET") return wrongMethod("GET");
  const headers = { "Cache-Control": "private, no-store" };
  const nothing = (status = 204, more = {}) =>
    new Response(null, { status, headers: { ...headers, ...more } });
  const check = () => {
    request.signal.throwIfAborted();
    authorize();
  };
  const checked = async <Value>(read: () => Promise<Value>) => {
    let value: Value;
    try {
      value = await read();
    } catch {
      check();
      throw new PreviewBusyError("This preview is busy.", 503);
    }
    check();
    return value;
  };
  try {
    check();
    const supplied = await source();
    check();
    const preview = await checked(() => resolve(supplied, request.signal));
    const isOver = () => (preview?.expiresAt ?? Infinity) <= Date.now();
    if (!preview || isOver()) return nothing();
    const image = new URL(request.url).searchParams.get("image");
    if (image === null) return Response.json(preview.metadata, { headers });
    const address = /^\d{1,3}$/u.test(image)
      ? preview.images[Number(image)]
      : undefined;
    if (!address) return nothing(404);
    const picture = await checked(() => readImage(address, request.signal));
    if (!picture || isOver()) return nothing();
    const size = dimensions(picture.bytes);
    if (
      !size ||
      (preview.imageType && preview.imageType !== size.type) ||
      !fitsPicture(preview.metadata, size, image)
    )
      return nothing();
    return new Response(Buffer.from(picture.bytes), {
      headers: {
        ...headers,
        "Content-Type": size.type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch (error) {
    return error instanceof PreviewBusyError
      ? nothing(503, { "Retry-After": "1" })
      : nothing(404);
  }
}
