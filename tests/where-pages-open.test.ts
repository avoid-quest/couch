import { expect, test } from "bun:test";

import { readCollectionSearch } from "../src/client/collection-pagination";
import { collectionLocation } from "../src/client/detail-navigation";
import { partToOpen } from "../src/client/sections/find/Parts";
import { watchedChannel } from "../src/client/sections/find/search-hits";
import { isLiveNow } from "../src/client/sections/home/HomeSources";
import { tabToOpen } from "../src/client/sections/saved/saved-tabs";
import { archiveOf } from "../src/client/show-archive";
import type { ProviderItem } from "../src/shared/providers";
import type { HistoryItem } from "../src/shared/viewing";
import { standIn } from "./values.fixture";

const channel = "https://www.youtube.com/@example";
const part = (title: string, url: string) =>
  ({
    id: url,
    provider: "youtube",
    kind: "collection",
    title,
    url,
  }) satisfies ProviderItem;
const videos = part("Videos", `${channel}/videos`),
  shorts = part("Shorts", `${channel}/shorts`);
const playedFrom = (url: string) =>
  standIn<HistoryItem>({ collection: { title: "", url } });

test("a channel opens on its videos, and a series on the season somebody is in", () => {
  expect(partToOpen([videos, shorts], [])).toBe(videos.url);
  const seasons = [1, 2, 3].map((season) =>
    part(
      `Season ${season}`,
      `https://streamingcommunityz.example/it/titles/77-harbour/season-${season}`
    )
  );
  const [first, second] = seasons;
  const played = [
    playedFrom("https://elsewhere.example/list"),
    playedFrom(
      "https://streamingcommunity.example/it/titles/77-harbour/season-2"
    ),
    playedFrom(first?.url ?? ""),
  ];
  expect(partToOpen(seasons, played)).toBe(second?.url);
  expect(partToOpen([], played)).toBeUndefined();
});

const target = (item: Parameters<typeof archiveOf>[0]) =>
  new URL(archiveOf(item).href, "http://couch.test").searchParams.get("url");
test("a show's title leads to all its episodes; an episode of nobody's show leads to itself", () => {
  const url =
    "https://www.nts.live/shows/harbour/episodes/harbour-31st-december-2026";
  const show = { title: "Harbour", url: "https://www.nts.live/shows/harbour" };
  const episode = {
    kind: "media",
    title: "Harbour, 31 December",
    url,
  } as const;
  expect(target({ ...episode, collection: show })).toBe(show.url);
  expect(target({ kind: "collection", ...show })).toBe(show.url);
  const guests = { title: "Guests", url: "https://www.nts.live/shows/guests" };
  expect(target({ ...episode, collection: guests })).toBe(url);
  expect(
    archiveOf({ ...episode, collection: guests }).collection
  ).toBeUndefined();
});

const from = (title: string, id: string) =>
  standIn<HistoryItem>({
    creator: { title, url: `https://www.youtube.com/channel/${id}` },
  });
test("Search leads with the channel that is asked for by name and watched often, not with the one watched most", () => {
  const often = from("Harbour Films", "UC1111111111111111111111");
  const most = from("Kitchen Radio", "UC2222222222222222222222");
  const played = [most, often, most, often, most];
  expect(watchedChannel("harbour films", played)?.title).toBe("Harbour Films");
  expect(watchedChannel("harbour films", [often])).toBeUndefined();
  expect(watchedChannel("sunrise", played)).toBeUndefined();
});

test("Saved opens on what was played only while nothing is saved", () => {
  expect(tabToOpen(0, 3)).toBe("played");
  expect(tabToOpen(2, 3)).toBe("all");
  expect(tabToOpen(0, 0)).toBe("all");
});

test("a source's row on Home shows who is live now, not everybody who was saved", () => {
  const twitch = { ...videos, provider: "twitch", kind: "channel" } as const;
  expect(isLiveNow({ ...twitch, live: true })).toBe(true);
  expect(isLiveNow({ ...twitch, live: false })).toBe(false);
  expect(isLiveNow(videos)).toBe(false);
});

test("the part somebody opened and what they look for in it are in the page's address", () => {
  const item = { provider: "youtube", url: channel } as const;
  const { searchParams } = new URL(
    collectionLocation(item, { part: "/@example/playlists", filter: "live" }),
    "http://couch.test"
  );
  expect(readCollectionSearch(Object.fromEntries(searchParams))).toMatchObject({
    url: channel,
    part: "/@example/playlists",
    filter: "live",
  });
});

test("an address with a source, a list or a place that isn't one opens without it", () => {
  const nothing = { provider: undefined, url: undefined, cursors: [], page: 1 };
  for (const search of [
    {},
    { provider: "elsewhere", url: 7, cursors: "abc", page: "2" },
    { provider: ["youtube"], url: "x".repeat(4097), cursors: {}, page: -1 },
    { provider: "toString", cursors: ["a", ""], page: 1.5 },
    { cursors: Array.from({ length: 101 }, () => "a"), page: 10_001 },
    { cursors: ["a", 7] },
    { cursors: ["a", ["b"]] },
    { cursors: ["a".repeat(4097)] },
    { page: 0 },
  ])
    expect(readCollectionSearch(search)).toMatchObject(nothing);
  expect(
    readCollectionSearch({ provider: "bandcamp", url: channel })
  ).toMatchObject({ provider: undefined, url: channel });
  const whole = { url: channel, cursors: ["a", "b".repeat(4096)], page: 2 };
  expect(readCollectionSearch({ provider: "youtube", ...whole })).toMatchObject(
    { provider: "youtube", ...whole }
  );
  for (const url of [undefined, ""])
    expect(
      readCollectionSearch({ provider: "youtube", url, page: 10_000 })
    ).toMatchObject({ provider: "youtube", page: 10_000 });
});

test("what an address says about the page before it is taken only as far as it fits", () => {
  const read = (context: unknown, provider = "youtube") =>
    readCollectionSearch({ provider, url: channel, context }).context;
  const list = { title: "Videos", url: `${channel}/videos` };
  const holder = { title: "Example", url: channel };
  const whole = { ...list, parent: holder, index: 3 };
  expect(read(whole)).toEqual(whole);
  expect(read({ ...list, index: 0 })).toEqual({ ...list, index: 0 });
  for (const broken of [
    null,
    "Videos",
    { title: "Videos" },
    { url: list.url },
    { ...list, title: 7 },
    { ...list, title: ["Videos"] },
    { ...list, title: "" },
    { ...list, title: "x".repeat(301) },
    { ...list, title: "Vid\u0000eos" },
    { ...list, url: 7 },
    { ...list, url: "https://khruangbin.bandcamp.com" },
    { ...list, url: `${list.url}?${"x".repeat(4096)}` },
  ]) {
    expect(read(broken)).toBeUndefined();
    expect(read({ ...list, parent: broken })).toEqual(list);
  }
  expect(read(list, "bandcamp")).toBeUndefined();
  for (const index of ["3", -1, 1.5, 1e9])
    expect(read({ ...list, index })).toEqual(list);
  expect(
    readCollectionSearch({ filter: "x".repeat(201), part: "y".repeat(301) })
  ).toMatchObject({ filter: "x".repeat(200), part: "y".repeat(300) });
  expect(readCollectionSearch({ filter: 7, part: [] })).toMatchObject({
    filter: "",
    part: "",
  });
});
