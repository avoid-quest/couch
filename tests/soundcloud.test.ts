import { expect, test } from "bun:test";
import { browseSoundCloud, loadSoundCloudList } from "../src/server/providers/soundcloud";
import { catalogueTransport } from "../src/server/providers/http";

// SoundCloud answers from the given site from here on.
const onSite =
  <F>(read: F) =>
  (site: typeof fetch) => ((catalogueTransport.fetch = site), read);
const createSoundCloudBrowser = onSite(browseSoundCloud);
const createSoundCloudListLoader = onSite(loadSoundCloudList);

const HOME_URL = "https://soundcloud.com/";
const BUNDLE_URL = "https://a-v2.sndcdn.com/assets/app.js";
const CLIENT_ID = "cid_couch_test";

const apiTrack = (index = 0, overrides: Record<string, unknown> = {}) => ({
  id: 1_000 + index,
  kind: "track",
  title: `Arsider track ${index}`,
  description: `Description ${index}`,
  duration: 92_566,
  permalink_url: `https://soundcloud.com/arsiderprod/track-${index}`,
  artwork_url: "https://i1.sndcdn.com/artworks-example-large.jpg",
  user: {
    id: 50,
    username: "Arsider Produzioni",
    permalink_url: "https://soundcloud.com/arsiderprod",
  },
  media: {
    transcodings: [
      {
        format: { mime_type: "audio/mpeg", protocol: "progressive" },
        url: `https://api-v2.soundcloud.com/media/${1_000 + index}/stream`,
      },
    ],
  },
  ...overrides,
});

function mockSoundCloud(
  onApi: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  seen: { url: string; init?: RequestInit }[] = [],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = input instanceof Request ? input.url : String(input);
    seen.push({ url: href, init });
    if (href === HOME_URL) return new Response(`<script crossorigin src="${BUNDLE_URL}"></script>`);
    if (href === BUNDLE_URL) return new Response(`var cfg={client_id:"${CLIENT_ID}"};`);
    const url = new URL(href);
    if (url.hostname === "api-v2.soundcloud.com") {
      if (url.searchParams.get("client_id") !== CLIENT_ID)
        return new Response("Unauthorized", { status: 401 });
      return onApi(url, init);
    }
    return new Response("Not found", { status: 404 });
  }) as typeof fetch;
}

test("SoundCloud searches full tracks, paginates by offset, and keeps no-redirect transport", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const browse = createSoundCloudBrowser(
    mockSoundCloud((url) => {
      if (url.pathname !== "/search/tracks") return new Response("Not found", { status: 404 });
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (offset === 0) {
        return Response.json({
          collection: [
            apiTrack(999, {
              media: {
                transcodings: [
                  {
                    format: { mime_type: "audio/mpeg", protocol: "hls" },
                    snipped: true,
                    url: "https://api-v2.soundcloud.com/media/999/preview",
                  },
                ],
              },
            }),
            ...Array.from({ length: 24 }, (_, index) => apiTrack(index)),
          ],
          next_href: "https://api-v2.soundcloud.com/search/tracks?offset=24",
          total_results: 25,
        });
      }
      return Response.json({
        collection: [apiTrack(24)],
        next_href: null,
        total_results: 25,
      });
    }, seen),
  );

  const first = await browse({ query: "arsider" });
  expect(first.items).toHaveLength(24);
  expect(first.nextCursor).toBe("24");
  expect(first.items[0]).toMatchObject({
    title: "Arsider track 0",
    provider: "soundcloud",
    kind: "media",
    url: "https://soundcloud.com/arsiderprod/track-0",
    subtitle: "Arsider Produzioni",
    duration: 92.566,
    thumbnail: "https://i1.sndcdn.com/artworks-example-t1080x1080.jpg",
    creator: {
      title: "Arsider Produzioni",
      url: "https://soundcloud.com/arsiderprod",
    },
  });
  expect(seen.every((entry) => entry.init?.redirect === "error")).toBe(true);
  expect(seen.every((entry) => entry.init?.credentials === "omit")).toBe(true);

  const next = await browse({ query: "arsider", cursor: first.nextCursor });
  expect(next.items.map((item) => item.url)).toEqual([
    "https://soundcloud.com/arsiderprod/track-24",
  ]);
  expect(next.nextCursor).toBeUndefined();
});

