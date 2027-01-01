import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import { QueryClient } from "@tanstack/react-query";

import { providerPageQuery } from "../src/client/api/providers";
import {
  listsPlaying,
  nextEpisode,
  progressFor,
  seriesResumeFor,
} from "../src/client/sections/find/provider-progress";
import {
  mediaIdentity,
  providerMediaPage,
  type ProviderId,
  type ProviderPage,
} from "../src/shared/providers";
import type { HistoryItem } from "../src/shared/viewing";
import { present } from "./values.fixture";

const series = "https://streamingcommunityz.pictures/it/titles/42-the-show";
const season = `${series}/season-1`;
const item = {
  id: "show",
  provider: "streamingcommunity" as const,
  kind: "collection" as const,
  title: "The show",
  url: series,
};
const episodes: ProviderPage = {
  title: "Season 1",
  items: [
    {
      id: "episode",
      provider: "streamingcommunity",
      kind: "media",
      title: "S01E01",
      url: "https://streamingcommunityz.pictures/it/watch/42?e=10",
      collection: {
        title: "Season 1",
        url: season,
        parent: { title: "The show", url: series },
      },
    },
  ],
};
const requests: string[] = [];
const request = spyOn(globalThis, "fetch");
afterEach(() => {
  request.mockReset();
  requests.length = 0;
});
afterAll(() => request.mockRestore());

test("opened sole season displays episodes under the original series without losing hierarchy", async () => {
  request.mockImplementation(((input) =>
    Promise.try(() => {
      const url = present(new URL(String(input)).searchParams.get("url"));
      requests.push(url);
      if (url === season) return Response.json(episodes);
      return Response.json({
        item,
        title: "The show",
        description: "Known synopsis",
        items: [{ ...item, id: "season-1", title: "Season 1", url: season }],
      });
    })) as typeof fetch);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  try {
    const page = await client.fetchQuery(
      providerPageQuery(
        { origin: "http://couch.local", token: "test" },
        "streamingcommunity",
        {
          url: series,
        }
      )
    );
    expect(page.title).toBe("The show");
    expect(page.description).toBe("Known synopsis");
    expect(page.item).toEqual(item);
    expect(page.items).toEqual(episodes.items);
    expect(requests).toEqual([series, season]);
  } finally {
    client.clear();
  }
});

test("a one-letter search doesn't ask the sites that refuse it, and still finds a RaiPlay channel", async () => {
  const channel = {
    id: "rai4",
    provider: "raiplay",
    kind: "media",
    title: "Rai 4",
    url: "https://www.raiplay.it/dirette/rai4",
    live: true,
  };
  request.mockImplementation(((input) =>
    Promise.try(() => {
      const { pathname, searchParams } = new URL(String(input));
      requests.push(pathname);
      if (searchParams.get("q"))
        return Response.json({ error: "Too short." }, { status: 400 });
      return Response.json({ items: [channel] });
    })) as typeof fetch);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const search = (provider: ProviderId, query: string) =>
    client.fetchQuery(
      providerPageQuery(
        { origin: "http://couch.local", token: "test" },
        provider,
        { query }
      )
    );
  try {
    for (const provider of ["movies123", "animesaturn", "animeunity"] as const)
      expect(await search(provider, "4")).toEqual({ items: [] });
    expect(requests).toEqual([]);
    const { items } = await search("raiplay", "4");
    expect(items.map((each) => each.title)).toEqual(["Rai 4"]);
    expect(await search("raiplay", "x")).toEqual({ items: [] });
  } finally {
    client.clear();
  }
});

test("domain healing, canonical SC title/watch links and changed slugs keep exact progress identity", () => {
  const film = { ...item, kind: "media" as const };
  const progress: HistoryItem = {
    mediaId: "original-opaque-id",
    title: "Same title is not identity",
    url: "https://streamingcommunityz.rip/en/watch/42",
    position: 183,
    duration: 8160,
    watched: false,
    lastPlayedAt: 1,
    playable: true,
  };
  expect(progressFor(film, [progress])).toBe(progress);
  expect(
    progressFor(
      { ...film, url: "https://streamingcommunityz.rip/it/titles/42-renamed" },
      [progress]
    )
  ).toBe(progress);
  expect(
    progressFor(
      { ...film, url: "https://streamingcommunityz.rip/it/watch/42?e=10" },
      [progress]
    )
  ).toBeUndefined();
  expect(
    progressFor(film, [
      {
        ...progress,
        url: "https://streamingcommunityz.rip/it/watch/43",
        title: film.title,
      },
    ])
  ).toBeUndefined();
  expect(progressFor(film, [{ ...progress, url: undefined }])).toBeUndefined();
  expect(progressFor({ ...film, live: true }, [progress])).toBeUndefined();
});

