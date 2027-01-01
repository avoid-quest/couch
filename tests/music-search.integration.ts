import assert from "node:assert/strict";
import { test } from "node:test";

import { createProviders } from "../src/server/providers";
import { catalogueTransport } from "../src/server/providers/http";
import { browseSoundCloud } from "../src/server/providers/soundcloud";
import { statusOf } from "./values.fixture";

void test("SoundCloud details reuse fresh search metadata without resolving again", async (t) => {
  let apiCalls = 0;
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  const trackUrl = "https://soundcloud.com/artist/track";
  const track = {
    id: 42,
    kind: "track",
    title: "Track",
    permalink_url: trackUrl,
    duration: 42_000,
    user: {
      id: 7,
      username: "Artist",
      permalink_url: "https://soundcloud.com/artist",
    },
    media: {
      transcodings: [
        {
          format: { mime_type: "audio/mpeg", protocol: "progressive" },
          url: "https://api-v2.soundcloud.com/media/42/stream",
        },
      ],
    },
  };
  catalogueTransport.fetch = ((input: RequestInfo | URL) =>
    Promise.try(() => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.href === "https://soundcloud.com/")
        return new Response(
          '<script crossorigin src="https://a-v2.sndcdn.com/assets/app.js"></script>'
        );
      if (url.href === "https://a-v2.sndcdn.com/assets/app.js")
        return new Response('var cfg={client_id:"cid_integration"};');
      if (url.hostname === "api-v2.soundcloud.com") {
        apiCalls++;
        if (url.pathname === "/search/tracks")
          return Response.json({ collection: [track], total_results: 1 });
        if (
          url.pathname === "/resolve" &&
          url.searchParams.get("url") === trackUrl
        )
          return Response.json(track);
      }
      return new Response("Not found", { status: 404 });
    })) as typeof fetch;
  const providers = createProviders({
    databasePath: ":memory:",
    browse: { soundcloud: browseSoundCloud } as Parameters<
      typeof createProviders
    >[0]["browse"],
  });
  const details = () =>
    providers.handle(
      new Request(
        `http://localhost/api/providers/soundcloud/items?url=${encodeURIComponent(trackUrl)}`
      )
    );
  try {
    const response = await providers.handle(
      new Request("http://localhost/api/providers/soundcloud/items?q=artist")
    );
    const search = await response.json();
    const answer = await details();
    const page = await answer.json();
    assert.deepEqual(page, {
      title: "Track",
      item: search.items[0],
      items: search.items,
    });
    assert.equal(
      apiCalls,
      1,
      "Opening a search result must not resolve the track again"
    );
    now += 60_001;
    assert.equal(await statusOf(details()), 200);
    assert.equal(apiCalls, 2, "Expired metadata must still be refreshed");
  } finally {
    providers.close();
  }
});
