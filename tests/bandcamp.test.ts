import { expect, test } from "bun:test";

import {
  browseBandcamp,
  loadBandcampAlbum,
  target,
} from "../src/server/providers/bandcamp";
import {
  browseBandcampFan,
  loadBandcampFan,
  startBandcampFan,
} from "../src/server/providers/bandcamp-fans";
import { catalogueTransport } from "../src/server/providers/http";
import { present } from "./values.fixture";

const SEARCH_URL =
  "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic";
const FAN_API_URL = "https://bandcamp.com/api/fancollection/1/collection_items";
const ARTWORK = "https://f4.bcbits.com/img/a3034736658_10.jpg";
const STREAM =
  "https://t4.bcbits.com/stream/42a8/mp3-128/963415949?ts=1796261342";
const CHALLENGE = "<!doctype html><title>Client Challenge</title>";

const escapeAttr = (value: unknown) =>
  JSON.stringify(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

function tralbumHtml(options: {
  ogUrl: string;
  jsonLd: unknown;
  tralbum: unknown;
}) {
  return `<!doctype html><html><head>
    <meta property="og:url" content="${options.ogUrl}">
    <script type="application/ld+json">${JSON.stringify(options.jsonLd)}</script>
    <script data-tralbum="${escapeAttr(options.tralbum)}"></script>
  </head><body></body></html>`;
}

const searchAlbum = {
  type: "a",
  id: 101,
  name: "A che punto siamo",
  band_name: "Arsider",
  item_url_path: "https://arsider.bandcamp.com/album/a-che-punto-siamo",
  img: "https://f4.bcbits.com/img/3034736658_3.jpg",
  art_id: 3_034_736_658,
};
const searchTrack = {
  type: "t",
  id: 202,
  name: "Track",
  band_name: "Arsider",
  item_url_path: "https://arsider.bandcamp.com/track/track",
};

const requestUrl = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : String(input);

test("Bandcamp search uses autocomplete_elastic with non-browser User-Agent, filters artists/unsafe links, and deduplicates", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  catalogueTransport.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    Promise.try(() => {
      seen.push({ url: requestUrl(input), init });
      return Response.json({
        auto: {
          results: [
            {
              ...searchAlbum,
              item_url_path: `https://arsider.bandcamp.com${searchAlbum.item_url_path}`,
            },
            {
              ...searchTrack,
              item_url_path: `https://arsider.bandcamp.com${searchTrack.item_url_path}`,
            },
            searchAlbum,
            {
              type: "b",
              id: 303,
              name: "Arsider",
              item_url_root: "https://arsider.bandcamp.com",
            },
            {
              ...searchAlbum,
              id: 404,
              item_url_path: "https://store.sigurros.com/album/takk",
            },
            {
              ...searchAlbum,
              id: 505,
              item_url_path:
                "https://arsider.bandcamp.comhttps://outside.example/album/album",
            },
            {
              ...searchAlbum,
              id: 606,
              item_url_path: `${searchTrack.item_url_path}-wrong-kind`,
            },
          ],
        },
      });
    });

  const page = await browseBandcamp({ query: " arsider & jazz " });
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe(SEARCH_URL);
  expect(seen[0]?.init?.method).toBe("POST");
  expect(seen[0]?.init?.redirect).toBe("error");
  expect(seen[0]?.init?.credentials).toBe("omit");
  expect(page.items.map((item) => [item.title, item.kind, item.url])).toEqual([
    [searchAlbum.name, "collection", searchAlbum.item_url_path],
    [searchTrack.name, "media", searchTrack.item_url_path],
  ]);
  expect(page.items[0]?.thumbnail).toBe(ARTWORK);
  expect(page.items[0]?.subtitle).toBe("Arsider");
  expect(page.items[0]?.creator).toEqual({
    title: "Arsider",
    url: "https://arsider.bandcamp.com/",
  });
});

