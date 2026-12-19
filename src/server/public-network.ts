import { createPublicNodeFetch, PublicNodeFetchError } from "@avoid.quest/sources/node-http";
import { publicSocketLookup } from "@avoid.quest/sources/node";
import { Schema } from "effect";
import type { LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";

export { stripCrossOriginHeaders } from "@avoid.quest/sources";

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

const isRefusal = Schema.is(PublicNodeFetchError);

// Kit checks every hop (IP literals included, which Node never looks up) and strips cross-origin headers.
const kit = createPublicNodeFetch({
  lookup: publicLookup,
  // A googlevideo cache node can redirect a signed requiressl=yes URL to http://, which then answers 403.
  rewriteRedirect: (next, current) => {
    if (
      current.protocol === "https:" &&
      next.protocol === "http:" &&
      next.searchParams.get("requiressl") === "yes"
    )
      next.protocol = "https:";
    return next;
  },
});

/** Internal evidence for the final hop; never expose it as response headers to a Device. */
export const publicResponseContext = (response: Response) => {
  const headers = kit.sentHeaders(response);
  return headers && { headers: { ...headers } };
};

/** Fetch for untrusted internet media. Every socket and redirect stays public. */
export async function publicFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await kit.fetch(input, init);
  } catch (error) {
    if (!isRefusal(error)) throw error;
    if (error.reason === "non-public-address") throw new PublicNetworkError();
    throw new TypeError(error.message);
  }
}