test("a link shared with extras plays the same media; another clip with the same title does not", () => {
  const playing = (link: string) =>
    mediaIdentity(providerMediaPage(link) ?? "");
  const clip = playing("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  expect(clip).toBeDefined();
  expect(
    playing("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42&si=share")
  ).toBe(clip);
  expect(playing("https://youtu.be/dQw4w9WgXcQ?si=share")).toBe(clip);
  expect(playing("https://www.youtube.com/watch?v=9bZkp7q19f0")).not.toBe(clip);
  expect(
    providerMediaPage(
      "https://soundcloud.com/artist/track?secret_token=s-example"
    )
  ).toBeUndefined();
  expect(
    providerMediaPage("https://www.youtube.com/watch?v=dQw4w9WgXcQ&token=x")
  ).toBeUndefined();
  expect(
    providerMediaPage("https://www.youtube.com/watch?v=dQw4w9WgXcQ#x")
  ).toBeUndefined();
  expect(playing("https://example.com/trailer.mp4")).toBeUndefined();
});

test("series starts with its latest unfinished episode, otherwise the first unwatched one", () => {
  const first = present(episodes.items[0]);
  const second = {
    ...first,
    id: "second",
    url: "https://streamingcommunityz.rip/it/watch/42?e=11",
  };
  const history: HistoryItem[] = [
    {
      mediaId: "first",
      title: first.title,
      url: first.url,
      position: 0,
      duration: 1000,
      watched: true,
      lastPlayedAt: 1,
      playable: true,
    },
    {
      mediaId: "second",
      title: second.title,
      url: second.url,
      position: 200,
      duration: 1000,
      watched: false,
      lastPlayedAt: 2,
      playable: true,
    },
  ];
  expect(nextEpisode([first, second], history)).toBe(second);
  expect(nextEpisode([first, second], history.slice(0, 1))).toBe(second);
  expect(nextEpisode([first, second], [])).toBe(first);
  expect(
    nextEpisode(
      [first, second],
      history.map((item) => ({ ...item, watched: true }))
    )
  ).toBe(first);
  const third = {
    ...first,
    id: "third",
    url: "https://streamingcommunityz.rip/it/watch/42?e=12",
  };
  expect(
    nextEpisode([first, second, third], history, mediaIdentity(second.url))
  ).toBe(third);
  expect(nextEpisode([first, second], [], mediaIdentity(first.url))).toBe(
    second
  );
  expect(
    nextEpisode(
      [first, second, third],
      history.slice(1),
      mediaIdentity(third.url)
    )
  ).toBeUndefined();
  expect(listsPlaying([first, second, third], mediaIdentity(third.url))).toBe(
    true
  );
  expect(listsPlaying([first, second], mediaIdentity(third.url))).toBe(false);
});

test("multi-season series resumes only its known unfinished episode across healed domains and legacy hierarchy", () => {
  const progress: HistoryItem = {
    mediaId: "saved-episode",
    title: "S02E01",
    url: "https://streamingcommunityz.pictures/it/watch/42?e=10",
    position: 90,
    duration: 2000,
    watched: false,
    lastPlayedAt: 2,
    playable: true,
    collection: {
      title: "Season 2",
      url: `${series}/season-2`,
      parent: { title: item.title, url: series },
    },
  };
  const healed = {
    ...item,
    url: "https://streamingcommunityz.rip/en/titles/42-new-slug",
  };
  expect(seriesResumeFor(healed, [progress])).toBe(progress);
  const legacy = {
    ...progress,
    collection: { title: "The show - Season 2", url: `${series}/season-2` },
  };
  expect(seriesResumeFor(healed, [legacy])).toBe(legacy);
  for (const invalid of [
    { ...progress, url: "https://streamingcommunityz.rip/it/watch/43?e=10" },
    { ...progress, url: "https://streamingcommunityz.rip/it/watch/42" },
    { ...progress, url: `${progress.url}&token=private` },
    { ...progress, collection: undefined },
    { ...progress, watched: true },
    { ...progress, playable: false },
    { ...progress, position: 0 },
  ])
    expect(seriesResumeFor(healed, [invalid])).toBeUndefined();
  expect(
    seriesResumeFor(
      { ...item, url: "https://streamingcommunityz.rip/it/titles/43-other" },
      [progress]
    )
  ).toBeUndefined();
});
