import { expect, test } from "bun:test";

import { createNewest } from "../src/server/newest";
import { createOftenPlayed } from "../src/server/often-played";
import { playbackMediaId } from "../src/server/progress";
import { createProviders } from "../src/server/providers";
import { openStore } from "../src/server/store";
import type { QueueEntry } from "../src/shared/protocol";
import type { ProviderItem } from "../src/shared/providers";
import { bodyOf } from "./values.fixture";

const day = 24 * 60 * 60_000;
const today = Date.parse("2026-12-31T12:00:00Z");
const site = "https://streamingcommunityz.rip";

const video = (channel: string, number: number): Partial<QueueEntry> => ({
  source: `web:https://www.twitch.tv/videos/${channel.length}${number}`,
  creator: { title: channel, url: `https://www.twitch.tv/${channel}` },
});
const episode = (number: number, origin = site): Partial<QueueEntry> => ({
  source: `web:${origin}/it/watch/42?e=${number}`,
  subtitle: "Show",
  collection: {
    title: "Season 2",
    url: `${origin}/it/titles/42-show/season-2`,
  },
});
const song = (number: number): Partial<QueueEntry> => ({
  source: `web:https://artist.bandcamp.com/track/song-${number}`,
  creator: { title: "Artist", url: "https://artist.bandcamp.com" },
});

function house() {
  const store = openStore(":memory:");
  let time = today;
  const often = createOftenPlayed(store, () => time);
  return {
    pass: (ms: number) => void (time += ms),
    often: async (saved: ProviderItem[] = []) => {
      const all = await often(saved);
      return all.map(({ title, url }) => [title, url]);
    },
    items: often,
    store,
    play: (
      part: Partial<QueueEntry>,
      daysAgo: number,
      position = 700,
      profile = "household"
    ) => {
      const entry = { id: "entry", title: "Any", source: "", ...part };
      const mediaId = playbackMediaId(entry) ?? "";
      const lastPlayedAt = today - daysAgo * day;
      const progress = {
        position,
        duration: 3000,
        watched: false,
        lastPlayedAt,
      };
      store.saveProgress(
        profile,
        { mediaId, title: "Any", ...progress },
        entry
      );
    },
    close: () => store.close(),
  };
}

test("New follows what the house played three things of this month, what it played most first", async () => {
  const { often, play, close } = house();
  for (const number of [1, 2, 3]) play(video("calm", number), number);
  for (const number of [1, 2]) play(video("seldom", number), number);
  for (const number of [1, 2, 3, 4]) play(video("lastyear", number), 40);
  for (const number of [1, 2, 3, 4]) play(video("zapped", number), 1, 20);
  for (const number of [1, 2, 3, 4]) play(song(number), 1);
  for (const number of [1, 2]) play(episode(number), 5);
  for (const number of [3, 4])
    play(episode(number, "https://streamingcommunity.example"), 2);
  expect(await often()).toEqual([
    ["Show", "https://streamingcommunity.example/it/titles/42-show"],
    ["calm", "https://www.twitch.tv/calm"],
  ]);
  close();
});

test("what is saved isn't followed twice, also where its site had another address", async () => {
  const { often, items, play, pass, close } = house();
  for (const number of [1, 2, 3])
    play(episode(number, "https://streamingcommunity.example"), 1);
  const [show] = await items([]);
  if (!show) throw new Error("The series is missing.");
  const saved = { ...show, url: `${site}/it/titles/42-show` };
  expect(await often([saved])).toEqual([]);
  pass(day);
  expect(await often([saved])).toEqual([]);
  close();
});

test("New asks at most twelve more pages in an hour, whatever is played in it", async () => {
  const { often, play, pass, close } = house();
  const channels = Array.from({ length: 20 }, (_, index) =>
    "c".repeat(index + 4)
  );
  for (const channel of channels)
    for (const number of [1, 2, 3]) play(video(channel, number), 2);
  const first = await often();
  expect(first).toHaveLength(12);
  for (const channel of channels.slice(12))
    for (const number of [4, 5]) play(video(channel, number), 0);
  expect(await often()).toEqual(first);
  pass(day / 24);
  expect(await often()).not.toEqual(first);
  close();
});

