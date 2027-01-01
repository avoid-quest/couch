import { expect, test } from "bun:test";

import {
  createYouTubeBrowser,
  createYouTubePlaylistLoader,
} from "../src/server/providers/youtube";

const url = "https://www.youtube.com/channel/UC4eYXhJI4-7wSWc8UNRwD4A";
const avatar = "https://yt3.googleusercontent.com/avatar=s900";

const channel = {
  id: "UC4eYXhJI4-7wSWc8UNRwD4A",
  type: "collection",
  kind: "channel",
  source: "youtube",
  title: "NPR Music",
  url,
} as const;
const video = (id: string, title: string) =>
  ({
    id,
    title,
    url: `https://www.youtube.com/watch?v=${id}`,
    source: "youtube",
    kind: "video",
    type: "media",
  }) as const;
test("A channel's page, and a Save made there, name the channel rather than its ID", async () => {
  const browse = createYouTubeBrowser((source, offset, limit) =>
    Promise.try(() => {
      expect([source.url, offset, limit]).toEqual([url, 0, 1]);
      return {
        collection: { ...channel, images: [{ url: avatar }] },
        items: [],
      };
    })
  );
  const page = await browse({ url });
  expect([page.title, page.item?.title, page.item?.thumbnail]).toEqual([
    "NPR Music",
    "NPR Music",
    avatar,
  ]);
  expect(page.items.map((item) => item.title)).toEqual([
    "Videos",
    "Playlists",
    "Shorts",
    "Live streams",
  ]);
});

test("channel search and browse preserve the same title and URL", async () => {
  const search = await createYouTubeBrowser(() =>
    Promise.try(() => ({
      items: [
        { ...channel, images: [{ url: "https://ytimg.com.evil.example/a" }] },
        video("abcdefghijk", "A concert"),
      ],
    }))
  )({ query: "concerts" });
  expect(search.title).toBe("concerts");
  expect(search.items[0]?.thumbnail).toBeUndefined();
  expect(search.items.map((item) => item.title)).toEqual([
    "NPR Music",
    "A concert",
  ]);
  expect(search.items[0]?.url).toBe(url);
});

test.each([
  "@nprmusic",
  "channel/UC4eYXhJI4-7wSWc8UNRwD4A",
  "c/nprmusic",
  "user/nprmusic",
])("Play and Queue on saved %s load its Videos section", async (path) => {
  const source = `https://www.youtube.com/${path}`;
  const calls: unknown[] = [];
  const load = createYouTubePlaylistLoader((target, offset, limit) =>
    Promise.try(() => {
      calls.push([target.url, offset, limit]);
      return {
        collection: channel,
        items: [video("abcdefghijk", "First"), video("lmnopqrstuv", "Second")],
      };
    })
  );
  const page = await load(source);
  expect(calls).toEqual([[`${source}/videos`, 0, 500]]);
  expect(page.items.map((item) => item.url)).toEqual([
    "https://www.youtube.com/watch?v=abcdefghijk",
    "https://www.youtube.com/watch?v=lmnopqrstuv",
  ]);
  expect(page.items.map((item) => item.title)).toEqual(["First", "Second"]);
});