test("SoundCloud validates inputs, strips tracking params, filters unsafe results, and handles invalid upstream JSON", async () => {
  const queries: string[] = [];
  const browse = createSoundCloudBrowser(
    mockSoundCloud((url) => {
      if (url.pathname === "/search/tracks") {
        queries.push(url.searchParams.get("q") ?? "");
        return Response.json({
          collection: [
            apiTrack(0),
            apiTrack(1, { permalink_url: "https://outside.example/artist/track" }),
            apiTrack(2, { permalink_url: "https://user:password@soundcloud.com/artist/track" }),
          ],
          total_results: 3,
        });
      }
      if (url.pathname === "/resolve") {
        return Response.json(
          apiTrack(0, {
            user: {
              id: 50,
              username: "Arsider",
              permalink_url: "https://evil.example/arsider",
            },
          }),
        );
      }
      return new Response("Not found", { status: 404 });
    }),
  );

  const detail = await browse({
    url: "https://soundcloud.com/arsiderprod/track-0?utm_source=clipboard",
  });
  expect(detail.item).toEqual(detail.items[0]);
  expect(detail.item?.url).toBe("https://soundcloud.com/arsiderprod/track-0");
  expect(detail.item?.creator).toBeUndefined();

  const search = await browse({ query: "ytsearch:arsider" });
  expect(queries).toEqual(["ytsearch:arsider"]);
  expect(search.items).toHaveLength(1);

  for (const invalid of [
    { query: "a".repeat(201) },
    { query: "arsider", cursor: "1" },
    { query: "arsider", cursor: "2424" },
    { query: "arsider", cursor: "24/offset:token" },
    { url: "https://example.com/arsider/track" },
    { url: "https://soundcloud.com/discover" },
    { url: "https://soundcloud.com/arsiderprod/track-0?secret_token=private" },
    { url: "https://soundcloud.com/arsiderprod/track-0", cursor: "24" },
  ]) {
    await expect(browse(invalid)).rejects.toMatchObject({ status: 400 });
  }

  for (const body of ["not json", "{}", '{"collection":{}}']) {
    const broken = createSoundCloudBrowser(
      mockSoundCloud(() => new Response(body, { headers: { "content-type": "application/json" } })),
    );
    await expect(broken({ query: "arsider" })).rejects.toThrow("invalid catalog information");
  }
});

test("SoundCloud sets hydrate stub tracks, paginate, and queue their first 500 tracks", async () => {
  const setUrl = "https://soundcloud.com/arsiderprod/sets/album";
  const totalTracks = 600;
  const fetcher = mockSoundCloud((url) => {
    if (url.pathname === "/resolve" && url.searchParams.get("url") === setUrl) {
      return Response.json({
        id: 777,
        kind: "playlist",
        title: "Album",
        description: "Full album set",
        permalink_url: setUrl,
        track_count: totalTracks,
        user: {
          id: 50,
          username: "Arsider Produzioni",
          permalink_url: "https://soundcloud.com/arsiderprod",
        },
        tracks: Array.from({ length: totalTracks }, (_, index) =>
          index < 5 ? apiTrack(index) : { id: 1_000 + index },
        ),
      });
    }
    if (url.pathname === "/tracks") {
      const ids = (url.searchParams.get("ids") ?? "").split(",").map(Number);
      return Response.json(ids.map((id) => apiTrack(id - 1_000)));
    }
    return new Response("Not found", { status: 404 });
  });

  const browse = createSoundCloudBrowser(fetcher);
  const page = await browse({ url: `${setUrl}?si=share` });
  expect(page.item).toMatchObject({ kind: "collection", url: setUrl, title: "Album" });
  expect(page.subtitle).toBe("Arsider Produzioni");
  expect(page.description).toBe("Full album set");
  expect(page.count).toBe(600);
  expect(page.items).toHaveLength(24);
  expect(page.items[1]?.collection).toEqual({ title: "Album", url: setUrl, index: 1 });
  expect(page.nextCursor).toBe("24");

  const next = await browse({ url: setUrl, cursor: "24" });
  expect(next.items[0]?.collection?.index).toBe(24);
  expect(next.items[0]?.url).toBe("https://soundcloud.com/arsiderprod/track-24");

  await expect(browse({ url: setUrl, cursor: "24/offset:profile-only" })).rejects.toMatchObject({
    status: 400,
  });

  const load = createSoundCloudListLoader(fetcher);
  const list = await load(setUrl);
  expect(list.items).toHaveLength(500);
  expect(list.count).toBe(600);
  expect(list.items[499]?.collection?.index).toBe(499);
  await expect(load("https://soundcloud.com/arsiderprod/track-0")).rejects.toMatchObject({
    status: 400,
  });
});

