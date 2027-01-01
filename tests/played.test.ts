import { expect, test } from "bun:test";

import {
  continueCaption,
  timeLeft,
} from "../src/client/sections/home/continue";
import {
  playedCaption,
  playedIn,
  playedOnce,
} from "../src/client/sections/saved/played";
import type { HistoryItem } from "../src/shared/viewing";

const now = new Date("2026-12-31T20:00").getTime();
const hour = 3_600_000,
  day = 24 * hour;
const item = (
  title: string,
  url: string,
  ago: number,
  rest: Partial<HistoryItem> = {}
) =>
  ({
    mediaId: url,
    title,
    url,
    position: 0,
    duration: 1800,
    watched: true,
    playable: true,
    lastPlayedAt: now - ago,
    sourceLabel: "Example",
    ...rest,
  }) as HistoryItem;
const episode = (
  number: number,
  ago: number,
  site = "streamingcommunityz.example"
) =>
  item(
    `S01E0${number} · Part ${number}`,
    `https://${site}/it/watch/77?e=${900 + number}`,
    ago,
    {
      subtitle: "Harbour",
    }
  );

test("Played says a series once in each stretch, with the episodes of it, and a film once at all", () => {
  const film = item(
    "A film",
    "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    3 * hour
  );
  const again = {
    ...film,
    mediaId: "again",
    url: `${film.url}&t=9`,
    lastPlayedAt: now - 9 * day,
  };
  const stretches = playedIn(
    [episode(3, hour), film, episode(2, 2 * hour), episode(1, 8 * day), again],
    now
  );
  expect(
    stretches.map(({ stretch, played }) => [
      stretch,
      played.map((one) => one.length),
    ])
  ).toEqual([
    ["Today", [2, 1]],
    ["Last 30 days", [1]],
  ]);
  const [harbour] = stretches[0]?.played ?? [];
  expect(harbour && playedCaption(harbour)).toEqual({
    title: "Harbour",
    meta: "S1 E2, E3",
  });
});

test("an episode played at a site's old and its new address is one", () => {
  const moved = episode(1, day, "streamingcommunity.example");
  expect(playedOnce([episode(1, hour), moved])).toHaveLength(1);
});

test("a programme of every day is one thing, however its episodes are filed", () => {
  const news = (title: string, ago: number) =>
    item(title, `https://www.raiplay.it/video/2026/12/${title}.html`, ago, {
      subtitle: "News",
    });
  expect(
    playedOnce([news("News - Monday", hour), news("News - Tuesday", day)])
  ).toHaveLength(1);
});

test("Continue says how much is left, and which one is the next episode", () => {
  const left = { ...episode(2, hour), position: 600, watched: false };
  expect(continueCaption(left)).toEqual({
    title: "Harbour",
    meta: "S1 E2, Part 2, 20 min left",
  });
  expect(timeLeft({ ...episode(3, 0), lastPlayedAt: null })).toBe(
    "next episode"
  );
});

test("episodes of any site that has series are one thing, by the series' name", () => {
  const collection = {
    title: "Harbour",
    url: "https://www.animeunity.so/anime/12-harbour",
  };
  const part = (number: number, ago: number) =>
    item(
      `Episode ${number}`,
      `https://www.animeunity.so/anime/12-harbour/${number}`,
      ago,
      {
        collection,
      }
    );
  const [harbour, ...others] = playedOnce([part(2, hour), part(1, day)]);
  expect(others).toEqual([]);
  expect(harbour && playedCaption(harbour)).toEqual({
    title: "Harbour",
    meta: "2 episodes",
  });
});
