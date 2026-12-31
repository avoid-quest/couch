import { expect, test } from "bun:test";
import { createOftenPlayed } from "../src/server/often-played";
import { playbackMediaId } from "../src/server/progress";
import { openStore } from "../src/server/store";
import type { QueueEntry } from "../src/shared/protocol";
import type { ProviderItem } from "../src/shared/providers";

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
  collection: { title: "Season 2", url: `${origin}/it/titles/42-show/season-2` },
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
    often: async (saved: ProviderItem[] = []) =>
      (await often(saved)).map(({ title, url }) => [title, url]),
    items: often,
    play(part: Partial<QueueEntry>, daysAgo: number, position = 700) {
      const entry = { id: "entry", title: "Any", source: "", ...part };
      const mediaId = playbackMediaId(entry) ?? "";
      const lastPlayedAt = today - daysAgo * day;
      const progress = { position, duration: 3000, watched: false, lastPlayedAt };
      store.saveProgress("household", { mediaId, title: "Any", ...progress }, entry);
    },
    close: () => store.close(),
  };
}

test("New follows what the house played three things of this month, what it played most first", async () => {
  const { often, play, close } = house();
  for (const number of [1, 2, 3]) play(video("calm", number), number);
  for (const number of [1, 2]) play(video("seldom", number), number);
  for (const number of [1, 2, 3, 4]) play(video("lastyear", number), 40);
  // Skipped in the first minute.
  for (const number of [1, 2, 3, 4]) play(video("zapped", number), 1, 20);
  for (const number of [1, 2, 3, 4]) play(song(number), 1);
  // One series, though its site moved.
  for (const number of [1, 2]) play(episode(number), 5);
  for (const number of [3, 4]) play(episode(number, "https://streamingcommunity.example"), 2);
  expect(await often()).toEqual([
    ["Show", "https://streamingcommunity.example/it/titles/42-show"],
    ["calm", "https://www.twitch.tv/calm"],
  ]);
  close();
});

test("what is saved isn't followed twice, also where its site had another address", async () => {
  const { often, items, play, pass, close } = house();
  for (const number of [1, 2, 3]) play(episode(number, "https://streamingcommunity.example"), 1);
  const [show] = await items([]);
  if (!show) throw new Error("The series is missing.");
  const saved = { ...show, url: `${site}/it/titles/42-show` };
  // Within the hour, and as it's worked out anew.
  expect(await often([saved])).toEqual([]);
  pass(day);
  expect(await often([saved])).toEqual([]);
  close();
});

test("New asks at most twelve more pages in an hour, whatever is played in it", async () => {
  const { often, play, pass, close } = house();
  const channels = Array.from({ length: 20 }, (_, index) => "c".repeat(index + 4));
  for (const channel of channels) for (const number of [1, 2, 3]) play(video(channel, number), 2);
  const first = await often();
  expect(first).toHaveLength(12);
  for (const channel of channels.slice(12))
    for (const number of [4, 5]) play(video(channel, number), 0);
  expect(await often()).toEqual(first);
  pass(day / 24);
  expect(await often()).not.toEqual(first);
  close();
});