test("SoundCloud profiles include tracks and reposts, skip sparse empty pages, paginate both by token and offset, and queue up to 500 tracks", async () => {
  const profileUrl = "https://soundcloud.com/nts-latest";
  const streamItems = Array.from({ length: 60 }, (_, index) => ({
    type: index % 2 === 0 ? "track-repost" : "track",
    track: apiTrack(index),
  }));

  const fetcher = mockSoundCloud((url) => {
    if (url.pathname === "/resolve" && url.searchParams.get("url") === profileUrl) {
      return Response.json({
        id: 791,
        kind: "user",
        username: "NTS 2020",
        description: "Don't Assume",
        avatar_url: "https://i1.sndcdn.com/avatars-nts-large.jpg",
        permalink_url: profileUrl,
        track_count: 30,
      });
    }
    if (url.pathname === "/stream/users/791") {
      const limit = Number(url.searchParams.get("limit") ?? "24");
      const rawOffset = url.searchParams.get("offset");
      if (!rawOffset) {
        // First page is empty (e.g. geo-blocked entries), pointing to real items.
        return Response.json({
          collection: [],
          next_href: `https://api-v2.soundcloud.com/stream/users/791?offset=idx:0&limit=${limit}`,
        });
      }
      const start = rawOffset.startsWith("idx:") ? Number(rawOffset.slice(4)) : 0;
      const slice = streamItems.slice(start, start + limit);
      const nextStart = start + slice.length;
      return Response.json({
        collection:
          start === 0
            ? [
                {
                  type: "playlist-repost",
                  playlist: {
                    id: 88,
                    title: "Ignored Set",
                    permalink_url: "https://soundcloud.com/other/sets/ignored",
                  },
                },
                ...slice,
              ]
            : slice,
        next_href:
          nextStart < streamItems.length
            ? `https://api-v2.soundcloud.com/stream/users/791?offset=idx:${nextStart}&limit=${limit}`
            : null,
      });
    }
    return new Response("Not found", { status: 404 });
  });

  const browse = createSoundCloudBrowser(fetcher);
  const first = await browse({ url: profileUrl });
  expect(first.title).toBe("NTS 2020");
  expect(first.description).toBe("Don't Assume");
  expect(first.thumbnail).toBe("https://i1.sndcdn.com/avatars-nts-t1080x1080.jpg");
  expect(first.items).toHaveLength(24);
  expect(first.items[0]?.collection).toEqual({ title: "NTS 2020", url: profileUrl, index: 0 });
  expect(first.nextCursor).toBe("24/offset:idx:24");

  const second = await browse({ url: profileUrl, cursor: first.nextCursor });
  expect(second.items).toHaveLength(24);
  expect(second.items[0]?.url).toBe("https://soundcloud.com/arsiderprod/track-24");
  expect(second.items[0]?.collection?.index).toBe(24);
  expect(second.nextCursor).toBe("48/offset:idx:48");

  // Direct numeric offset jump from providerCollectionCursor.
  const jumped = await browse({ url: profileUrl, cursor: "24" });
  expect(jumped.items).toHaveLength(24);
  expect(jumped.items[0]?.url).toBe("https://soundcloud.com/arsiderprod/track-24");
  expect(jumped.items[0]?.collection?.index).toBe(24);
  expect(jumped.nextCursor).toBe("48");

  const loaded = await createSoundCloudListLoader(fetcher)(profileUrl);
  expect(loaded.title).toBe("NTS 2020");
  expect(loaded.items).toHaveLength(60);
  expect(loaded.items[59]?.collection?.index).toBe(59);
});