test("Bandcamp search keeps limits, zero-padded art_id covers, and distinguishes empty results from challenge or malformed JSON", async () => {
  let calls = 0;
  catalogueTransport.fetch = () =>
    Promise.try(() => {
      calls++;
      return Response.json({
        auto: {
          results: Array.from({ length: 55 }, (_, index) => ({
            ...searchAlbum,
            id: 1_000 + index,
            item_url_path: `${searchAlbum.item_url_path}-${index}`,
            art_id: 978_734_060,
          })),
        },
      });
    });

  await expect(
    browseBandcamp({ query: "a".repeat(201) })
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    browseBandcamp({ query: "burial", cursor: "24" })
  ).rejects.toMatchObject({
    status: 400,
  });
  expect(calls).toBe(0);
  const full = await browseBandcamp({ query: "a".repeat(200) });
  expect(full.items).toHaveLength(50);
  expect(full.items[0]?.thumbnail).toBe(
    "https://f4.bcbits.com/img/a0978734060_10.jpg"
  );

  catalogueTransport.fetch = () =>
    Promise.resolve(Response.json({ auto: { results: [] } }));
  const { items } = await browseBandcamp({ query: "missing" });
  expect(items).toEqual([]);

  for (const body of [
    CHALLENGE,
    "not json",
    JSON.stringify({}),
    JSON.stringify({ auto: { results: null } }),
  ]) {
    catalogueTransport.fetch = () => Promise.resolve(new Response(body));
    await expect(browseBandcamp({ query: "tycho" })).rejects.toThrow(
      "Bandcamp's search didn't answer. Try again shortly."
    );
  }
});

test("Bandcamp track and album pages resolve in one GET, verify streamable audio, and reject unplayable releases", async () => {
  const trackUrl = "https://arsider.bandcamp.com/track/track";
  const albumUrl = "https://arsider.bandcamp.com/album/a-che-punto-siamo";
  const hits: string[] = [];

  const pages: Record<string, string> = {
    [trackUrl]: tralbumHtml({
      ogUrl: trackUrl,
      jsonLd: {
        name: "Track",
        byArtist: { name: "Arsider" },
        description: "Track notes",
        image: ARTWORK,
        inAlbum: { name: "A che punto siamo" },
      },
      tralbum: {
        id: 202,
        artist: "Arsider",
        album_url: "/album/a-che-punto-siamo",
        url: trackUrl,
        trackinfo: [
          {
            id: 202,
            title: "Track",
            title_link: "/track/track",
            duration: 123.4,
            file: { "mp3-128": STREAM },
          },
        ],
      },
    }),
    [albumUrl]: tralbumHtml({
      ogUrl: albumUrl,
      jsonLd: {
        name: "A che punto siamo",
        byArtist: { name: "Arsider" },
        description: "Album notes",
        image: ARTWORK,
      },
      tralbum: {
        id: 101,
        artist: "Arsider",
        url: albumUrl,
        trackinfo: [
          {
            id: 202,
            track_num: 1,
            title: "Track One",
            title_link: "/track/track-1",
            duration: 90,
            file: { "mp3-128": STREAM },
          },
          {
            id: 203,
            track_num: 2,
            title: "Unreleased Preorder",
            title_link: "/track/unreleased",
            file: null,
          },
          {
            id: 204,
            track_num: 3,
            title: "Track Two",
            title_link: "/track/track-2",
            duration: 180,
            file: { "mp3-128": STREAM },
          },
        ],
      },
    }),
    "https://arsider.bandcamp.com/track/locked": tralbumHtml({
      ogUrl: "https://arsider.bandcamp.com/track/locked",
      jsonLd: { name: "Locked", byArtist: { name: "Arsider" } },
      tralbum: {
        id: 999,
        artist: "Arsider",
        url: "https://arsider.bandcamp.com/track/locked",
        trackinfo: [
          { id: 999, title: "Locked", title_link: "/track/locked", file: null },
        ],
      },
    }),
    "https://arsider.bandcamp.com/album/subscriber-only": tralbumHtml({
      ogUrl: "https://arsider.bandcamp.com/album/subscriber-only",
      jsonLd: { name: "Subs Only", byArtist: { name: "Arsider" } },
      tralbum: {
        id: 888,
        artist: "Arsider",
        url: "https://arsider.bandcamp.com/album/subscriber-only",
        trackinfo: [
          {
            id: 889,
            title: "Locked 1",
            title_link: "/track/locked-1",
            file: null,
          },
        ],
      },
    }),
  };

  catalogueTransport.fetch = (input: RequestInfo | URL) =>
    Promise.try(() => {
      const href = requestUrl(input);
      hits.push(href);
      const body = pages[href];
      return body
        ? new Response(body)
        : new Response("Not found", { status: 404 });
    });

  const trackPage = await browseBandcamp({ url: trackUrl });
  expect(hits).toEqual([trackUrl]);
  expect(trackPage.item).toMatchObject({
    provider: "bandcamp",
    kind: "media",
    title: "Track",
    subtitle: "Arsider",
    description: "Track notes",
    duration: 123,
    thumbnail: ARTWORK,
    url: trackUrl,
  });

  hits.length = 0;
  const albumPage = await loadBandcampAlbum(albumUrl);
  expect(hits).toEqual([albumUrl]);
  expect(albumPage.title).toBe("A che punto siamo");
  expect(albumPage.subtitle).toBe("Arsider");
  expect(albumPage.description).toBe("Album notes");
  expect(
    albumPage.items.map((item) => [
      item.title,
      item.url,
      item.collection?.index,
    ])
  ).toEqual([
    ["Track One", "https://arsider.bandcamp.com/track/track-1", 0],
    ["Track Two", "https://arsider.bandcamp.com/track/track-2", 1],
  ]);

  await expect(
    browseBandcamp({ url: "https://arsider.bandcamp.com/track/locked" })
  ).rejects.toThrow("only with a Bandcamp account");
  await expect(
    loadBandcampAlbum("https://arsider.bandcamp.com/album/subscriber-only")
  ).rejects.toThrow("This Bandcamp album has no public tracks.");
  await expect(loadBandcampAlbum(trackUrl)).rejects.toMatchObject({
    status: 400,
  });
});

