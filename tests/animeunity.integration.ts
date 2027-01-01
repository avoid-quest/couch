import assert from "node:assert/strict";
import { test } from "node:test";

import { createForLater } from "../src/server/for-later";
import { createProviders } from "../src/server/providers";
import { providerItemId } from "../src/server/providers/http";
import {
  animeUnityOrigin,
  animeUnityPageUrl,
  isAnimeUnityHost,
} from "../src/shared/animeunity";
import {
  animeUnityTitle,
  browseAnimeUnity,
  loadAnimeUnityList,
} from "./kit-video.fixture";
import { resolveAnimeUnityLink } from "./kit-video.fixture";
import { present, statusOf, bodyOf } from "./values.fixture";

const transport = "https://animeunity.cv";
const anime = `${animeUnityOrigin}/anime/12-one-piece`;
const episode = `${anime}/5987`;
const row = {
  id: 12,
  slug: "one-piece",
  title: null,
  title_eng: "One Piece",
  imageurl: "https://img.animeunity.so/anime/one-piece.jpg",
  plot: "A pirate&#039;s adventure.",
  date: "1999",
  type: "TV",
  dub: 0,
  episodes_length: 24,
};
const ep = (number = 1, extra: Record<string, unknown> = {}) => ({
  id: 5986 + number,
  anime_id: 12,
  number: String(number),
  public: 1,
  scws_id: 304644 + number,
  link: "One.Piece.mkv",
  ...extra,
});
const attribute = (value: unknown) =>
  JSON.stringify(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
const embed =
  "https://vixcloud.cc/embed/304645?token=55119f2c6d8c2ba4fc85ee216976e62e&expires=1797414560&canPlayFHD=1";
function titleHtml(
  rows = [ep(), ep(2)],
  count = 2,
  selected: unknown = rows[0],
  extra: Record<string, unknown> = {}
) {
  return `<video-player anime="${attribute({ ...row, ...extra })}" episode="${attribute(selected)}" episodes="${attribute(rows)}" episodes_count="${count}" embed_url="${embed.replace(/&/g, "&amp;")}"></video-player>`;
}
function archiveHtml(rows: unknown[], total = rows.length) {
  return `<meta name="csrf-token" content="JgDTH2JZ5KXR9AIq1112AtObea7nh6PpxOtkxioi"><archivio records="${attribute(rows)}" tot_count="${total}"></archivio>`;
}
const cookies = {
  "Set-Cookie": "animeunity_session=anonymous; Path=/; HttpOnly",
};
type Call = { url: string; init?: RequestInit };
const fixture = (
  body: string | ((call: Call) => string | Response),
  calls: Call[] = []
) =>
  ((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.try(() => {
      const call = { url: String(input), init };
      calls.push(call);
      assert.equal(init?.credentials, "omit");
      assert.equal(
        init?.redirect,
        isAnimeUnityHost(new URL(call.url).hostname) && init?.method !== "POST"
          ? "manual"
          : "error"
      );
      const result = typeof body === "function" ? body(call) : body;
      return result instanceof Response ? result : new Response(result);
    })) as typeof fetch;

void test("AnimeUnity canonical references distinguish title and database episode IDs", () => {
  assert.equal(
    animeUnityPageUrl("http://animeunity.so/anime/12-one-piece/5987/")?.href,
    episode
  );
  assert.equal(animeUnityPageUrl(`${anime}/`)?.href, anime);
  assert.equal(isAnimeUnityHost("www.animeunity.so"), true);
  for (const value of [
    episode.replace("/anime/", ".evil.example/anime/"),
    episode.replace("www.", "cdn."),
    `${episode}?token=private`,
    `${episode}#x`,
    episode.replace("https://", "https://user:secret@"),
    episode.replace("/anime/", ":444/anime/"),
    `${anime}/0`,
    `${anime}/1/2`,
    `${anime}/%31`,
    `${anime}/5987\n`,
  ])
    assert.equal(animeUnityPageUrl(value), undefined, value);
});

void test("AnimeUnity uses its moved origin for browsing and legacy saved episode playback", async () => {
  assert.equal(animeUnityOrigin, "https://www.animeunity.so");
  for (const host of [
    "animeunity.to",
    "www.animeunity.to",
    "animeunity.so",
    "www.animeunity.so",
  ]) {
    assert.equal(isAnimeUnityHost(host), true);
    assert.equal(
      animeUnityPageUrl(`https://${host}/anime/12-one-piece/5987`)?.href,
      episode
    );
  }
  for (const host of [
    "animeunity.to.evil.example",
    "cdn.animeunity.to",
    "notanimeunity.to",
  ])
    assert.equal(isAnimeUnityHost(host), false);
  const calls: Call[] = [];
  await browseAnimeUnity({}, undefined, fixture(archiveHtml([row]), calls));
  await browseAnimeUnity(
    { url: "https://www.animeunity.so/archivio?title=naruto" },
    undefined,
    fixture(archiveHtml([row]), calls)
  );
  await browseAnimeUnity(
    { url: "https://www.animeunity.so/anime/12-one-piece" },
    undefined,
    fixture(titleHtml(), calls)
  );
  await resolveAnimeUnityLink(
    "https://www.animeunity.so/anime/12-one-piece/5987",
    undefined,
    playback(playerHtml, manifest, calls)
  );
  for (const path of [
    "/archivio",
    "/archivio?title=naruto",
    "/anime/12-one-piece",
    "/anime/12-one-piece/5987",
  ])
    assert.ok(
      calls.some((call) => call.url === transport + path),
      path
    );
  const player = calls.find((call) => call.url === embed);
  assert.ok(player);
  assert.equal(
    new Headers(player.init?.headers).get("Referer"),
    transport + "/"
  );
});

void test("catalogue and search read only public collection metadata", async () => {
  const calls: Call[] = [];
  const page = await browseAnimeUnity(
    { query: "one & piece" },
    undefined,
    fixture(archiveHtml([row, { ...row, id: 20, slug: "../../bad" }]), calls)
  );
  assert.ok(
    calls.some(({ url }) => {
      const search = new URL(url);
      return (
        search.origin === transport &&
        search.pathname === "/archivio" &&
        search.searchParams.get("title") === "one & piece"
      );
    })
  );
  assert.equal(page.item, undefined);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]?.url, anime);
  assert.equal(page.items[0]?.kind, "collection");
  assert.equal(page.items[0]?.description, "A pirate's adventure.");
  assert.equal(page.items[0]?.subtitle, "1999 · TV · SUB ITA");
});

