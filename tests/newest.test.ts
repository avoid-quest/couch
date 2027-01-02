import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createNewest } from "../src/server/newest";
import { createProviders } from "../src/server/providers";
import { catalogueTransport } from "../src/server/providers/http";
import { newestYouTube } from "../src/server/providers/youtube";
import { openDatabase } from "../src/server/sqlite";
import type { ProviderItem } from "../src/shared/providers";
import { bodyOf } from "./values.fixture";

const titlesOf = async (found: Promise<{ titles: string[] }>) => {
  const { titles } = await found;
  return titles;
};

const hour = 60 * 60_000;
const day = 24 * hour;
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

const undated = (name: string): ProviderItem => ({
  ...track(name, 0),
  publishedAt: undefined,
});

function couch(
  follows: string[],
  answers: Record<string, ProviderItem[] | Error>,
  isWhole = false,
  databasePath = ":memory:"
) {
  const asked: string[] = [];
  let time = today;
  let settled = Promise.withResolvers<void>();
  const newest = createNewest({
    databasePath,
    followed: () => follows.map(channel),
    read: ({ id }) =>
      Promise.try(() => {
        asked.push(id);
        const answer = answers[id];
        if (answer instanceof Error) throw answer;
        return { items: answer ?? [], isWhole };
      }),
    onChange: () => settled.resolve(),
    now: () => time,
  });
  const look = async () => {
    const response = await newest.handle(
      new Request("http://couch.test/api/new")
    );
    const { items, isReading } = await bodyOf<{
      items: ProviderItem[];
      isReading: boolean;
    }>(response);
    return {
      titles: items.map((item) => item.title),
      dates: items.map((item) => item.publishedAt),
      isReading,
    };
  };
  return {
    asked,
    look,
    lookTwice: async () => {
      settled = Promise.withResolvers<void>();
      await look();
      await Promise.race([settled.promise, Bun.sleep(5)]);
      await Bun.sleep(0);
      return look();
    },
    pass: (ms: number) => void (time += ms),
    close: () => newest.close(),
  };
}

