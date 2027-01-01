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

const ours = (failure: NodeJS.ErrnoException) =>
  failure.code === "ERR_NON_PUBLIC_ADDRESS"
    ? new PublicNetworkError()
    : failure;

export const publicLookup: LookupFunction = (hostname, options, answer) =>
  publicSocketLookup(hostname, options, (failure, address, family) =>
    failure ? answer(ours(failure), "", 4) : answer(null, address, family)
  );

export function lookupPublic(hostname: string): Promise<LookupAddress[]> {
  const { promise, resolve, reject } = Promise.withResolvers<LookupAddress[]>();
  publicLookup(hostname, { all: true }, (failure, addresses) =>
    failure
      ? reject(failure)
      : resolve(Array.isArray(addresses) ? addresses : [])
  );
  return promise;
}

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