const moved = "https://www.animeunity.test";
const recoveryFixture = (
  handle: (call: Call) => Response | Promise<Response>,
  calls: Call[] = []
) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    assert.equal(init?.credentials, "omit");
    assert.ok(init?.signal);
    return handle(call);
  }) as typeof fetch;

void test("a domain redirect heals browsing, search pagination and saved title requests", async () => {
  const calls: Call[] = [];
  const request = recoveryFixture((call) => {
    if (call.url.startsWith("https://vixcloud.cc/")) {
      if (call.url.includes("/embed/"))
        assert.equal(
          new Headers(call.init?.headers).get("referer"),
          `${moved}/`
        );
      return new Response(call.url.includes("/embed/") ? playerHtml : manifest);
    }
    if (new URL(call.url).origin === transport)
      return new Response(null, { status: 302, headers: { Location: moved } });
    assert.equal(new URL(call.url).origin, moved);
    if (call.init?.method === "POST") {
      const headers = new Headers(call.init.headers);
      assert.equal(headers.get("referer"), `${moved}/archivio?title=naruto`);
      assert.equal(headers.get("cookie"), "animeunity_session=anonymous");
      return new Response(JSON.stringify({ records: [row], tot: 31 }));
    }
    return call.url.includes("/anime/")
      ? new Response(titleHtml())
      : new Response(archiveHtml([row], 31), { headers: cookies });
  }, calls);
  const { items } = await browseAnimeUnity({}, undefined, request);
  assert.equal(items[0]?.url, anime);
  const found = await browseAnimeUnity(
    { query: "naruto", cursor: "30" },
    undefined,
    request
  );
  assert.equal(found.items.length, 1);
  const series = await browseAnimeUnity(
    { url: "https://animeunity.so/anime/12-one-piece" },
    undefined,
    request
  );
  assert.equal(series.items.length, 2);
  const { metadata } = await resolveAnimeUnityLink(episode, undefined, request);
  assert.equal(metadata.title, "One Piece — Episode 1");
  assert.deepEqual(
    calls
      .filter((call) => call.init?.method === "POST")
      .map((call) => new URL(call.url).origin),
    [moved]
  );
  for (const origin of [transport, moved]) {
    const catalogue = calls.find((call) => call.url === origin + "/archivio");
    assert.equal(catalogue?.init?.redirect, "manual");
  }
  const redirected = calls.find((call) => call.url === moved + "/archivio");
  assert.deepEqual([...new Headers(redirected?.init?.headers)], []);
});