const collected = (
  id: number,
  type: "a" | "t",
  host: string,
  slug: string,
  tracks?: number
) => ({
  tralbum_id: id,
  tralbum_type: type,
  item_url: `https://${host}.bandcamp.com/${type === "a" ? "album" : "track"}/${slug}`,
  item_title: `${slug} & co`,
  band_name: host,
  item_art_id: 3_758_392_852,
  ...(tracks === undefined ? {} : { num_streamable_tracks: tracks }),
});
test("Bandcamp fan pages browse in one GET, page with POST API, and Play all expands albums concurrently", async () => {
  const blob = {
    fan_data: { fan_id: 957_304, name: "Bimbo in Lacrime", username: "fan" },
    collection_data: {
      item_count: 4,
      last_token: "1789822872:3585349819:a::",
      sequence: ["a1", "t2", "x3"],
    },
    item_cache: {
      collection: {
        a1: collected(1, "a", "label", "first"),
        t2: collected(2, "t", "artist", "single"),
        x3: {
          ...collected(3, "a", "label", "elsewhere"),
          item_url: "https://music.example/album/x",
        },
      },
    },
  };
  const calls: { url: string; method: string; body?: string }[] = [];
  const albumPage = (albumUrl: string, count = 2) => {
    const slug = present(albumUrl.split("/").at(-1));
    return tralbumHtml({
      ogUrl: albumUrl,
      jsonLd: {
        name: `${slug} & co`,
        byArtist: { name: "label" },
        image: ARTWORK,
      },
      tralbum: {
        id: 500,
        artist: "label",
        url: albumUrl,
        trackinfo: Array.from({ length: count }, (_, index) => ({
          id: 5_000 + index,
          track_num: index + 1,
          title: `${slug} ${index + 1}`,
          title_link: `/track/${slug}-song-${index + 1}`,
          duration: 120,
          file: { "mp3-128": STREAM },
        })),
      },
    });
  };

  catalogueTransport.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    Promise.try(() => {
      const url = requestUrl(input);
      const method =
        init?.method ?? (input instanceof Request ? input.method : "GET");
      const body =
        typeof init?.body === "string"
          ? init.body
          : init?.body instanceof Uint8Array
            ? new TextDecoder().decode(init.body)
            : undefined;
      calls.push({ url, method, body });
      if (url === "https://bandcamp.com/fan")
        return new Response(
          `<div id="pagedata" data-blob="${escapeAttr(blob)}"></div>`
        );
      if (url === FAN_API_URL) {
        return Response.json({
          items: [
            collected(4, "t", "artist", "older"),
            collected(5, "a", "label", "removed"),
            collected(6, "a", "label", "second"),
          ],
          more_available: false,
        });
      }
      if (url === "https://label.bandcamp.com/album/removed")
        return new Response("Not found", { status: 404 });
      if (url.startsWith("https://label.bandcamp.com/album/"))
        return new Response(albumPage(url));
      return new Response("Not found", { status: 404 });
    });

  const page = await browseBandcampFan("https://www.bandcamp.com/fan/");
  expect(calls).toHaveLength(1);
  expect(page.item).toMatchObject({
    kind: "collection",
    url: "https://bandcamp.com/fan",
  });
  expect(page.title).toBe("Bimbo in Lacrime's collection");
  expect(page.items.map((item) => [item.kind, item.title])).toEqual([
    ["collection", "first & co"],
    ["media", "single & co"],
  ]);
  expect(page.items[0]?.thumbnail).toBe(
    "https://f4.bcbits.com/img/a3758392852_10.jpg"
  );
  expect(page.nextCursor).toBe("957304/1789822872:3585349819:a::");

  const next = await browseBandcampFan(
    "https://bandcamp.com/fan",
    page.nextCursor
  );
  expect(calls.at(-1)).toEqual({
    url: FAN_API_URL,
    method: "POST",
    body: JSON.stringify({
      count: 24,
      fan_id: 957_304,
      older_than_token: "1789822872:3585349819:a::",
    }),
  });
  expect(next.items.map((item) => item.title)).toEqual([
    "older & co",
    "removed & co",
    "second & co",
  ]);
  expect(next.nextCursor).toBeUndefined();
  await expect(
    browseBandcampFan("https://bandcamp.com/fan", "957304/x&y=1")
  ).rejects.toMatchObject({
    status: 400,
  });

  calls.length = 0;
  const queued = await loadBandcampFan("https://bandcamp.com/fan");
  expect(calls.some((call) => call.body?.includes('"count":100'))).toBe(true);
  expect(
    queued.items.map((item) => [item.title, item.url, item.collection?.index])
  ).toEqual([
    ["first 1", "https://label.bandcamp.com/track/first-song-1", 0],
    ["first 2", "https://label.bandcamp.com/track/first-song-2", 1],
    ["single & co", "https://artist.bandcamp.com/track/single", undefined],
    ["older & co", "https://artist.bandcamp.com/track/older", undefined],
    ["second 1", "https://label.bandcamp.com/track/second-song-1", 0],
    ["second 2", "https://label.bandcamp.com/track/second-song-2", 1],
  ]);

  const started = await startBandcampFan("https://bandcamp.com/fan");
  expect(started.items.map((item) => item.title)).toEqual([
    "first 1",
    "first 2",
    "single & co",
  ]);
  const more = await started.more;
  expect(more?.items.map((item) => item.title)).toEqual([
    "older & co",
    "second 1",
    "second 2",
  ]);
  expect(more?.short).toBe(true);
});