test("one thing at several addresses, or seen by several people, is one", async () => {
  const { often, play, close } = house();
  for (const origin of [
    site,
    "https://streamingcommunity.example",
    "https://streamingcommunity.test",
  ])
    play(episode(1, origin), 1);
  for (const person of ["household", "ada", "bruno"])
    play(video("streamer", 1), 1, 700, person);
  expect(await often()).toEqual([]);
  for (const number of [2, 3]) play(video("streamer", number), 1);
  expect(await often()).toEqual([]);
  close();
});

test("a series whose season is saved isn't followed too", async () => {
  const { items, play, close } = house();
  for (const number of [1, 2, 3]) play(episode(number), 1);
  const [show] = await items([]);
  if (!show) throw new Error("The series is missing.");
  expect(await items([{ ...show, url: `${show.url}/season-2` }])).toEqual([]);
  close();
});

test("a Played that can't be read once leaves New what is saved, and is read again", async () => {
  const { store, play, close } = house();
  for (const number of [1, 2, 3]) play(video("calm", number), 1);
  let isBroken = true;
  const often = createOftenPlayed(
    {
      ...store,
      playedSince: (...given) => {
        if (isBroken) throw new Error("disk I/O error");
        return store.playedSince(...given);
      },
    },
    () => today
  );
  expect(await often([])).toEqual([]);
  isBroken = false;
  const all = await often([]);
  expect(all.map(({ title }) => title)).toEqual(["calm"]);
  close();
});

test("saving what the house plays often keeps its new episodes in New, and what was saved keeps its place", async () => {
  const { items: often, play, close } = house();
  for (const number of [1, 2, 3]) play(episode(number), 1);
  const providers = createProviders({ databasePath: ":memory:" });
  const save = async (
    item: Pick<ProviderItem, "provider" | "kind" | "title" | "url">
  ) => {
    const answer = await providers.handle(
      new Request("http://couch.test/api/providers/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item }),
      })
    );
    const { item: kept } = await bodyOf<{ item: { id: string } }>(answer);
    return kept.id;
  };
  let time = today;
  let listed = ["old"];
  let settled = Promise.withResolvers<void>();
  const newest = createNewest({
    databasePath: ":memory:",
    followed: async () => {
      const saved = providers.publishers();
      return [...saved, ...(await often(saved))];
    },
    read: () =>
      Promise.resolve({
        items: listed.map((title) => ({
          id: title,
          provider: "streamingcommunity" as const,
          kind: "media" as const,
          title,
          url: `${site}/it/watch/42?e=${title.length}`,
        })),
        isWhole: true,
      }),
    onChange: () => settled.resolve(),
    now: () => time,
  });
  const look = async () => {
    const answer = await newest.handle(
      new Request("http://couch.test/api/new")
    );
    const { items } = await bodyOf<{ items: ProviderItem[] }>(answer);
    return items.map(({ title }) => title);
  };
  await look();
  await settled.promise;
  time += day / 24;
  listed = ["old", "appeared"];
  settled = Promise.withResolvers();
  await look();
  await settled.promise;
  expect(await look()).toEqual(["appeared"]);
  const url = "https://streamingcommunity.example/it/titles/42-show";
  await save({
    provider: "streamingcommunity",
    kind: "collection",
    title: "Show",
    url,
  });
  expect(await look()).toEqual(["appeared"]);
  newest.close();
  const kept = [
    await save({
      provider: "bandcamp",
      kind: "channel",
      title: "A",
      url: "https://a.bandcamp.com",
    }),
    await save({
      provider: "youtube",
      kind: "channel",
      title: "B",
      url: "https://www.youtube.com/channel/UC3I2GFN_F8WudD_2jUZbojA",
    }),
    await save({
      provider: "raiplay",
      kind: "collection",
      title: "C",
      url: "https://www.raiplay.it/programmi/Show/ContentSet-1.json",
    }),
  ];
  const published: unknown = providers.publishers().map(({ id }) => id);
  expect(published).toEqual(expect.arrayContaining(kept));
  providers.close();
  close();
});