void test("invalid redirects are never followed", async () => {
  for (const candidate of [
    "https://animeunity.to.evil.example",
    "https://127.0.0.1",
    "https://cdn.animeunity.to",
    "http://animeunity.test",
    "https://user:secret@animeunity.test",
    "https://animeunity.test:444",
    "https://animeunity.test/?token=private",
  ]) {
    const calls: Call[] = [];
    const request = recoveryFixture((call) => {
      if (new URL(call.url).origin === transport)
        return new Response(null, {
          status: 302,
          headers: { Location: candidate },
        });
      throw new TypeError("getaddrinfo ENOTFOUND");
    }, calls);
    await assert.rejects(
      () => browseAnimeUnity({}, undefined, request),
      /didn't load/
    );
    assert.ok(
      !calls.some((call) => new URL(call.url).host === new URL(candidate).host),
      candidate
    );
  }
});

void test("catalogue pagination follows the public CSRF protocol with temporary anonymous cookies", async () => {
  const calls: Call[] = [];
  const firstRows = Array.from({ length: 30 }, (_, index) => ({
    ...row,
    id: index + 1,
  }));
  const request = fixture((call) => {
    if (call.init?.method !== "POST")
      return new Response(archiveHtml(firstRows, 31), { headers: cookies });
    assert.equal(call.url, `${transport}/archivio/get-animes`);
    const headers = new Headers(call.init.headers);
    assert.equal(headers.get("Cookie"), "animeunity_session=anonymous");
    assert.equal(
      headers.get("X-CSRF-TOKEN"),
      "JgDTH2JZ5KXR9AIq1112AtObea7nh6PpxOtkxioi"
    );
    assert.deepEqual(
      JSON.parse(
        call.init.body instanceof Uint8Array
          ? new TextDecoder().decode(call.init.body)
          : String(call.init.body)
      ),
      {
        title: "one piece",
        offset: 30,
        type: false,
        year: false,
        order: false,
        status: false,
        genres: false,
        dubbed: false,
        season: false,
      }
    );
    return JSON.stringify({ records: [row], tot: 31 });
  }, calls);
  const { nextCursor } = await browseAnimeUnity(
    { query: "one piece" },
    undefined,
    request
  );
  assert.equal(nextCursor, "30");
  const next = await browseAnimeUnity(
    { query: "one piece", cursor: "30" },
    undefined,
    request
  );
  assert.equal(next.items.length, 1);
  assert.equal(next.nextCursor, undefined);
  assert.ok(calls.some((call) => call.init?.method === "POST"));
});

