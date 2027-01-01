import { afterEach, expect, test } from "bun:test";

import {
  catalogueFetch,
  catalogueTransport,
} from "../src/server/providers/http";

const own = catalogueTransport.fetch;
afterEach(() => {
  catalogueTransport.fetch = own;
});

test("a request follows AnimeUnity where it moved, however its method is written, and ends when its caller leaves", async () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  const hosts: string[] = [];
  catalogueTransport.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      const { host } = new URL(input instanceof Request ? input.url : input);
      hosts.push(host);
      signals.push(init?.signal);
      return Promise.resolve(
        host === "www.animeunity.so"
          ? new Response(null, {
              status: 302,
              headers: { Location: "https://www.animeunity.to" },
            })
          : new Response("moved")
      );
    },
    { preconnect: () => undefined }
  );
  const url = "https://www.animeunity.so/archivio?title=naruto";
  const found = await catalogueFetch(url, { method: "get" });
  expect(await found.text()).toBe("moved");
  const caller = new AbortController();
  await catalogueFetch(new Request(url, { signal: caller.signal }));
  expect(hosts).toEqual([
    "www.animeunity.so",
    "www.animeunity.to",
    "www.animeunity.so",
    "www.animeunity.to",
  ]);
  caller.abort();
  expect(signals.slice(2).map((signal) => signal?.aborted)).toEqual([
    true,
    true,
  ]);
});