test("New has the latest from everything followed, and no channel fills it by itself", async () => {
  const { look, lookTwice, close } = couch(["busy", "calm", "gone"], {
    busy: [1, 2, 3, 4, 5].map((days) => track(`busy-${days}`, days / 10)),
    calm: [
      track("calm-old", 200),
      track("calm-new", 2),
      track("calm-planned", -1),
    ],
    gone: [track("gone-long-ago", 400)],
  });
  expect(await look()).toMatchObject({ titles: [], isReading: true });
  expect(await lookTwice()).toMatchObject({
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
  const { titles } = await lookTwice();
  expect(titles).toEqual(["works", "breaks"]);
  await lookTwice();
  expect(asked).toHaveLength(4);
  close();
});

test("New goes on after the computer's clock was wrong and is put right", async () => {
  const answers = { page: ["b", "a"].map(undated) };
  const { asked, lookTwice, pass, close } = couch(["page"], answers);
  await lookTwice();
  pass(365 * day);
  answers.page = ["c", "b", "a"].map(undated);
  const { titles } = await lookTwice();
  expect(titles).toEqual(["c"]);
  pass(-365 * day);
  expect(await titlesOf(lookTwice())).toEqual(["c"]);
  expect(asked).toHaveLength(3);
  await lookTwice();
  expect(asked).toHaveLength(3);
  pass(hour);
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
  const { titles } = await look();
  expect(titles).toEqual(["stays"]);
  close();
});

test("without dates the first read remembers, a later one shows what appeared, and real dates win once they come", async () => {
  const answers: Record<string, ProviderItem[] | Error> = {
    channel: ["c", "b", "a"].map(undated),
  };
  const { lookTwice, pass, close } = couch(["channel"], answers);
  expect(await lookTwice()).toMatchObject({ titles: [], isReading: false });
  pass(hour);
  answers.channel = ["e", "d", "c", "b"].map(undated);
  expect(await lookTwice()).toMatchObject({
    titles: ["e", "d"],
    dates: [undefined, undefined],
  });
  pass(hour);
  answers.channel = [
    track("e", 1),
    track("d", 90),
    track("c", 2),
    track("b", 50),
  ];
  const dated = await lookTwice();
  expect(dated.titles).toEqual(["e", "c"]);
  expect(dated.dates).toEqual([
    track("e", 1).publishedAt,
    track("c", 2).publishedAt,
  ]);
  pass(hour);
  answers.channel = ["f", "e", "d", "c", "b"].map(undated);
  const again = await lookTwice();
  expect(again.titles).toEqual(["f", "e", "c"]);
  expect(again.dates).toEqual([undefined, ...dated.dates]);
  close();
});

test("an old one that moves up into a list that goes on isn't new; in a whole one everything unknown is", async () => {
  for (const [isWhole, shown] of [
    [false, []],
    [true, ["older"]],
  ] as const) {
    const answers = { page: ["c", "b", "a"].map(undated) };
    const { lookTwice, pass, close } = couch(["page"], answers, isWhole);
    await lookTwice();
    pass(hour);
    answers.page = ["c", "a", "older"].map(undated);
    const { titles } = await lookTwice();
    expect(titles).toEqual([...shown]);
    pass(hour);
    answers.page = ["c", "b", "a"].map(undated);
    expect(await titlesOf(lookTwice())).toEqual([]);
    close();
  }
});

test("a label's new release is new though it has hundreds, and what it has isn't new again", async () => {
  const old = Array.from({ length: 500 }, (_, index) =>
    undated(`old-${index}`)
  );
  const answers = { label: old };
  const { lookTwice, pass, close } = couch(["label"], answers, true);
  await lookTwice();
  pass(hour);
  answers.label = [undated("release"), ...old];
  const { titles } = await lookTwice();
  expect(titles).toEqual(["release"]);
  pass(hour);
  expect(await titlesOf(lookTwice())).toEqual(["release"]);
  close();
});

test("a page taken out of Saved and put back within the hour keeps its news, also without dates", async () => {
  const follows = ["stays", "back"];
  const answers = { stays: [track("stays", 1)], back: [undated("old")] };
  const { look, lookTwice, pass, close } = couch(follows, answers);
  await lookTwice();
  pass(hour);
  answers.back = [undated("appeared"), undated("old")];
  const { titles } = await lookTwice();
  expect(titles).toEqual(["appeared", "stays"]);
  pass(3 * hour);
  follows.pop();
  expect(await titlesOf(lookTwice())).toEqual(["stays"]);
  pass(hour / 2);
  follows.push("back");
  expect(await titlesOf(look())).toEqual(["appeared", "stays"]);
  follows.pop();
  await lookTwice();
  pass(hour);
  await lookTwice();
  follows.push("back");
  expect(await titlesOf(lookTwice())).toEqual(["stays"]);
  close();
});

test("an item twice in one answer is new once, with the date one of them has", async () => {
  const { lookTwice, close } = couch(["page"], {
    page: [track("video", 1), undated("video")],
  });
  const { titles, dates } = await lookTwice();
  expect(titles).toEqual(["video"]);
  expect(dates).toEqual([track("video", 1).publishedAt]);
  close();
});

const episode = (
  title: string,
  number: number,
  show: number,
  daysAgo: number
): ProviderItem => ({
  ...track(title, daysAgo),
  provider: "streamingcommunity",
  url: `https://streamingcommunityz.rip/it/watch/${show}?e=${number}`,
});
test("a series is new once, at its newest episode, whichever season it is in", async () => {
  const { lookTwice, close } = couch(["show", "other"], {
    show: [
      episode("S01E09", 1, 42, 3),
      episode("S02E01", 2, 42, 2),
      episode("S02E02", 3, 42, 1),
    ],
    other: [episode("S05E01", 4, 7, 2.5)],
  });
  const { titles } = await lookTwice();
  expect(titles).toEqual(["S02E02", "S05E01"]);
  close();
});

test("a page that fails at first remembers at its first answer", async () => {
  const answers: Record<string, ProviderItem[] | Error> = {
    page: new Error("503"),
  };
  const { lookTwice, pass, close } = couch(["page"], answers, true);
  await lookTwice();
  pass(hour);
  answers.page = ["b", "a"].map(undated);
  const { titles } = await lookTwice();
  expect(titles).toEqual([]);
  close();
});

const realFetch = catalogueTransport.fetch;
afterEach(() => {
  catalogueTransport.fetch = realFetch;
});
test("a YouTube channel's feed gives its videos with their dates, without Shorts", async () => {
  const asked: string[] = [];
  const feed = await Bun.file(
    `${import.meta.dir}/fixtures/youtube-channel-feed.xml`
  ).text();
  catalogueTransport.fetch = Object.assign(
    (input: string | URL | Request) =>
      Promise.try(() => {
        asked.push(input instanceof Request ? input.url : String(input));
        return new Response(feed, {
          headers: { "Content-Type": "text/xml; charset=UTF-8" },
        });
      }),
    { preconnect: () => {} }
  );
  const items = await newestYouTube(
    "https://www.youtube.com/channel/UC3I2GFN_F8WudD_2jUZbojA"
  );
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

test("with YouTube's feeds down a channel's Videos are read, and no other channel waits for its feed", async () => {
  const feeds: string[] = [];
  const lists: string[] = [];
  catalogueTransport.fetch = Object.assign(
    (input: string | URL | Request) =>
      Promise.try(() => {
        feeds.push(input instanceof Request ? input.url : String(input));
        return new Response("Error 503", { status: 503 });
      }),
    { preconnect: () => {} }
  );
  const video = { ...track("video", 0), publishedAt: undefined };
  const list = ({ url = "" }) =>
    Promise.try(() => {
      lists.push(url);
      return {
        items: [
          video,
          { ...video, id: "playlist", kind: "collection" as const },
        ],
      };
    });
  const providers = createProviders({
    databasePath: ":memory:",
    browse: {
      youtube: list,
      twitch: list,
      raiplay: list,
      bandcamp: list,
      soundcloud: list,
      streamingcommunity: list,
      movies123: list,
      animesaturn: list,
      animeunity: list,
      mixcloud: list,
      archives: list,
      spotify: list,
    },
  });
  const signal = new AbortController().signal;
  const urls = ["UC3I2GFN_F8WudD_2jUZbojA", "UC4eYXhJI4-7wSWc8UNRwD4A"].map(
    (id) => `https://www.youtube.com/channel/${id}`
  );
  for (const url of urls) {
    const page = { ...channel(url), provider: "youtube" as const, url };
    expect(await providers.latest(page, signal)).toEqual({
      items: [video],
      isWhole: false,
    });
  }
  expect(lists).toEqual(urls.map((url) => `${url}/videos`));
  expect(new Set(feeds).size).toBe(1);
  providers.close();
});

async function latestOf(
  page: ProviderItem,
  pages: Record<string, ProviderItem[]>
) {
  const read = ({ url = "" }) =>
    Promise.resolve({
      item: { ...page, url },
      items: pages[url] ?? [],
    });
  const providers = createProviders({
    databasePath: ":memory:",
    browse: {
      youtube: read,
      twitch: read,
      raiplay: read,
      bandcamp: read,
      soundcloud: read,
      streamingcommunity: read,
      movies123: read,
      animesaturn: read,
      animeunity: read,
      mixcloud: read,
      archives: read,
      spotify: read,
    },
  });
  const { items } = await providers.latest(page, new AbortController().signal);
  providers.close();
  return items;
}

const readShow = (origin: string) => {
  const url = `${origin}/it/titles/42-show`;
  const series = {
    ...channel("show"),
    provider: "streamingcommunity" as const,
    url,
  };
  const season = (number: number): ProviderItem => ({
    ...series,
    id: `season-${number}`,
    kind: "collection",
    title: `Season ${number}`,
    url: `${url}/season-${number}`,
  });
  const episodes = [1, 2].map((number) => ({
    ...undated(`S02E0${number}`),
    url: `${origin}/it/watch/42?e=20${number}`,
    id: `${origin} ${number}`,
  }));
  return latestOf(series, {
    [url]: [season(1), season(2)],
    [season(2).url]: episodes,
  });
};
test("a StreamingCommunity series' news are in its latest season, the last episode first, the same after its site moved", async () => {
  const before = await readShow("https://streamingcommunityz.rip");
  expect(before.map(({ title }) => title)).toEqual(["S02E02", "S02E01"]);
  const after = await readShow("https://streamingcommunity.example");
  expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
});

test("a Twitch channel's recordings are new, not what it streams now", async () => {
  const page = { ...channel("streamer"), provider: "twitch" as const };
  const live = { ...track("live", 0), live: true };
  const items = await latestOf(page, {
    [page.url]: [live, track("recording", 1)],
  });
  expect(items.map(({ title }) => title)).toEqual(["recording"]);
});

test("what New knew of a page and can't read stays as it is, and makes nothing old new", async () => {
  const folder = mkdtempSync(join(tmpdir(), "couch-new-"));
  const databasePath = join(folder, "couch.sqlite");
  const answers: Record<string, ProviderItem[] | Error> = {
    page: ["b", "a"].map(undated),
  };
  const first = couch(["page"], answers, true, databasePath);
  await first.lookTwice();
  first.close();
  const db = openDatabase(databasePath);
  const seen = () =>
    db.query<{ seen: string }>("SELECT seen FROM newest").get()?.seen;
  for (const unreadable of [
    "{bad",
    "null",
    "[]",
    '{"a":7,"b":{}}',
    '{"a":{"at":0},"b":{"at":"x"}}',
  ]) {
    db.query("UPDATE newest SET seen = ?").run(unreadable);
    const { lookTwice, pass, close } = couch(
      ["page"],
      answers,
      true,
      databasePath
    );
    pass(hour);
    answers.page = new Error("503");
    await lookTwice();
    expect(seen()).toBe(unreadable);
    pass(hour);
    answers.page = ["b", "a"].map(undated);
    const unchanged = await lookTwice();
    expect(unchanged.titles).toEqual([]);
    pass(hour);
    answers.page = ["c", "b", "a"].map(undated);
    const grown = await lookTwice();
    expect(grown.titles).toEqual(["c"]);
    db.query("UPDATE newest SET fresh = '[]'").run();
    close();
  }
  db.close();
  rmSync(folder, { recursive: true });
});