test("a SoundCloud profile's page is full although SoundCloud gives fewer tracks than asked", async () => {
  const profileUrl = "https://soundcloud.com/bubble_wrap";
  const browse = createSoundCloudBrowser(
    mockSoundCloud((url) => {
      if (url.pathname === "/resolve")
        return Response.json({ id: 792, kind: "user", username: "BUBBLE WRAP" });
      const start = Number(url.searchParams.get("offset")?.slice(4) ?? 0);
      const given = Math.ceil(Number(url.searchParams.get("limit")) / 2);
      return Response.json({
        collection: Array.from({ length: given }, (_, n) => ({ track: apiTrack(start + n) })),
        next_href: `https://api-v2.soundcloud.com/stream/users/792?offset=idx:${start + given}`,
      });
    }),
  );
  const page = await browse({ url: profileUrl });
  expect(page.items.map((item) => item.collection?.index)).toEqual([...Array(24).keys()]);
  expect(page.nextCursor).toBe("24/offset:idx:24");
});

test("SoundCloud playlists paginate without eager hydration, skip empty sparse pages, and keep consistent collection indices", async () => {
  // 1. Large 600-track playlist hydrates only the requested slice on browse and stops at 500 on queue load.
  const largeSetUrl = "https://soundcloud.com/arsiderprod/sets/huge-playlist";
  let batchCalls = 0;
  let maxRequestedId = 0;
  const largeFetcher = mockSoundCloud((url) => {
    if (url.pathname === "/resolve" && url.searchParams.get("url") === largeSetUrl) {
      return Response.json({
        id: 9001,
        kind: "playlist",
        title: "Huge Set",
        permalink_url: largeSetUrl,
        track_count: 600,
        tracks: Array.from({ length: 600 }, (_, i) => ({ id: 2000 + i })),
      });
    }
    if (url.pathname === "/tracks") {
      batchCalls++;
      const ids = (url.searchParams.get("ids") ?? "").split(",").map(Number);
      for (const id of ids) maxRequestedId = Math.max(maxRequestedId, id);
      return Response.json(ids.map((id) => apiTrack(id - 2000, { id })));
    }
    return new Response("Not found", { status: 404 });
  });
  const largeBrowse = await createSoundCloudBrowser(largeFetcher)({ url: largeSetUrl });
  expect(largeBrowse.items).toHaveLength(24);
  expect(largeBrowse.count).toBe(600);
  expect(largeBrowse.nextCursor).toBe("24");
  expect(batchCalls).toBe(1);
  batchCalls = 0;
  const largeLoaded = await createSoundCloudListLoader(largeFetcher)(largeSetUrl);
  expect(largeLoaded.items).toHaveLength(500);
  expect(batchCalls).toBe(10);
  expect(maxRequestedId).toBe(2499);

  // 2. Sparse playlists preserve original slot indices across browse and queue load and skip empty leading pages.
  const sparseSetUrl = "https://soundcloud.com/arsiderprod/sets/sparse-playlist";
  const missingIds = new Set(Array.from({ length: 24 }, (_, i) => 5000 + i));
  const sparseFetcher = mockSoundCloud((url) => {
    if (url.pathname === "/resolve" && url.searchParams.get("url") === sparseSetUrl) {
      return Response.json({
        id: 9002,
        kind: "playlist",
        title: "Sparse Set",
        permalink_url: sparseSetUrl,
        track_count: 30,
        tracks: Array.from({ length: 30 }, (_, i) => ({ id: 5000 + i })),
      });
    }
    if (url.pathname === "/tracks") {
      const ids = (url.searchParams.get("ids") ?? "")
        .split(",")
        .map(Number)
        .filter((id) => !missingIds.has(id));
      return Response.json(ids.map((id) => apiTrack(id - 5000, { id })));
    }
    return new Response("Not found", { status: 404 });
  });
  const sparseFirst = await createSoundCloudBrowser(sparseFetcher)({ url: sparseSetUrl });
  const sparseLoaded = await createSoundCloudListLoader(sparseFetcher)(sparseSetUrl);
  expect(sparseFirst.items.map((item) => item.collection?.index)).toEqual([24, 25, 26, 27, 28, 29]);
  expect(sparseLoaded.items.map((item) => item.collection?.index)).toEqual([
    24, 25, 26, 27, 28, 29,
  ]);
  expect(sparseFirst.nextCursor).toBeUndefined();
});
