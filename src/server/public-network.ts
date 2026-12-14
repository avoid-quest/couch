// @effect-diagnostics nodeBuiltinImport:off -- Core module in plain Node code, outside the Effect runtime.
import { isPublicHost, publicSocketLookup } from "@avoid.quest/sources/node";
import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { Agent, interceptors, request as send } from "undici";

export class PublicNetworkError extends TypeError {
  readonly code = "ERR_NON_PUBLIC_ADDRESS";
  constructor() {
    super("The website points to a non-public network address.");
  }
}

// Kit's lookup, which Node calls at socket creation: it connects to exactly the answers Kit
// checked, so no separate preflight can race a later DNS resolution. Its refusal keeps Couch's words.
export const publicLookup: LookupFunction = (hostname, options, callback) =>
  publicSocketLookup(hostname, options, (error, address, family) =>
    error
      ? callback(error.code === "ERR_NON_PUBLIC_ADDRESS" ? new PublicNetworkError() : error, "", 4)
      : callback(null, address, family),
  );

export const lookupPublic = (hostname: string) =>
  new Promise<LookupAddress[]>((resolve, reject) =>
    publicLookup(hostname, { all: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses as LookupAddress[]),
    ),
  );

function checkedHost(hostname: string): string {
  const host = hostname.replace(/^\[|\]$/g, "");
  // Node bypasses its lookup callback for IP literals.
  if (!host || (isIP(host) && !isPublicHost(host))) throw new PublicNetworkError();
  return host;
}

// Kit's lookup on every connection undici opens; Node skips it for IP literals, so each hop is checked below.
const agent = new Agent({ connect: { lookup: publicLookup } });

// Internal evidence for the final hop; never expose it as response headers to a Device.
const sentHeaders = new WeakMap<object, Record<string, string>>();
export const publicResponseContext = (response: Response) => {
  const headers = sentHeaders.get(response);
  return headers && { headers };
};

function target(value: string | URL): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError("Use an HTTP or HTTPS URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new TypeError("Use an HTTP or HTTPS URL without credentials.");
  checkedHost(url.hostname);
  return url;
}

// Extractors can supply custom credentials, so an auth-header denylist is not
// enough. Only media negotiation, provider context and body framing cross origins.
const crossOriginHeaders = new Set([
  "user-agent",
  "accept",
  "accept-language",
  "accept-encoding",
  "referer",
  "origin",
  "range",
  "content-type",
  "content-length",
]);
export function stripCrossOriginHeaders(headers: Headers): void {
  for (const name of [...headers.keys()]) if (!crossOriginHeaders.has(name)) headers.delete(name);
  const referer = headers.get("referer");
  if (referer === null) return;
  // Keep public provider context without disclosing a token in the URL.
  try {
    const url = new URL(referer);
    if (/^https?:$/.test(url.protocol)) {
      headers.set("referer", `${url.origin}/`);
      return;
    }
  } catch {
    /* Malformed referrers carry no safe provider context. */
  }
  headers.delete("referer");
}

/** Fetch for untrusted internet media. Every socket and redirect stays public. */
export async function publicFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let url = target(input instanceof Request ? input.url : input);
  const options = { ...init, ...(init?.body instanceof ReadableStream ? { duplex: "half" } : {}) };
  const request = new Request(input, options);
  let method = request.method,
    body = request.body;
  const headers = new Headers(request.headers);
  headers.delete("host");
  // Avoid compressed media unless a server insists; the dispatcher below decodes such responses.
  headers.set("accept-encoding", "identity");
  // undici's request API, unlike its fetch, reaches the ports the Fetch spec calls bad, such as 6666.
  // Composed on use: Bun, which runs the unit tests, ships its own undici without compose.
  const dispatcher = agent.compose(interceptors.decompress({ skipErrorResponses: false }));
  // undici follows redirects without a per-hop hook, so Couch follows them to apply its rules to each hop.
  for (let redirects = 0; ; redirects++) {
    const answer = await send(url, {
      dispatcher,
      method,
      headers,
      body: body && Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]),
      signal: request.signal,
    });
    const empty = method === "HEAD" || [204, 205, 304].includes(answer.statusCode);
    // Dumping a body no caller sees frees its connection.
    if (empty) void answer.body.dump();
    let response: Response;
    try {
      response = new Response(
        empty ? null : (Readable.toWeb(answer.body) as ReadableStream<Uint8Array>),
        {
          status: answer.statusCode,
          statusText: answer.statusText,
          headers: Object.entries(answer.headers).flatMap(([name, value]) =>
            [value ?? []].flat().map((item): [string, string] => [name, item]),
          ),
        },
      );
    } catch (error) {
      // A status Fetch can't represent (600, say) throws here; destroying the body frees its connection.
      answer.body.destroy();
      throw error;
    }
    const location = response.headers.get("location");
    if (
      ![301, 302, 303, 307, 308].includes(response.status) ||
      !location ||
      request.redirect === "manual"
    ) {
      Object.defineProperties(response, {
        url: { value: url.href },
        redirected: { value: redirects > 0 },
      });
      sentHeaders.set(response, Object.fromEntries(headers));
      return response;
    }
    await response.body?.cancel();
    if (request.redirect === "error" || redirects === 20)
      throw new TypeError("The website redirected this request.");
    const next = target(new URL(location, url));
    // A googlevideo cache node can redirect a signed requiressl=yes URL to http://, which then answers 403.
    if (
      url.protocol === "https:" &&
      next.protocol === "http:" &&
      next.searchParams.get("requiressl") === "yes"
    )
      next.protocol = "https:";
    if (next.origin !== url.origin) stripCrossOriginHeaders(headers);
    if (
      (response.status === 303 && method !== "HEAD") ||
      ([301, 302].includes(response.status) && method === "POST")
    ) {
      method = "GET";
      body = null;
      for (const name of ["content-type", "content-length", "transfer-encoding"])
        headers.delete(name);
    } else if (body) {
      // Native fetch also cannot replay a streaming upload across a redirect.
      if (!init?.body || init.body instanceof ReadableStream)
        throw new TypeError("Cannot redirect a streaming request body.");
      body = new Request(next, { method, body: init.body }).body;
    }
    url = next;
  }
}