void test("title rows carry ordered episode identities, exact known indices and parent metadata", async () => {
  const page = await browseAnimeUnity(
    { url: anime },
    undefined,
    fixture(titleHtml())
  );
  assert.equal(page.item?.kind, "collection");
  assert.deepEqual(
    page.items.map((item) => item.url),
    [episode, `${anime}/5988`]
  );
  assert.deepEqual(page.items[1]?.collection, {
    title: "One Piece",
    url: anime,
    index: 1,
  });
  const direct = await browseAnimeUnity(
    { url: `${anime}/5988` },
    undefined,
    fixture(titleHtml([ep(), ep(2)], 2, ep(2)))
  );
  assert.equal(direct.item?.kind, "media");
  assert.equal(direct.item?.title, "One Piece — Episode 2");
  assert.deepEqual(direct.items, [direct.item]);
  assert.deepEqual(direct.parent, direct.item?.collection);
});

void test("queue lists collect bounded ranges and never silently truncate a long anime", async () => {
  const rows = Array.from({ length: 120 }, (_, index) => ep(index + 1));
  const lastPage = async (count: number) => {
    const { lastCursor } = await browseAnimeUnity(
      { url: anime },
      undefined,
      fixture(titleHtml(rows, count))
    );
    return lastCursor;
  };
  assert.equal(await lastPage(120), undefined);
  assert.equal(await lastPage(240), "121");
  assert.equal(await lastPage(1180), "1081");
  const page = await loadAnimeUnityList(
    anime,
    undefined,
    fixture((call) =>
      call.url.includes("/info_api/")
        ? JSON.stringify({ episodes_count: 122, episodes: [ep(121), ep(122)] })
        : titleHtml(rows, 122)
    )
  );
  assert.equal(page.items.length, 122);
  assert.equal(page.items.at(-1)?.collection?.index, 121);
  await assert.rejects(
    () =>
      loadAnimeUnityList(
        anime,
        undefined,
        fixture((call) =>
          call.url.includes("/info_api/")
            ? JSON.stringify({ episodes_count: 122, episodes: [ep(121)] })
            : titleHtml(rows, 122)
        )
      ),
    /changed/
  );
  const calls: Call[] = [];
  await assert.rejects(
    () =>
      loadAnimeUnityList(
        anime,
        undefined,
        fixture(titleHtml(rows, 1180), calls)
      ),
    /more than 500/
  );
  assert.ok(!calls.some((call) => call.url.includes("/info_api/")));
});

void test("unpublished episodes and malformed title identities cannot enter playable lists", async () => {
  const title = await browseAnimeUnity(
    { url: anime },
    undefined,
    fixture(titleHtml([ep(), ep(2, { public: 0, link: "private-file.mkv" })]))
  );
  assert.deepEqual(
    title.items.map((row) =>
      Number(new URL(row.url).pathname.split("/").at(-1))
    ),
    [5987]
  );
  assert.equal(JSON.stringify(title).includes("private-file.mkv"), false);
  const page = await loadAnimeUnityList(
    anime,
    undefined,
    fixture(titleHtml([ep(), ep(2, { public: 0 })]))
  );
  assert.deepEqual(
    page.items.map((item) => item.url),
    [episode]
  );
  await assert.rejects(
    () =>
      animeUnityTitle(
        `${anime}/5988`,
        undefined,
        fixture(
          titleHtml([ep(), ep(2, { public: 0 })], 2, ep(2, { public: 0 }))
        )
      ),
    /doesn't have this/
  );
  await assert.rejects(
    () =>
      animeUnityTitle(
        anime,
        undefined,
        fixture(titleHtml([ep()], 1, ep(), { id: 999 }))
      ),
    /website changed/
  );
  const long = await browseAnimeUnity(
    { url: anime },
    undefined,
    fixture(titleHtml([ep()], 1, ep(), { title_eng: "x".repeat(200) }))
  );
  assert.equal(long.items[0]?.title.length, 200);
});

void test("invalid URL targets, cursors and queries fail before requests", async () => {
  let calls = 0;
  const never = (() =>
    Promise.try(() => {
      calls++;
      throw new Error("Unexpected request");
    })) as typeof fetch;
  for (const request of [
    { url: "https://evil.example/archivio" },
    { url: `${animeUnityOrigin}/embed-url/5987` },
    { url: `${transport}/archivio?token=secret` },
    { url: anime, cursor: "2" },
    { url: episode, cursor: "121" },
    { cursor: "https://evil.example" },
    { query: "x" },
    { cursor: "100001" },
  ])
    await assert.rejects(() => browseAnimeUnity(request, undefined, never));
  await assert.rejects(() =>
    loadAnimeUnityList(`${transport}/archivio`, undefined, never)
  );
  assert.equal(calls, 0);
});

