import { createHash } from "node:crypto";

import { parseRetryAfterMs } from "@avoid.quest/sources";
import { constVoid } from "effect/Function";
import { Parser } from "htmlparser2";

import { isAnimeUnityHost } from "../../shared/animeunity";
import {
  mediaIdentity,
  type ProviderId,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { StatusError } from "../messages";
import { publicFetch } from "../public-network";

export class ProviderError extends StatusError {
  override name = "ProviderError";
  constructor(message: string, status = 502) {
    super(message, status);
  }
}

export const label = (value: unknown, limit = 200) =>
  typeof value === "string"
    ? value
        .replace(/[\s\u0000-\u001f\u007f]+/gu, " ")
        .trim()
        .slice(0, limit) || undefined
    : undefined;

export const catalogueTransport: { fetch: typeof fetch } = {
  fetch: publicFetch,
};

function animeUnityMovedTo(location: string, from: URL): string | undefined {
  const next = URL.parse(location, from);
  const isSamePage =
    !!next &&
    (next.href === next.origin + "/" ||
      next.pathname + next.search === from.pathname + from.search);
  return isSamePage &&
    next.protocol === "https:" &&
    !next.port &&
    !next.username &&
    !next.password &&
    isAnimeUnityHost(next.hostname) &&
    next.origin !== from.origin
    ? next.origin
    : undefined;
}

function askedFor(input: string | URL | Request, init?: RequestInit) {
  const { url, method, signal } =
    input instanceof Request
      ? input
      : { url: input, method: "GET", signal: undefined };
  return {
    original: new URL(url),
    method: (init?.method ?? method).toUpperCase(),
    signal: init?.signal ?? signal,
  };
}

export async function catalogueFetch(
  input: string | URL | Request,
  init?: RequestInit
) {
  const { original, method, signal } = askedFor(input, init);
  const move = isAnimeUnityHost(original.hostname) && method === "GET";
  const options: RequestInit = {
    ...init,
    method,
    signal,
    credentials: "omit",
    redirect: move ? "manual" : "error",
  };
  let url = original;
  for (let hop = 0; ; hop++) {
    // oxlint-disable-next-line no-await-in-loop -- each answer names the next address
    const response = await catalogueTransport.fetch(
      hop === 0 && input instanceof Request ? input : url.href,
      options
    );
    const location = response.headers.get("location");
    if (
      !move ||
      !location ||
      ![301, 302, 303, 307, 308].includes(response.status)
    ) {
      if (url !== original && !response.url)
        Object.defineProperty(response, "url", { value: url.href });
      return response;
    }
    // oxlint-disable-next-line no-await-in-loop -- each answer names the next address
    await response.body?.cancel();
    const origin = hop < 3 ? animeUnityMovedTo(location, url) : undefined;
    if (!origin)
      throw new ProviderError(
        "The website sent something Couch can't read. Try again."
      );
    options.headers = {};
    url = new URL(origin);
    url.pathname = original.pathname;
    url.search = original.search;
  }
}

export const providerItemId = (provider: ProviderId, url: string) =>
  `${provider}-${createHash("sha256").update(url).digest("hex").slice(0, 32)}`;

export const pageItemId = (provider: ProviderId, url: string) =>
  providerItemId(provider, mediaIdentity(url) ?? url);

export function withProviderItem(
  provider: ProviderId,
  url: string,
  kind: ProviderItem["kind"],
  page: ProviderPage
): ProviderPage {
  const item =
    kind === "media" ? page.items.find((row) => row.url === url) : undefined;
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

export const withDeadline = (signal: AbortSignal | undefined, ms: number) =>
  AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(ms)]);

export function retryAfter(
  header: string | null,
  now: number
): number | undefined {
  const delay = parseRetryAfterMs(header, now);
  return delay === undefined
    ? undefined
    : Math.max(30_000, Math.min(15 * 60_000, delay));
}

export async function readProviderBytes(
  response: Response,
  maximum: number,
  signal: AbortSignal,
  tooLarge: Error,
  empty: Error = tooLarge
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get("Content-Length")) > maximum) {
    await response.body?.cancel().catch(constVoid);
    throw tooLarge;
  }
  const reader = response.body?.getReader();
  if (!reader) throw empty;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => {
    void reader.cancel().catch(constVoid);
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- a body comes in one part after another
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
    await reader.cancel().catch(constVoid);
    reader.releaseLock();
  }
}

export async function readProviderText(
  response: Response,
  maximum: number,
  signal: AbortSignal,
  tooLarge: Error,
  empty: Error = tooLarge
): Promise<string> {
  return new TextDecoder().decode(
    await readProviderBytes(response, maximum, signal, tooLarge, empty)
  );
}

function htmlText(value: string): string {
  if (!/[<&]/u.test(value)) return value;
  let text = "";
  const html = value.replace(
    /&(?!(?:[a-zA-Z][a-zA-Z0-9]*|#(?:[0-9]+|[xX][0-9a-fA-F]+));)/gu,
    "&amp;"
  );
  let hiddenStart = 0;
  new Parser({
    onopentag(name) {
      if (name === "script" || name === "style") hiddenStart = text.length;
    },
    onclosetag(name, implied) {
      if (!implied && (name === "script" || name === "style"))
        text = text.slice(0, hiddenStart);
    },
    ontext(part) {
      text += part;
    },
  }).end(html);
  return text;
}

export const htmlLabel = (value: unknown, maximum = 200) =>
  label(typeof value === "string" ? htmlText(value) : value, maximum);
