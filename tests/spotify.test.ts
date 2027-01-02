import { expect, test } from "bun:test";

import { Effect } from "effect";

import { catalogueTransport } from "../src/server/providers/http";
import { createSpotifyCatalog as spotifyCatalog } from "../src/server/providers/spotify";
import spotifyArtist from "./fixtures/spotify-artist.json";
import spotifySearch from "./fixtures/spotify-search.json";
import { present, fetching } from "./values.fixture";

const createSpotifyCatalog = (
  site: typeof fetch,
  ...youtube: Parameters<typeof spotifyCatalog>
) => {
  catalogueTransport.fetch = site;
  return spotifyCatalog(...youtube);
};

const spotifyPage = (entity: unknown) =>
  new Response(
    `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { pageProps: { state: { data: { entity } } } },
    })}</script></html>`
  );
const spotifyAlbum = "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy";
const albumEntity = {
  type: "album",
  id: "4aawyAB9vmqN3uQ7FjRGTy",
  title: "Global Warming",
  subtitle: "Pitbull",
  visualIdentity: {
    image: [
      {
        url: "https://image-cdn-ak.spotifycdn.com/image/ab67616d00004851aaaa",
        maxWidth: 64,
      },
      {
        url: "https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273bbbb",
        maxWidth: 640,
      },
    ],
  },
  trackList: [
    {
      uri: "spotify:track:6OmhkSOpvYBokMKQxpIGx2",
      title: "Global Warming (feat. Sensato)",
      subtitle: "Pitbull,\u00a0Sensato",
      duration: 85400,
    },
    { uri: "spotify:local:x", title: "Local file", duration: 1000 },
    {
      uri: "spotify:track:2iblMMIgSznA464mNov7A8",
      title: "Gone",
      duration: 2000,
      isPlayable: false,
    },
  ],
};
const trackEntity = {
  type: "track",
  id: "6OmhkSOpvYBokMKQxpIGx2",
  uri: "spotify:track:6OmhkSOpvYBokMKQxpIGx2",
  title: "Global Warming (feat. Sensato)",
  artists: [{ name: "Pitbull" }, { name: "Sensato" }],
  duration: 85400,
};

test("Spotify reads a list's tracks from its public embed page and keeps their Spotify links", async () => {
  const urls: string[] = [];
  const catalog = createSpotifyCatalog(
    fetching((url: string) =>
      Promise.try(() => {
        urls.push(url);
        return spotifyPage(albumEntity);
      })
    )
  );
  const page = await catalog.browse({ url: `${spotifyAlbum}?si=share` });
  expect(urls).toEqual([
    "https://open.spotify.com/embed/album/4aawyAB9vmqN3uQ7FjRGTy",
  ]);
  expect(page.item).toMatchObject({
    provider: "spotify",
    kind: "collection",
    url: spotifyAlbum,
  });
  expect(page.items[0]?.id).toBeString();
  expect(page.items).toEqual([
    {
      id: present(page.items[0]).id,
      provider: "spotify",
      kind: "media",
      title: "Global Warming (feat. Sensato)",
      url: "https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2",
      subtitle: "Pitbull, Sensato, plays from YouTube",
      thumbnail:
        "https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273bbbb",
      images: [
        {
          url: "https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273bbbb",
          width: 640,
        },
        {
          url: "https://image-cdn-ak.spotifycdn.com/image/ab67616d00004851aaaa",
          width: 64,
        },
      ],
      collection: { title: "Global Warming", url: spotifyAlbum, index: 0 },
      duration: 85.4,
    },
  ]);
  for (const body of [
    "<html></html>",
    JSON.stringify({}),
    '<script id="__NEXT_DATA__" type="application/json">{</script>',
  ])
    await expect(
      createSpotifyCatalog(
        fetching(() => Promise.resolve(new Response(body)))
      ).browse({
        url: spotifyAlbum,
      })
    ).rejects.toThrow("The website changed, or this page was removed.");
  await expect(
    createSpotifyCatalog(
      fetching(() =>
        Promise.try(() =>
          spotifyPage({
            ...albumEntity,
            id: "0000000000000000000000",
          })
        )
      )
    ).browse({
      url: spotifyAlbum,
    })
  ).rejects.toThrow("The website changed, or this page was removed.");
});

test("A Spotify artist's top tracks play in embed order from either share link", async () => {
  const path = "/artist/2enCZC6FjkZDdEW7rKBfw0";
  const canonical = `https://open.spotify.com${path}`;
  const catalog = createSpotifyCatalog(
    fetching((url) =>
      Promise.try(() => {
        expect(url).toBe(`https://open.spotify.com/embed${path}`);
        return spotifyPage(spotifyArtist);
      })
    )
  );
  for (const prefix of ["", "/intl-it"]) {
    const page = await catalog.browse({
      url: `https://open.spotify.com${prefix}${path}`,
    });
    expect(page.item).toMatchObject({
      kind: "collection",
      title: "Devi Tensione",
      url: canonical,
    });
    expect(page.items).toHaveLength(10);
    expect(page.items.map((track) => track.url)).toEqual(
      spotifyArtist.trackList.map(({ uri }) =>
        uri.replace("spotify:track:", "https://open.spotify.com/track/")
      )
    );
    expect(page.items[0]).toMatchObject({
      title: "Quanto basta",
      duration: 138.75,
      collection: { title: "Devi Tensione", url: canonical, index: 0 },
    });
  }
});

