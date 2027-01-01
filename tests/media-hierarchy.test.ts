import { expect, test } from "bun:test";

import { providerMetadata } from "../src/server/provider-metadata";
import { catalogueTransport } from "../src/server/providers/http";
import { browseRaiPlay } from "../src/server/providers/raiplay";
import { streamingCommunityBrowse } from "../src/server/streamingcommunity";
import { parseCommand } from "../src/server/validation";

test("a season and its episodes retain separate series and season destinations", async () => {
  const origin = "https://streamingcommunityz.pictures";
  const series = `${origin}/it/titles/42-the-show`;
  const data = {
    component: "Titles/Title",
    props: {
      title: {
        id: 42,
        slug: "the-show",
        name: "The show",
        seasons: [{ number: 2 }],
      },
      loadedSeason: {
        number: 2,
        episodes: [{ id: 10, number: 1, name: "First episode" }],
      },
    },
  };
  catalogueTransport.fetch = (() =>
    Promise.try(
      () =>
        new Response(
          `<div data-page="${JSON.stringify(data).replaceAll('"', "&quot;")}"></div>`
        )
    )) as typeof fetch;
  const page = await streamingCommunityBrowse(
    { url: `${series}/season-2` },
    origin
  );
  expect(page.parent).toEqual({ title: "The show", url: series });
  expect(page.item?.collection).toEqual(page.parent);
  expect(providerMetadata(page.items[0]).collection).toEqual({
    title: "Season 2",
    url: `${series}/season-2`,
    parent: page.parent,
  });
});

test("a directly opened RaiPlay episode links to its programme", async () => {
  const video = "https://www.raiplay.it/video/2026/09/episode.html";
  for (const metadata of [
    { program_name: "The show", program_url: "/programmi/the-show" },
    { program_info: { name: "The show", weblink: "/programmi/the-show" } },
  ]) {
    catalogueTransport.fetch = (() =>
      Promise.resolve(
        Response.json({
          name: "Episode",
          video: {},
          ...metadata,
        })
      )) as typeof fetch;
    const page = await browseRaiPlay({ url: video });
    expect(page.item?.collection).toEqual({
      title: "The show",
      url: "https://www.raiplay.it/programmi/the-show",
    });
  }
});

test("a RaiPlay episode found by search links to its programme", async () => {
  const card = {
    titolo: "Episode",
    programma: "The show",
    path_id: "/video/2026/09/episode.json",
    parent_path_id: "https://www.raiplay.it/programmi/the-show.json",
  };
  catalogueTransport.fetch = (() =>
    Promise.resolve(
      Response.json({
        agg: { titoli: { cards: [] }, video: { cards: [card] } },
      })
    )) as typeof fetch;
  const page = await browseRaiPlay({ query: "the show" });
  expect(page.items[0]?.collection).toEqual({
    title: "The show",
    url: "https://www.raiplay.it/programmi/the-show",
  });
});

test("a RaiPlay programme names a set once, and its episodes by their programme without the season label", async () => {
  catalogueTransport.fetch = (() =>
    Promise.resolve(
      Response.json({
        name: "Blob",
        blocks: [
          {
            name: "Puntate",
            sets: [
              {
                name: "Puntate ",
                path_id: "/programmi/blob/ContentSet-1a.json",
              },
            ],
          },
          {
            name: "Blob 9",
            sets: [
              {
                name: "Puntate",
                path_id: "/programmi/blob/ContentSet-9a.json",
              },
              { name: "Clip", path_id: "/programmi/blob/ContentSet-9b.json" },
            ],
          },
        ],
      })
    )) as typeof fetch;
  const page = await browseRaiPlay({
    url: "https://www.raiplay.it/programmi/blob",
  });
  expect(page.items.map((item) => item.title)).toEqual([
    "Puntate",
    "Blob 9",
    "Blob 9 - Clip",
  ]);
  catalogueTransport.fetch = (() =>
    Promise.resolve(
      Response.json({
        name: "Puntate",
        items: [
          {
            name: "Blob - Puntata del 27/11/2026",
            subtitle: "St 2026/27 - Blob",
            program_name: "Blob",
            duration: "00:11:35",
            path_id: "/video/2026/11/blob.json",
          },
          {
            name: "Blob 9 - Prima puntata",
            subtitle: "St 2025 Ep 1 - Blob",
            path_id: "/video/2025/11/blob.json",
          },
          {
            name: "Provini",
            subtitle: "St 2026 - Blob",
            path_id: "/video/2026/10/blob.json",
          },
          {
            name: "Il ritorno",
            subtitle: "St 1 Ep 1 - Blob",
            path_id: "/video/2021/09/blob.json",
          },
        ],
      })
    )) as typeof fetch;
  const episodes = await browseRaiPlay({
    url: "https://www.raiplay.it/programmi/blob/ContentSet-1a.json",
  });
  expect(episodes.items[0]).toMatchObject({ subtitle: "Blob", duration: 695 });
  expect(episodes.items.map((item) => item.subtitle)).toEqual([
    "Blob",
    "Blob",
    "Blob",
    "Blob",
  ]);
});

