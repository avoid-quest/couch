import { parseRetryAfterMs } from "@avoid.quest/sources";
import { Parser } from "htmlparser2";
import { createHash } from "node:crypto";
import {
  mediaIdentity,
  type ProviderId,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { publicFetch } from "../public-network";
import { StatusError } from "../messages";

export class ProviderError extends StatusError {
  constructor(message: string, status = 502) {
    super(message, status);
  }
}

/** A JSON object a site returned, as opposed to an array, null or a scalar. */
/** A site's text on one line, without control characters, at most `limit` long. */
export const label = (value: unknown, limit = 200) =>
  typeof value === "string"
    ? value
        .replace(/[\s\u0000-\u001f\u007f]+/g, " ")
        .trim()
        .slice(0, limit) || undefined
    : undefined;

/** Catalogue requests leave through Core's public network boundary; tests put their own site in its place. */
export const catalogueTransport: { fetch: typeof fetch } = { fetch: publicFetch };

export const providerItemId = (provider: ProviderId, url: string) =>
  `${provider}-${createHash("sha256").update(url).digest("hex").slice(0, 32)}`;

/**
 * What New knows a page by, the same whether somebody saved it or the house only plays it often: StreamingCommunity's
 * address moves, a title's number stays. Every other page keeps the ID it was saved with, and with it what New has seen.
 */
export const pageItemId = (provider: ProviderId, url: string) =>
  providerItemId(provider, mediaIdentity(url) ?? url);

/** The browsed target is independently saveable after a direct page load. */
export function withProviderItem(
  provider: ProviderId,
  url: string,
  kind: ProviderItem["kind"],
  page: ProviderPage,
): ProviderPage {
  const item = kind === "media" ? page.items.find((item) => item.url === url) : undefined;
  return {
    ...page,
    item: item ?? {
      id: providerItemId(provider, url),
      provider,
      kind,
      url,
      title: (page.title || provider).slice(0, 200),
      thumbnail: page.thumbnail,
      images: page.images,
      description: page.description,
      subtitle: page.subtitle,
      ...(page.parent ? { collection: page.parent } : {}),
    },
  };
}

/** The caller's signal, or none, ending after `ms` at the latest. */
export const withDeadline = (signal: AbortSignal | undefined, ms: number) =>
  AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(ms)]);

/**
 * The wait a server's Retry-After asks for, held between 30 s and 15 min; undefined when it gives none. 30 s keeps a
 * `Retry-After: 1` from refetching a guide on every look; 15 min is how long a guide that loaded is kept.
 */
export function retryAfter(header: string | null, now: number): number | undefined {
  const delay = parseRetryAfterMs(header, now);
  return delay === undefined ? undefined : Math.max(30_000, Math.min(15 * 60_000, delay));
}

export async function readProviderBytes(
  response: Response,
  maximum: number,
  signal: AbortSignal,
  tooLarge: Error,
  empty: Error = tooLarge,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get("Content-Length")) > maximum) {
    await response.body?.cancel().catch(() => {});
    throw tooLarge;
  }
  const reader = response.body?.getReader();
  if (!reader) throw empty;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.length;
      if (size > maximum) throw tooLarge;
      chunks.push(value);
    }
    const merged = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged;
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readProviderText(
  response: Response,
  maximum: number,
  signal: AbortSignal,
  tooLarge: Error,
  empty: Error = tooLarge,
): Promise<string> {
  return new TextDecoder().decode(
    await readProviderBytes(response, maximum, signal, tooLarge, empty),
  );
}

// Only text and attributes from the site's public catalogue are read. Scripts,
// event handlers and page markup never enter Couch's UI.
function htmlText(value: string): string {
  if (!/[<&]/.test(value)) return value;
  let text = "";
  // Stations mix HTML with plain text. Escape bare ampersands such as "&notes".
  const html = value.replace(/&(?!(?:[a-z][a-z0-9]*|#(?:[0-9]+|x[0-9a-f]+));)/gi, "&amp;");
  let hiddenStart = 0;
  new Parser({
    onopentag(name) {
      if (name === "script" || name === "style") hiddenStart = text.length;
    },
    onclosetag(name, implied) {
      // A literal, unmatched tag in a station label must not hide the rest of the name.
      if (!implied && (name === "script" || name === "style")) text = text.slice(0, hiddenStart);
    },
    ontext(part) {
      text += part;
    },
  }).end(html);
  return text;
}

export const htmlLabel = (value: unknown, maximum = 200) =>
  label(typeof value === "string" ? htmlText(value) : value, maximum);
