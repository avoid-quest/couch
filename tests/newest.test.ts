import { afterEach, expect, test } from "bun:test";
import { createNewest } from "../src/server/newest";
import { catalogueTransport } from "../src/server/providers/http";
import { newestYouTube } from "../src/server/providers/youtube";
import type { ProviderItem } from "../src/shared/providers";

const day = 86_400_000;
const today = Date.parse("2026-12-31T12:00:00Z");
const channel = (name: string): ProviderItem => ({
  id: name,
  provider: "soundcloud",
  kind: "channel",
  title: name,
  url: `https://soundcloud.com/${name}`,
});
const track = (name: string, daysAgo: number): ProviderItem => ({
  id: name,
  provider: "soundcloud",
  kind: "media",
  title: name,
  url: `https://soundcloud.com/artist/${name}`,
  publishedAt: new Date(today - daysAgo * day).toISOString(),
});

/** A Couch that follows `follows`, whose sources answer with `answers`. */
function couch(follows: string[], answers: Record<string, ProviderItem[] | Error>) {
  const asked: string[] = [];
  let time = today;
  let settled = Promise.withResolvers<void>();
  const newest = createNewest({
    databasePath: ":memory:",
    followed: () => follows.map(channel),
    read: async ({ id }) => {
      asked.push(id);
      const answer = answers[id];
      if (answer instanceof Error) throw answer;
      return answer ?? [];
    },
    onChange: () => settled.resolve(),
    now: () => time,
  });
  const look = async () => {
    const answer = await newest.handle(new Request("http://couch.test/api/new")).json();
    const { items, isReading } = answer as { items: ProviderItem[]; isReading: boolean };
    return { titles: items.map((item) => item.title), isReading };
  };
  return {
    asked,
    look,
    /** Looks, and looks again once Core has read what was due. */
    lookTwice: async () => {
      settled = Promise.withResolvers<void>();
      await look();
      await Promise.race([settled.promise, Bun.sleep(5)]);
      await Bun.sleep(0);
      return look();
    },
    pass: (ms: number) => void (time += ms),
    close: newest.close,
  };
}

test("New has the latest from everything followed, and no channel fills it by itself", async () => {
  const { look, lookTwice, close } = couch(["busy", "calm", "gone"], {
    busy: [1, 2, 3, 4, 5].map((days) => track(`busy-${days}`, days / 10)),
    calm: [track("calm-old", 200), track("calm-new", 2), track("calm-planned", -1)],
    gone: [track("gone-long-ago", 400)],
  });
  expect(await look()).toEqual({ titles: [], isReading: true });
  expect(await lookTwice()).toEqual({
    titles: ["busy-1", "busy-2", "busy-3", "calm-new"],
    isReading: false,
  });
  close();
});

test("each source is asked at most once an hour, also one that doesn't answer, which keeps what it said", async () => {
  const answers: Record<string, ProviderItem[] | Error> = {
    works: [track("works", 1)],
    breaks: [track("breaks", 2)],
  };
  const { asked, lookTwice, pass, close } = couch(["works", "breaks"], answers);
  await lookTwice();
  await lookTwice();
  expect(asked).toEqual(["works", "breaks"]);
  answers.breaks = new Error("503");
  pass(59 * 60_000);
  await lookTwice();
  expect(asked).toHaveLength(2);
  pass(60_000);
  expect((await lookTwice()).titles).toEqual(["works", "breaks"]);
  await lookTwice();
  expect(asked).toHaveLength(4);
  close();
});

test("what nobody follows any more leaves New", async () => {
  const follows = ["stays", "goes"];
  const { look, lookTwice, close } = couch(follows, {
    stays: [track("stays", 1)],
    goes: [track("goes", 1)],
  });
  await lookTwice();
  follows.pop();
  expect((await look()).titles).toEqual(["stays"]);
  close();
});

const realFetch = catalogueTransport.fetch;
afterEach(() => {
  catalogueTransport.fetch = realFetch;
});
test("a YouTube channel's feed gives its videos with their dates, without Shorts", async () => {
  const asked: string[] = [];
  const feed = await Bun.file(`${import.meta.dir}/fixtures/youtube-channel-feed.xml`).text();
  catalogueTransport.fetch = Object.assign(
    async (input: string | URL | Request) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return new Response(feed, { headers: { "Content-Type": "text/xml; charset=UTF-8" } });
    },
    { preconnect: () => {} },
  );
  const items = await newestYouTube("https://www.youtube.com/channel/UC3I2GFN_F8WudD_2jUZbojA");
  expect(asked).toEqual([
    "https://www.youtube.com/feeds/videos.xml?channel_id=UC3I2GFN_F8WudD_2jUZbojA",
  ]);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: "media",
    url: "https://www.youtube.com/watch?v=4VoUofxlNsE",
    publishedAt: "2026-12-30T16:00:12.000Z",
    creator: { title: "KEXP" },
  });
  expect(items[0]?.collection).toBeUndefined();
});
