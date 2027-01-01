import { afterEach, expect, test } from "bun:test";

import {
  catalogueFetch,
  catalogueTransport,
} from "../src/server/providers/http";

const own = catalogueTransport.fetch;
afterEach(() => {
  catalogueTransport.fetch = own;
});

const url = "https://www.animeunity.so/archivio?title=naruto";

function movedSite(answer: (signal?: AbortSignal | null) => Promise<Response>) {
  const hosts: string[] = [];
  catalogueTransport.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      const { host } = new URL(input instanceof Request ? input.url : input);
      hosts.push(host);
      return host === "www.animeunity.so"
        ? Promise.resolve(
            new Response(null, {
              status: 302,
              headers: { Location: "https://www.animeunity.to" },
            })
          )
        : answer(init?.signal);
    },
    { preconnect: () => undefined }
  );
  return hosts;
}

test("a request follows AnimeUnity where it moved, however its method is written", async () => {
  const hosts = movedSite(() => Promise.resolve(new Response("moved")));
  const found = await catalogueFetch(url, { method: "get" });
  expect(await found.text()).toBe("moved");
  expect(hosts).toEqual(["www.animeunity.so", "www.animeunity.to"]);
});

test("who leaves while the site it moved to still answers ends that request too", async () => {
  const asked = Promise.withResolvers<void>();
  movedSite((signal) => {
    asked.resolve();
    const answer = Promise.withResolvers<Response>();
    signal?.addEventListener("abort", () =>
      answer.reject(new Error("the request ended"))
    );
    return answer.promise;
  });
  const caller = new AbortController();
  const waiting = catalogueFetch(new Request(url, { signal: caller.signal }));
  await asked.promise;
  caller.abort();
  await expect(waiting).rejects.toThrow("the request ended");
});
