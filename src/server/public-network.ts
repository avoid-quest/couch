import type { LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";

import { publicSocketLookup } from "@avoid.quest/sources/node";
import {
  createPublicNodeFetch,
  PublicNodeFetchError,
} from "@avoid.quest/sources/node-http";
import { Schema } from "effect";

export { stripCrossOriginHeaders } from "@avoid.quest/sources";

export class PublicNetworkError extends TypeError {
  override name = "PublicNetworkError";
  readonly code = "ERR_NON_PUBLIC_ADDRESS";
  constructor() {
    super("The website points to a non-public network address.");
  }
}

export const publicLookup: LookupFunction = (hostname, options, callback) =>
  publicSocketLookup(hostname, options, (error, address, family) =>
    error
      ? callback(
          error.code === "ERR_NON_PUBLIC_ADDRESS"
            ? new PublicNetworkError()
            : error,
          "",
          4
        )
      : callback(null, address, family)
  );

export const lookupPublic = (hostname: string) =>
  new Promise<LookupAddress[]>((resolve, reject) =>
    publicLookup(hostname, { all: true }, (error, addresses) =>
      error ? reject(error) : resolve(Array.isArray(addresses) ? addresses : [])
    )
  );

const isRefusal = Schema.is(PublicNodeFetchError);

const kit = createPublicNodeFetch({
  lookup: publicLookup,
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

export const publicResponseContext = (response: Response) => {
  const headers = kit.sentHeaders(response);
  return headers && { headers: { ...headers } };
};

export async function publicFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  try {
    return await kit.fetch(input, init);
  } catch (error) {
    if (!isRefusal(error)) throw error;
    if (error.reason === "non-public-address") throw new PublicNetworkError();
    throw new TypeError(error.message, { cause: error });
  }
}
