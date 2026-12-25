import { expect, test } from "bun:test";
import { createSpotifyCatalog as spotifyCatalog } from "../src/server/providers/spotify";
import { catalogueTransport } from "../src/server/providers/http";
import spotifyArtist from "./fixtures/spotify-artist.json";
import spotifySearch from "./fixtures/spotify-search.json";

// Spotify answers from the given site from here on.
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
    })}</script></html>`,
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
  const catalog = createSpotifyCatalog((async (url: string) => {
    urls.push(url);
    return spotifyPage(albumEntity);
  }) as typeof fetch);
  const page = await catalog.browse({ url: `${spotifyAlbum}?si=share` });
  expect(urls).toEqual(["https://open.spotify.com/embed/album/4aawyAB9vmqN3uQ7FjRGTy"]);
  expect(page.item).toMatchObject({
    provider: "spotify",
    kind: "collection",
    url: spotifyAlbum,
  });
  expect(page.items).toEqual([
    {
      id: expect.any(String),
      provider: "spotify",
      kind: "media",
      title: "Global Warming (feat. Sensato)",
      url: "https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2",
      subtitle: "Pitbull, Sensato, plays from YouTube",
      thumbnail: "https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273bbbb",
      images: [
        { url: "https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273bbbb", width: 640 },
        { url: "https://image-cdn-ak.spotifycdn.com/image/ab67616d00004851aaaa", width: 64 },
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
      createSpotifyCatalog((async () => new Response(body)) as typeof fetch).browse({
        url: spotifyAlbum,
      }),
    ).rejects.toThrow("The provider changed this page or it is unavailable.");
  await expect(
    createSpotifyCatalog((async () =>
      spotifyPage({
        ...albumEntity,
        id: "0000000000000000000000",
      })) as typeof fetch).browse({
      url: spotifyAlbum,
    }),
  ).rejects.toThrow("The provider changed this page or it is unavailable.");
});

test("A Spotify artist's top tracks play in embed order from either share link", async () => {
  const path = "/artist/2enCZC6FjkZDdEW7rKBfw0";
  const canonical = `https://open.spotify.com${path}`;
  const catalog = createSpotifyCatalog((async (url) => {
    expect(url).toBe(`https://open.spotify.com/embed${path}`);
    return spotifyPage(spotifyArtist);
  }) as typeof fetch);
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
        uri.replace("spotify:track:", "https://open.spotify.com/track/"),
      ),
    );
    expect(page.items[0]).toMatchObject({
      title: "Quanto basta",
      duration: 138.75,
      collection: { title: "Devi Tensione", url: canonical, index: 0 },
    });
  }
});

test("A Spotify track plays the YouTube upload naming its title and artist, closest within 10 seconds", async () => {
  const queries: string[] = [];
  type Hit = { title: string; channel: string; duration: number };
  const catalog = (hits: Hit[], entity: object = trackEntity) =>
    createSpotifyCatalog((async () => spotifyPage(entity)) as typeof fetch, async ({ query }) => {
      queries.push(query!);
      return {
        items: hits.map(({ title, channel, duration }, index) => ({
          id: `video${index}`,
          provider: "youtube" as const,
          kind: "media" as const,
          title,
          subtitle: channel,
          url: `https://www.youtube.com/watch?v=video${index}abcd`,
          duration,
        })),
      };
    });
  const cover = {
    title: "Global Warming (cover)",
    channel: "Garage Singer",
    duration: 85.4,
  };
  const { url, item } = await catalog([
    cover,
    { title: "Global Warming", channel: "Pitbull - Topic", duration: 200 },
    { title: "Global Warming", channel: "Pitbull - Topic", duration: 94 },
    {
      title: "Pitbull - Global Warming ft. Sensato (Official Audio)",
      channel: "Mr305",
      duration: 88,
    },
    { title: "Pitbull - Global Wars", channel: "Pitbull", duration: 85.4 },
  ]).match("https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2");
  expect(queries).toEqual(["Pitbull, Sensato Global Warming (feat. Sensato)"]);
  expect(url).toBe("https://www.youtube.com/watch?v=video3abcd");
  expect(item.url).toBe("https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2");
  // An upload naming the title and the artist that is another version loses even when its length is closer.
  const namedCover = {
    title: "Pitbull - Global Warming (cover)",
    channel: "Pitbull",
    duration: 85.4,
  };
  expect(
    (
      await catalog([
        namedCover,
        { title: "Global Warming", channel: "Pitbull - Topic", duration: 94 },
      ]).match("https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2")
    ).url,
  ).toBe("https://www.youtube.com/watch?v=video1abcd");
  for (const hits of [[cover], [{ ...cover, channel: "Pitbull", duration: 200 }], [namedCover]])
    await expect(
      catalog(hits).match("https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2"),
    ).rejects.toThrow("no YouTube upload");
  // A version word that names one of the artists is their name: the band Live's studio song plays.
  const live = {
    ...trackEntity,
    title: "Lightning Crashes",
    artists: [{ name: "Live" }],
    duration: 325000,
  };
  expect(
    (
      await catalog(
        [{ title: "Live - Lightning Crashes", channel: "LiveVEVO", duration: 326 }],
        live,
      ).match("https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2")
    ).url,
  ).toBe("https://www.youtube.com/watch?v=video0abcd");
  const sameTitle = { title: "September", channel: "Earth", duration: 210 };
  const band = {
    ...trackEntity,
    title: "September",
    artists: [{ name: "Earth, Wind & Fire" }],
    duration: 210_000,
  };
  const matched = await catalog(
    [sameTitle, { ...sameTitle, channel: "Earth, Wind & Fire", duration: 212 }],
    band,
  ).match("https://open.spotify.com/track/6OmhkSOpvYBokMKQxpIGx2");
  expect(matched.url).toBe("https://www.youtube.com/watch?v=video1abcd");
  await expect(catalog([cover]).match(spotifyAlbum)).rejects.toMatchObject({
    status: 400,
  });
});

