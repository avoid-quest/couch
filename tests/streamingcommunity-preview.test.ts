import { afterEach, expect, test } from "bun:test";

import {
  catalogueTransport,
  ProviderError,
} from "../src/server/providers/http";
import { publicFetch } from "../src/server/public-network";
import { streamingCommunityPreview } from "../src/server/streamingcommunity";
import { urlOf } from "./values.fixture";

const origin = "https://streamingcommunityz.place";
const preview = `${origin}/api/titles/preview/42`;

afterEach(() => {
  catalogueTransport.fetch = publicFetch;
});

const serve = (answer: () => Response) => {
  catalogueTransport.fetch = (input: RequestInfo | URL) =>
    Promise.try(() =>
      urlOf(input) === preview ? answer() : new Response(null, { status: 404 })
    );
};

const failure = (status: number) => {
  serve(() => new Response(null, { status }));
  return streamingCommunityPreview(42, origin).then(
    () => expect.unreachable(),
    (error: unknown) => {
      expect(error).toBeInstanceOf(ProviderError);
      return error as ProviderError;
    }
  );
};

test("a preview of up to 2 MiB loads and keeps a fractional runtime", async () => {
  serve(() =>
    Response.json({
      id: 42,
      type: "movie",
      runtime: 90.5,
      plot: "A long plot",
      padding: "x".repeat(260 * 1024),
    })
  );
  const result = await streamingCommunityPreview(42, origin);
  expect(result.kind).toBe("movie");
  expect(result.runtime).toBe(90.5);
});

test("an upstream rate limit is a 502 that points at the site address, not a 429", async () => {
  const error = await failure(429);
  expect(error.status).toBe(502);
  expect(error.message).toBe(
    "StreamingCommunity didn't load this page. Check its site address in Settings → Sources."
  );
});

test("a missing page is a 404", async () => {
  const error = await failure(404);
  expect(error.status).toBe(404);
  expect(error.message).toBe("StreamingCommunity does not have this page.");
});

test("an upstream 410 is a 502, not a 404", async () => {
  const error = await failure(410);
  expect(error.status).toBe(502);
  expect(error.message).toBe(
    "StreamingCommunity didn't load this page. Check its site address in Settings → Sources."
  );
});