const playerHtml = `<script>window.masterPlaylist = { params: { 'token': 'aff47512f4e237ec21d794b0d15b03c7', 'expires': '1797414595', 'asn': '', }, url: 'https://vixcloud.cc/playlist/304645?b=1', }</script>`;
const manifest =
  "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480\nhttps://vixcloud.cc/playlist/304645?type=video\n";
const playback = (html = playerHtml, hls = manifest, calls: Call[] = []) =>
  fixture(
    (call) =>
      call.url.startsWith(`${transport}/anime/`)
        ? titleHtml()
        : call.url.startsWith("https://vixcloud.cc/embed/")
          ? html
          : hls,
    calls
  );

void test("Vixcloud resolution copies the public playlist protocol and retains episode metadata", async () => {
  const calls: Call[] = [];
  const media = await resolveAnimeUnityLink(
    episode,
    undefined,
    playback(
      playerHtml + '<script>window.thumbnailsUrl = "/preview.vtt";</script>',
      manifest,
      calls
    )
  );
  assert.deepEqual(media.preview, {
    kind: "vtt",
    url: "https://vixcloud.cc/preview.vtt",
  });
  const url = new URL(media.url);
  assert.equal(url.pathname, "/playlist/304645");
  assert.equal(
    url.searchParams.get("token"),
    "aff47512f4e237ec21d794b0d15b03c7"
  );
  assert.equal(url.searchParams.get("expires"), "1797414595");
  assert.equal(url.searchParams.get("h"), "1");
  assert.equal(url.searchParams.has("asn"), false);
  assert.equal(media.metadata.title, "One Piece — Episode 1");
  assert.equal(media.metadata.duration, 1440);
  assert.deepEqual(media.headers, {
    "User-Agent": "Mozilla/5.0",
    Referer: "https://vixcloud.cc/",
  });
  assert.deepEqual(media.subtitles, []);
  assert.ok(calls.some((call) => call.url === embed));
  assert.ok(!calls.some((call) => call.url.endsWith("/preview.vtt")));
  assert.equal(
    calls.filter((call) => call.url.startsWith(`${transport}/anime/`)).length,
    1
  );
});

void test("playback follows the Vixcloud domain published by AnimeUnity and pins the playlist to it", async () => {
  for (const host of ["vixcloud.co", "vixcloud.test"]) {
    const request = fixture((call) =>
      new URL(call.url).origin === transport
        ? titleHtml().replaceAll("vixcloud.cc", host)
        : call.url.includes("/embed/")
          ? playerHtml.replaceAll("vixcloud.cc", host)
          : manifest.replaceAll("vixcloud.cc", host)
    );
    const { url } = await resolveAnimeUnityLink(episode, undefined, request);
    assert.equal(new URL(url).hostname, host);
  }
  for (const host of [
    "vixcloud.cc.evil.example",
    "cdn.vixcloud.cc",
    "localhost",
  ]) {
    await assert.rejects(
      () =>
        resolveAnimeUnityLink(
          episode,
          undefined,
          fixture(titleHtml().replaceAll("vixcloud.cc", host))
        ),
      /AnimeUnity changed/
    );
  }
  await assert.rejects(
    () =>
      resolveAnimeUnityLink(
        episode,
        undefined,
        playback(playerHtml.replaceAll("vixcloud.cc", "vixcloud.co"))
      ),
    /AnimeUnity changed/
  );
});

