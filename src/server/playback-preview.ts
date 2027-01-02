import type { PreviewStoryboard } from "@avoid.quest/sources";
import { JPG } from "image-size/types/jpg";
import { PNG } from "image-size/types/png";
import { View } from "image-size/types/view";
import { WEBP } from "image-size/types/webp";

import { createArtworkCache } from "./artwork";
import { boundedBytes } from "./iptv-feeds";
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

export async function playbackPreviewResponse(
  request: Request,
  source: () => Promise<PreviewInput | undefined>,
  authorize: () => void,
  readImage = images,
  resolve = resolvePreview
): Promise<Response> {
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const headers = { "Cache-Control": "private, no-store" };
  const check = () => {
    request.signal.throwIfAborted();
    authorize();
  };
  try {
    check();
    const supplied = await source();
    check();
    let preview;
    try {
      preview = await resolve(supplied, request.signal);
    } catch {
      check();
      return new Response(null, {
        status: 503,
        headers: { ...headers, "Retry-After": "1" },
      });
    }
    check();
    if (
      !preview ||
      (preview.expiresAt !== undefined && preview.expiresAt <= Date.now())
    )
      return new Response(null, { status: 204, headers });
    const image = new URL(request.url).searchParams.get("image");
    if (image === null) return Response.json(preview.metadata, { headers });
    const address = /^\d{1,3}$/u.test(image)
      ? preview.images[Number(image)]
      : undefined;
    if (!address) return new Response(null, { status: 404, headers });
    let picture;
    try {
      picture = await readImage(address, request.signal);
    } catch {
      check();
      return new Response(null, {
        status: 503,
        headers: { ...headers, "Retry-After": "1" },
      });
    }
    check();
    if (
      !picture ||
      (preview.expiresAt !== undefined && preview.expiresAt <= Date.now())
    )
      return new Response(null, { status: 204, headers });
    const size = dimensions(picture.bytes),
      metadata = preview.metadata,
      index = Number(image);
    if (!size || (preview.imageType && preview.imageType !== size.type))
      return new Response(null, { status: 204, headers });
    const fits =
      metadata.kind === "grid"
        ? size.width >= metadata.width * metadata.columns &&
          size.height >=
            metadata.height *
              Math.ceil(
                Math.min(
                  metadata.columns * metadata.rows,
                  (metadata.count ?? Infinity) -
                    index * metadata.columns * metadata.rows
                ) / metadata.columns
              )
        : metadata.cues.every(
            ({ url, x, y, width, height }) =>
              url !== image ||
              x === undefined ||
              (y !== undefined &&
                width !== undefined &&
                height !== undefined &&
                x + width <= size.width &&
                y + height <= size.height)
          );
    if (!fits) return new Response(null, { status: 204, headers });
    return new Response(Buffer.from(picture.bytes), {
      headers: {
        ...headers,
        "Content-Type": size.type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch {
    return new Response(null, { status: 404, headers });
  }
}
