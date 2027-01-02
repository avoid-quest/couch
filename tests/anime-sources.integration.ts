import assert from "node:assert/strict";
import { test } from "node:test";

import { createContinuationResolver } from "../src/server/continuation";
import { createProviders } from "../src/server/providers";
import type { ProviderItem, ProviderPage } from "../src/shared/providers";
import { present, standIn, statusOf, bodyOf } from "./values.fixture";

type Browse = NonNullable<Parameters<typeof createProviders>[0]["browse"]>;

const sources = [
  {
    provider: "animesaturn",
    series: "https://animesaturn.ro/anime/example/",
    episodes: [
      "https://animesaturn.ro/example-episode-1/",
      "https://animesaturn.ro/example-episode-2/",
    ],
  },
  {
    provider: "animeunity",
    series: "https://www.animeunity.so/anime/12-example",
    episodes: [
      "https://www.animeunity.so/anime/12-example/5987",
      "https://www.animeunity.so/anime/12-example/5988",
    ],
  },
] as const;

for (const source of sources) {
  const item: ProviderItem = {
    id: "series",
    provider: source.provider,
    kind: "collection",
    title: "Example",
    url: source.series,
  };
  const page: ProviderPage = {
    item,
    title: item.title,
    items: source.episodes.map((url, index) => ({
      id: `episode-${index}`,
      provider: source.provider,
      kind: "media",
      title: `Episode ${index + 1}`,
      url,
      collection: { title: item.title, url: source.series, index },
    })),
  };

  void test(`${source.provider} routes browse, cache and save public collections`, async () => {
    let calls = 0;
    const providers = createProviders({
      databasePath: ":memory:",
      browse: standIn<Browse>({
        [source.provider]: () =>
          Promise.try(() => {
            calls++;
            return page;
          }),
      }),
    });
    try {
      const request = () =>
        new Request(
          `http://localhost/api/providers/${source.provider}/items?${new URLSearchParams({ url: source.series })}`
        );
      for (let i = 0; i < 2; i++) {
        const response = await providers.handle(request());
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), page);
      }
      assert.equal(calls, 1);
      const save = (url: string) =>
        providers.handle(
          new Request("http://localhost/api/providers/favorites", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item: { ...item, url } }),
          })
        );
      assert.equal(await statusOf(save(source.series)), 200);
      assert.equal(
        await statusOf(save("https://unrelated.example/anime/example/")),
        400
      );
      assert.equal(await statusOf(save(`${source.series}?token=private`)), 400);
      const { favorites } = await bodyOf<{ favorites: ProviderItem[] }>(
        providers.handle(
          new Request("http://localhost/api/providers/favorites")
        )
      );
      assert.equal(favorites[0]?.provider, source.provider);
      assert.equal(favorites[0]?.url, source.series);
    } finally {
      providers.close();
    }
  });

  void test(`${source.provider} continues only the selected anime and canonical episode`, async () => {
    const resolve = createContinuationResolver((provider, url) =>
      Promise.try(() => {
        assert.equal(provider, source.provider);
        assert.equal(url, source.series);
        return page;
      })
    );
    const first = present(page.items[0]);
    for (const url of [
      first.url,
      first.url.replace("https:", "http:").replace("www.", ""),
    ]) {
      const continuation = await resolve(
        {
          id: "playing",
          title: first.title,
          source: `web:${url}`,
          collection: first.collection,
        },
        new AbortController().signal
      );
      assert.deepEqual(
        continuation?.entries.map((entry) => entry.source),
        [`web:${source.episodes[1]}`]
      );
    }
    assert.equal(
      await resolve(
        {
          id: "foreign",
          title: first.title,
          source: `web:${first.url.replace("example", "other")}`,
          collection: first.collection,
        },
        new AbortController().signal
      ),
      null
    );
  });
}