void test("changed player fields, foreign playlists and non-HLS responses fail closed", async () => {
  for (const html of [
    playerHtml.replace("/playlist/304645", "/playlist/999"),
    playerHtml.replace("vixcloud.cc/playlist", "evil.example/playlist"),
    playerHtml.replace("aff47512f4e237ec21d794b0d15b03c7", "'+runCode()+'"),
    playerHtml.replace("'asn': ''", "'arbitrary': 'secret'"),
    "<script>window.masterPlaylist = eval('remote')</script>",
  ])
    await assert.rejects(
      () => resolveAnimeUnityLink(episode, undefined, playback(html)),
      /AnimeUnity changed/
    );
  await assert.rejects(
    () =>
      resolveAnimeUnityLink(
        episode,
        undefined,
        playback(playerHtml, "<html>Challenge</html>")
      ),
    /AnimeUnity changed|doesn't offer this to play/
  );
  const calls: Call[] = [];
  await assert.rejects(
    () =>
      resolveAnimeUnityLink(
        anime,
        undefined,
        playback(playerHtml, manifest, calls)
      ),
    /Choose an episode/
  );
  assert.equal(calls.length, 0);
});

void test("existing AnimeUnity saves match browsed identities and toggle without duplicates", async () => {
  const providers = createProviders({ databasePath: ":memory:" });
  const later = createForLater({
    databasePath: ":memory:",
    onChange() {},
    lookup: () => Promise.reject(new Error("unused")),
    prepare: () => Promise.resolve(),
    reservePlay: () => 0,
    enqueue() {},
  });
  const send = (path: string, body?: unknown, method = body ? "POST" : "GET") =>
    new Request(`http://localhost${path}`, {
      method,
      ...(body
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
  const legacyAnime = "https://www.animeunity.so/anime/12-one-piece";
  const legacyEpisode = `${legacyAnime}/5987`;
  try {
    await providers.handle(
      send("/api/providers/favorites", {
        item: {
          provider: "animeunity",
          kind: "collection",
          title: "One Piece",
          url: legacyAnime,
        },
      })
    );
    await later.handle(
      send("/api/for-later", {
        reference: { kind: "web", title: "Episode 1", url: legacyEpisode },
      })
    );
    const { items } = await browseAnimeUnity(
      {},
      undefined,
      fixture(archiveHtml([row]))
    );
    const collection = present(items[0]);
    const series = await browseAnimeUnity(
      { url: collection.url },
      undefined,
      fixture(titleHtml())
    );
    const media = present(series.items[0]);
    type Kept = { id: string; url: string }[];
    const favorites = async () => {
      const response = await providers.handle(send("/api/providers/favorites"));
      const { favorites } = await bodyOf<{ favorites: Kept }>(response);
      return favorites;
    };
    const saved = async () => {
      const response = await later.handle(send("/api/for-later"));
      const { items } = await bodyOf<{ items: Kept }>(response);
      return items;
    };
    const counts = async () => {
      const [provider, forLater] = [await favorites(), await saved()];
      return [provider.length, forLater.length];
    };
    assert.equal(collection.id, providerItemId("animeunity", legacyAnime));
    const [first] = await favorites();
    const [savedEpisode] = await saved();
    assert.equal(first?.id, collection.id);
    assert.equal(savedEpisode?.url, media.url);
    await providers.handle(
      send("/api/providers/favorites", { item: collection })
    );
    assert.equal(
      await statusOf(
        later.handle(
          send("/api/for-later", {
            reference: { kind: "web", title: media.title, url: media.url },
          })
        )
      ),
      200
    );
    assert.deepEqual(await counts(), [1, 1]);
    await providers.handle(
      send(`/api/providers/favorites/${collection.id}`, undefined, "DELETE")
    );
    const [kept] = await saved();
    await later.handle(send(`/api/for-later/${kept?.id}`, undefined, "DELETE"));
    assert.deepEqual(await counts(), [0, 0]);
    await providers.handle(
      send("/api/providers/favorites", { item: collection })
    );
    await later.handle(
      send("/api/for-later", {
        reference: { kind: "web", title: media.title, url: media.url },
      })
    );
    assert.deepEqual(await counts(), [1, 1]);
  } finally {
    providers.close();
    later.close();
  }
});