test("a value in a list isn't taken for the value", () => {
  const action = {
    type: "enqueueProvider",
    provider: "raiplay",
    shape: "atom",
    url: "https://www.raiplay.it/video/2026/09/episode.html",
    quality: "best",
  };
  const command = (value: unknown) =>
    JSON.stringify({ type: "command", requestId: "test", action: value });
  expect(parseCommand(command(action)).action).toMatchObject(action);
  for (const key of ["provider", "shape", "quality"] as const)
    expect(() =>
      parseCommand(command({ ...action, [key]: [action[key]] }))
    ).toThrow();
});

test("playback accepts only bounded parent links from the same provider", () => {
  const collection = {
    title: "Season 1",
    url: "https://www.raiplay.it/programmi/the-show/ContentSet-1234.json",
    parent: {
      title: "The show",
      url: "https://www.raiplay.it/programmi/the-show",
      ignored: true,
    },
  };
  const action = {
    type: "enqueueProvider",
    provider: "raiplay",
    shape: "atom",
    url: "https://www.raiplay.it/video/2026/09/episode.html",
    collection,
  };
  const command = (value: unknown) =>
    JSON.stringify({ type: "command", requestId: "test", action: value });
  expect(parseCommand(command(action)).action).toMatchObject({
    collection: {
      ...collection,
      parent: { title: "The show", url: collection.parent.url },
    },
  });
  expect(() =>
    parseCommand(
      command({
        ...action,
        collection: {
          ...collection,
          parent: {
            title: "Wrong provider",
            url: "https://www.youtube.com/@NASA",
          },
        },
      })
    )
  ).toThrow();
  expect(() =>
    parseCommand(
      command({
        ...action,
        collection: {
          ...collection,
          parent: { ...collection.parent, title: "x".repeat(301) },
        },
      })
    )
  ).toThrow();
});

test("a StreamingCommunity watch link without an episode query opens the site's selected episode", async () => {
  const origin = "https://streamingcommunityz.pictures";
  const title = {
    id: 42,
    slug: "the-show",
    name: "The show",
    seasons: [{ number: 2 }],
  };
  catalogueTransport.fetch = ((input: string | URL | Request) =>
    Promise.try(() => {
      const watch = String(input).includes("/watch/");
      const data = {
        component: watch ? "Titles/Watch" : "Titles/Title",
        props: {
          title,
          ...(watch
            ? { episode: { id: 10, season: { number: 2 } } }
            : {
                loadedSeason: {
                  number: 2,
                  episodes: [{ id: 10, number: 1, name: "First episode" }],
                },
              }),
        },
      };
      return new Response(
        `<div data-page="${JSON.stringify(data).replaceAll('"', "&quot;")}"></div>`
      );
    })) as typeof fetch;
  const page = await streamingCommunityBrowse(
    { url: `${origin}/it/watch/42` },
    origin
  );
  expect(page.item?.url).toBe(`${origin}/it/watch/42?e=10`);
  expect(page.item?.title).toBe("S02E01 · First episode");
  expect(page.item?.collection).toEqual({
    title: "Season 2",
    url: `${origin}/it/titles/42-the-show/season-2`,
    parent: { title: "The show", url: `${origin}/it/titles/42-the-show` },
  });
});