test("A Spotify track plays its YouTube upload, and nothing that is live or another song", async () => {
  const queries: string[] = [];
  const catalog = (
    ...uploads: [title: string, channel: string, durationSec?: number][]
  ) =>
    createSpotifyCatalog(
      fetching(() => Promise.try(() => spotifyPage(trackEntity))),
      {
        id: "youtube",
        search: (query) => {
          queries.push(query);
          return Effect.succeed({
            items: uploads.map(([title, name, durationSec], index) => ({
              type: "media" as const,
              kind: "video" as const,
              id: `video${index}`,
              source: "youtube",
              url: `https://www.youtube.com/watch?v=video${index}`,
              title,
              creator: { name },
              durationSec,
            })),
          });
        },
      }
    );
  const track = "https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2";
  const { url, item } = await catalog(
    ["Global Warming (cover)", "Garage Singer", 85],
    ["Global Warming", "Pitbull"],
    ["Global Warming", "Pitbull", 200],
    ["Pitbull - Global Warming ft. Sensato (Official Audio)", "Mr305", 86]
  ).match(track);
  expect(queries).toEqual(["Pitbull Sensato Global Warming"]);
  expect(url).toBe("https://www.youtube.com/watch?v=video3");
  expect(item.url).toBe(track);
  await expect(
    catalog(
      ["Global Warming", "Pitbull"],
      ["Pitbull - Global Wars", "Pitbull", 85]
    ).match(track)
  ).rejects.toThrow("no YouTube upload");
  await expect(catalog().match(spotifyAlbum)).rejects.toMatchObject({
    status: 400,
  });
});

function spotifyWeb(search: unknown = spotifySearch) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const request = fetching((input: string, init?: RequestInit) =>
    Promise.try(() => {
      const url = new URL(input);
      calls.push({ url, init });
      if (url.pathname.startsWith("/embed/"))
        return new Response(
          `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { settings: { session: { accessToken: "anonymous-fixture" } } } } } })}</script>`
        );
      if (url.href === "https://api-partner.spotify.com/pathfinder/v2/query")
        return Response.json(search);
      return new Response(null, { status: 404 });
    })
  );
  return { calls, request };
}

test("a playlist's tracks, which name no cover, show the playlist's in every size", async () => {
  const url = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";
  const entity = {
    ...albumEntity,
    type: "playlist",
    id: "37i9dQZF1DXcBWIGoYBM5M",
  };
  const catalog = createSpotifyCatalog(
    fetching(() => Promise.try(() => spotifyPage(entity)))
  );
  const { item, items } = await catalog.browse({ url });
  expect(item?.images).toHaveLength(2);
  expect(items[0]).toMatchObject({
    thumbnail: present(item).thumbnail,
    images: present(item).images,
  });
});

test("Spotify search reads the web player's results with its anonymous token, top result first", async () => {
  const web = spotifyWeb();
  const catalog = createSpotifyCatalog(web.request);
  const page = await catalog.browse({ query: "devi tensione" });
  const query = present(web.calls.at(-1));
  expect(query.init?.method).toBe("POST");
  expect(new Headers(query.init?.headers).get("Authorization")).toBe(
    "Bearer anonymous-fixture"
  );
  expect(await new Request(query.url, query.init).json()).toMatchObject({
    operationName: "searchDesktop",
    variables: { searchTerm: "devi tensione" },
  });
  expect(page.items.map(({ kind, title }) => `${kind} ${title}`)).toEqual([
    "collection Devi Tensione",
    "media Verme",
    "media 666",
    "media Tendo #3",
    "media Ho paura del buio",
    "media Rapanui (Devi Tensione Rework)",
    "collection Shiva",
    "collection Non sapevo amore",
    "collection Tanto tempo",
    "collection depressione serio ♾️💔",
    "collection Devi Tensione Radio",
  ]);
  expect(page.items[0]).toMatchObject({
    url: "https://open.spotify.com/artist/2enCZC6FjkZDdEW7rKBfw0",
    subtitle: "Artist",
    thumbnail:
      "https://i.scdn.co/image/ab6761610000e5eb14c7a7c6efd54b897a5b9deb",
  });
  expect(page.items[4]).toMatchObject({
    url: "https://open.spotify.com/track/5fFeYjZDOzqTBZVlHHmlpX",
    subtitle: "Devi Tensione, plays from YouTube",
    duration: 109.968,
  });
  expect(page.items[7]).toMatchObject({
    url: "https://open.spotify.com/album/0ATwA8q1jPJ9IaP9i1ipXp",
    subtitle: "Devi Tensione",
  });
  expect(present(page.items[9]).thumbnail).toStartWith(
    "https://mosaic.scdn.co/640/"
  );
  const twin = structuredClone(spotifySearch);
  const playlists = twin.data.searchV2.playlists.items;
  const copy = structuredClone(present(playlists[0]));
  copy.data.uri = "spotify:playlist:0000000000000000000000";
  playlists.push(copy);
  const twins = await createSpotifyCatalog(spotifyWeb(twin).request).browse({
    query: "x",
  });
  expect(
    twins.items.filter(({ title }) => title === "depressione serio ♾️💔")
  ).toHaveLength(2);
  await createSpotifyCatalog(web.request).browse({ query: "tanto tempo" });
  const second = present(web.calls.at(-1));
  expect(await new Request(second.url, second.init).json()).toMatchObject({
    variables: { searchTerm: "tanto tempo" },
  });
  expect(
    web.calls.filter(({ url }) => url.pathname.startsWith("/embed/"))
  ).toHaveLength(1);
});

test("Spotify search reports a failed anonymous session without returning upstream details", async () => {
  const catalog = createSpotifyCatalog(
    fetching(() =>
      Promise.resolve(new Response("private response", { status: 403 }))
    )
  );
  await expect(catalog.browse({ query: "test" })).rejects.toMatchObject({
    message: "Spotify's search didn't answer. Try again.",
  });
});