const release = (id: number, slug: string, tracks: number) => ({
  tralbum_id: id,
  tralbum_type: "a",
  item_url: `https://label.bandcamp.com/album/${slug}`,
  item_title: slug,
  num_streamable_tracks: tracks,
});
test("Play all on a Bandcamp fan's list reads spare releases in place of a failed album", async () => {
  const first = Object.fromEntries(
    Array.from({ length: 8 }, (_, index) => [
      `a${index}`,
      release(10 + index, `head-${index}`, 1),
    ])
  );
  const blob = {
    fan_data: { fan_id: 1, name: "Fan" },
    collection_data: {
      item_count: 11,
      last_token: "1:a",
      sequence: Array.from({ length: 8 }, (_, index) => `a${index}`),
    },
    item_cache: { collection: first },
  };
  catalogueTransport.fetch = (input: RequestInfo | URL) =>
    Promise.try(() => {
      const url = requestUrl(input);
      if (url === "https://bandcamp.com/fan")
        return new Response(
          `<div id="pagedata" data-blob="${escapeAttr(blob)}"></div>`
        );
      if (url === FAN_API_URL) {
        return Response.json({
          items: [
            release(100, "gone", 250),
            release(101, "long", 250),
            release(102, "spare", 250),
          ],
          more_available: false,
        });
      }
      if (url.endsWith("/gone"))
        return new Response("Not found", { status: 404 });
      const slug = present(url.split("/").at(-1));
      const count = slug.startsWith("head-") ? 1 : 250;
      return new Response(
        tralbumHtml({
          ogUrl: url,
          jsonLd: { name: slug, byArtist: { name: "label" } },
          tralbum: {
            id: 900,
            artist: "label",
            url,
            trackinfo: Array.from({ length: count }, (_, index) => ({
              id: 9_000 + index,
              track_num: index + 1,
              title: `${slug} ${index}`,
              title_link: `/track/${slug}-${index}`,
              file: { "mp3-128": STREAM },
            })),
          },
        })
      );
    });

  const page = await startBandcampFan("https://bandcamp.com/fan");
  expect(page.items).toHaveLength(4);
  const more = await page.more;
  expect(more?.items).toHaveLength(496);
  expect(more?.items.at(-1)?.title).toBe("spare 241");
  expect(more?.short).toBe(false);
});

test("a Bandcamp link counts whatever its case, and not with letters that only look like its own", () => {
  const link = "https://artist.bandcamp.com/track/song";
  expect(target("HTTPS://Artist.Bandcamp.com/Track/song").url).toBe(link);
  for (const odd of [
    "http\u017f://artist.bandcamp.com/track/song",
    "https://arti\u017ft.bandcamp.com/track/song",
    "https://artist.bandcamp.com/trac\u212a/song",
    "https://artist.bandcamp.com/track/\u017fong",
  ])
    expect(() => target(odd)).toThrow();
});