function spotifyWeb(search: unknown = spotifySearch) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const request = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname.startsWith("/embed/"))
      return new Response(
        `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { settings: { session: { accessToken: "anonymous-fixture" } } } } } })}</script>`,
      );
    if (url.href === "https://api-partner.spotify.com/pathfinder/v2/query")
      return Response.json(search);
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  return { calls, request };
}

test("a playlist's tracks, which name no cover, show the playlist's in every size", async () => {
  const url = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";
  const entity = { ...albumEntity, type: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M" };
  const catalog = createSpotifyCatalog((async () => spotifyPage(entity)) as typeof fetch);
  const { item, items } = await catalog.browse({ url });
  expect(item?.images).toHaveLength(2);
  expect(items[0]).toMatchObject({ thumbnail: item!.thumbnail, images: item!.images });
});

test("Spotify search reads the web player's results with its anonymous token, top result first", async () => {
  const web = spotifyWeb();
  const catalog = createSpotifyCatalog(web.request);
  const page = await catalog.browse({ query: "devi tensione" });
  const query = web.calls.at(-1)!;
  expect(query.init?.method).toBe("POST");
  expect(new Headers(query.init?.headers).get("Authorization")).toBe("Bearer anonymous-fixture");
  expect(await new Request(query.url, query.init).json()).toMatchObject({
    operationName: "searchDesktop",
    variables: { searchTerm: "devi tensione" },
  });
  // The top result (the artist) once, then songs, artists, albums and playlists; the podcast doesn't play.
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
    thumbnail: "https://i.scdn.co/image/ab6761610000e5eb14c7a7c6efd54b897a5b9deb",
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
  expect(page.items[9]!.thumbnail).toStartWith("https://mosaic.scdn.co/640/");
  // Two playlists of one name and owner are two playlists.
  const twin = structuredClone(spotifySearch);
  const playlists = twin.data.searchV2.playlists.items;
  playlists.push({
    ...playlists[0]!,
    data: { ...playlists[0]!.data, uri: "spotify:playlist:0000000000000000000000" },
  });
  const twins = await createSpotifyCatalog(spotifyWeb(twin).request).browse({ query: "x" });
  expect(twins.items.filter(({ title }) => title === "depressione serio ♾️💔")).toHaveLength(2);
  // A second search keeps the token until it expires.
  await createSpotifyCatalog(web.request).browse({ query: "tanto tempo" });
  const second = web.calls.at(-1)!;
  expect(await new Request(second.url, second.init).json()).toMatchObject({
    variables: { searchTerm: "tanto tempo" },
  });
  expect(web.calls.filter(({ url }) => url.pathname.startsWith("/embed/"))).toHaveLength(1);
});

test("Spotify search reports a failed anonymous session without returning upstream details", async () => {
  const catalog = createSpotifyCatalog(
    (async () => new Response("private response", { status: 403 })) as typeof fetch,
  );
  await expect(catalog.browse({ query: "test" })).rejects.toMatchObject({
    message: "Spotify search is unavailable.",
  });
});
