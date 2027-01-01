import type { PreviewStoryboard } from "@avoid.quest/sources";
import { PNG } from "image-size/types/png";
import { JPG } from "image-size/types/jpg";
import { WEBP } from "image-size/types/webp";
import { View } from "image-size/types/view";
import { createArtworkCache } from "./artwork";
import { boundedBytes } from "./iptv-feeds";
import { publicFetch } from "./public-network";
import { createPreviewResolver, type PreviewInput } from "./preview-manifest";

export type PreviewSource = {
  /** What the client gets: each `url` is the picture's place among `images`, whose addresses stay in Core. */
  metadata: PreviewStoryboard;
  images: string[];
  expiresAt?: number;
  imageType?: "image/jpeg";
};
export const previewImageLimit = 2 * 1024 * 1024;
const pixelLimit = 4_000_000;
const positiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

// Header inspection bounds decoded raster size without decoding it in Core.
function dimensions(bytes: Uint8Array) {
  try {
    const header = View.from(bytes.subarray(0, 64 * 1024));
    const [type, format] =
      bytes[0] === 0x89 && PNG.validate(header)
        ? ["image/png", PNG]
        : JPG.validate(header)
          ? ["image/jpeg", JPG]
          : WEBP.validate(header)
            ? ["image/webp", WEBP]
            : [];
    if (!format) return;
    const size = format.calculate(header);
    if (
      positiveInteger(size.width) &&
      positiveInteger(size.height) &&
      size.width <= 8192 &&
      size.height <= 8192 &&
      size.width * size.height <= pixelLimit
    )
      return { ...size, type: type! };
  } catch {
    /* Malformed or truncated image headers are optional failures. */
  }
}

// Shared readers use one download; the last departing reader cancels it. Completed
// images remain byte-bounded, and have no authority without a current source.
export function createPreviewImages(fetcher: typeof fetch = publicFetch) {
  // Header validation cannot prove browser decoding. Bound freshness so a repaired
  // upstream image can replace corrupt bytes on a later hover in the same source.
  const cache = createArtworkCache(16 * 1024 * 1024, 30_000);
  let running = 0;
  return (url: string, signal: AbortSignal) =>
    cache.read(
      url,
      async (cancellation) => {
        if (running >= 4) throw new Error("Preview downloads are busy.");
        running++;
        try {
          const signal = AbortSignal.any([cancellation, AbortSignal.timeout(5000)]);
          const response = await fetcher(url, {
            signal,
            credentials: "omit",
            headers: { "user-agent": "Couch", accept: "image/jpeg, image/webp, image/png" },
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error("Preview image is unavailable.");
          }
          const bytes = await boundedBytes(response, previewImageLimit, signal);
          const size = dimensions(bytes);
          return size ? { type: size.type, bytes } : null;
        } finally {
          running--;
        }
      },
      signal,
    );
}
const images = createPreviewImages();
const resolvePreview = createPreviewResolver();

export async function playbackPreviewResponse(
  request: Request,
  source: () => Promise<PreviewInput | undefined>,
  authorize: () => void,
  readImage = images,
  resolve = resolvePreview,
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
      return new Response(null, { status: 503, headers: { ...headers, "Retry-After": "1" } });
    }
    check();
    if (!preview || (preview.expiresAt !== undefined && preview.expiresAt <= Date.now()))
      return new Response(null, { status: 204, headers });
    const image = new URL(request.url).searchParams.get("image");
    if (image === null) return Response.json(preview.metadata, { headers });
    if (!/^\d{1,3}$/.test(image) || !preview.images[Number(image)])
      return new Response(null, { status: 404, headers });
    let picture;
    try {
      picture = await readImage(preview.images[Number(image)]!, request.signal);
    } catch {
      check();
      return new Response(null, { status: 503, headers: { ...headers, "Retry-After": "1" } });
    }
    check();
    if (!picture || (preview.expiresAt !== undefined && preview.expiresAt <= Date.now()))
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
                  (metadata.count ?? Infinity) - index * metadata.columns * metadata.rows,
                ) / metadata.columns,
              )
        : metadata.cues.every(
            (cue) =>
              cue.url !== image ||
              cue.x === undefined ||
              (cue.x + cue.width! <= size.width && cue.y! + cue.height! <= size.height),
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
