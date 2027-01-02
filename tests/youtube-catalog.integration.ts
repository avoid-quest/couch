import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import type { Media, Collection } from "@avoid.quest/sources";
import type { DirectPage } from "@avoid.quest/sources/youtube-direct";

import {
  providerCollectionCursor,
  readCollectionSearch,
} from "../src/client/collection-pagination";
import { createContinuationResolver } from "../src/server/continuation";
import { createForLater } from "../src/server/for-later";
import { providerMetadata } from "../src/server/provider-metadata";
import { createProviders } from "../src/server/providers";
import { providerItemId } from "../src/server/providers/http";
import {
  createYouTubeBrowser,
  createYouTubePlaylistLoader,
} from "../src/server/providers/youtube";
import { createSession } from "../src/server/session";
import { Database } from "../src/server/sqlite";
import { openStore } from "../src/server/store";
import { parseCommand } from "../src/server/validation";
import type { ForLaterItem } from "../src/shared/for-later";
import type { QueueEntry } from "../src/shared/protocol";
import type {
  BrowseRequest,
  ProviderItem,
  ProviderPage,
} from "../src/shared/providers";
import { present, standIn, statusOf, bodyOf, jsonIn } from "./values.fixture";

type Browse = NonNullable<Parameters<typeof createProviders>[0]["browse"]>;

const channel = "https://www.youtube.com/channel/UC4eYXhJI4-7wSWc8UNRwD4A";
const alias = "https://www.youtube.com/@nprmusic";
const playlist = "https://www.youtube.com/playlist?list=PLabcdefghijk";
const creator = { title: "NPR Music", url: channel };
const channelItem: Collection = {
  id: present(channel.split("/").at(-1)),
  url: channel,
  title: creator.title,
  kind: "channel",
  type: "collection",
  source: "youtube",
};
const video = (id = "abcdefghijk"): Media => ({
  id,
  title: `Video ${id}`,
  url: `https://www.youtube.com/watch?v=${id}`,
  source: "youtube",
  kind: "video",
  type: "media",
});
function playlistPage(
  entries: Media[],
  {
    total = entries.length,
    url = playlist,
    offset = 0,
  }: { total?: number | null; url?: string; offset?: number } = {}
): DirectPage {
  const title = "Fixture playlist";
  return {
    collection: {
      id: "PLabcdefghijk",
      kind: "playlist",
      type: "collection",
      source: "youtube",
      url,
      title,
    },
    total: total ?? undefined,
    items: entries.map((item, index) => ({
      ...item,
      parent: { title, url, index: index + offset },
    })),
  };
}
const runner = (page: DirectPage) => () => Promise.resolve(page);
const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (path: string) => new Request(`http://localhost${path}`);
const flush = () => nextTurn();

function catalog(
  browse: (
    request: BrowseRequest,
    signal?: AbortSignal
  ) => Promise<ProviderPage>,
  databasePath = ":memory:"
) {
  return createProviders({
    databasePath,
    browse: standIn<Browse>({ youtube: browse }),
  });
}
async function readFavorites(providers: ReturnType<typeof createProviders>) {
  const response = await providers.handle(get("/api/providers/favorites"));
  const { favorites } = await bodyOf<{ favorites: ProviderItem[] }>(response);
  return favorites;
}
async function readLater(later: ReturnType<typeof forLater>) {
  const response = await later.handle(get("/api/for-later"));
  const { items } = await bodyOf<{ items: ForLaterItem[] }>(response);
  return items;
}
function forLater(providers: ReturnType<typeof createProviders>) {
  return createForLater({
    databasePath: ":memory:",
    onChange() {},
    lookup: () => Promise.reject(new Error("unused")),
    prepare: () => Promise.resolve(),
    reservePlay: () => 0,
    enqueue() {},
    webMetadata: (url, collection) =>
      providerMetadata(providers.cachedItem(url, collection), !!collection),
  });
}

void test("channel aliases and search share one new favorite and canonical section links", async () => {
  const browse = createYouTubeBrowser((source) =>
    Promise.resolve(
      source.kind === "search"
        ? { items: [channelItem] }
        : { items: [], collection: channelItem }
    )
  );
  const providers = catalog(browse);
  try {
    const { items } = await browse({ query: "NPR Music" });
    const searched = present(items[0]);
    for (const path of [
      "@nprmusic",
      "c/nprmusic",
      "user/nprmusic",
      "channel/UC4eYXhJI4-7wSWc8UNRwD4A",
    ]) {
      const page = await browse({ url: `https://www.youtube.com/${path}` });
      assert.equal(page.item?.url, channel);
      assert.equal(page.item?.id, searched.id);
      assert.deepEqual(
        page.items.map((item) => item.url),
        ["videos", "playlists", "shorts", "streams"].map(
          (tab) => `${channel}/${tab}`
        )
      );
      assert.deepEqual(
        page.items.map((item) => item.id),
        page.items.map((item) => providerItemId("youtube", item.url))
      );
      assert.equal(
        await statusOf(
          providers.handle(
            post("/api/providers/favorites", { item: page.item })
          )
        ),
        200
      );
    }
    assert.equal(
      await statusOf(
        providers.handle(post("/api/providers/favorites", { item: searched }))
      ),
      200
    );
    const favorites = await readFavorites(providers);
    assert.equal(favorites.length, 1);
    assert.equal(favorites[0]?.url, channel);
    assert.equal(favorites[0]?.title, creator.title);
  } finally {
    providers.close();
  }
});

void test("a saved item keeps its cover's sizes, one without them its address, and another site's are refused", async () => {
  const browse = createYouTubeBrowser(() =>
    Promise.resolve({
      items: [],
      collection: channelItem,
    })
  );
  const providers = catalog(browse);
  const save = (item: unknown) =>
    providers.handle(post("/api/providers/favorites", { item }));
  try {
    const { item } = await browse({ url: channel });
    const thumbnail = "https://yt3.googleusercontent.com/avatar=s900";
    const images = [
      { url: thumbnail, width: 900, height: 900 },
      {
        url: "https://yt3.googleusercontent.com/avatar=s176",
        width: 176,
        height: 176,
      },
    ];
    for (const wrong of [
      "large",
      [{ url: "file:///etc/passwd", width: 1 }],
      [{ width: 1 }],
    ])
      assert.equal(
        await statusOf(save({ ...item, thumbnail, images: wrong })),
        400
      );
    const saved = async () => {
      const all = await readFavorites(providers);
      return present(all[0]);
    };
    assert.equal(await statusOf(save({ ...item, thumbnail, images })), 200);
    const sized = await saved();
    assert.deepEqual(sized.images, images);
    const other = { ...item, thumbnail, images: undefined };
    assert.equal(await statusOf(save(other)), 200);
    const plain = await saved();
    assert.equal(plain.thumbnail, thumbnail);
  } finally {
    providers.close();
  }
});

void test("failed or unusable channel metadata keeps the requested identity and sections", async () => {
  for (const unavailable of [true, false]) {
    const page = await createYouTubeBrowser(() =>
      Promise.try(() => {
        if (unavailable) throw new Error("metadata unavailable");
        return { items: [] };
      })
    )({ url: alias });
    assert.equal(page.item?.url, alias);
    assert.equal(page.item?.title, "@nprmusic");
    assert.equal(page.item?.id, providerItemId("youtube", alias));
    assert.ok(page.items.every((item) => item.url.startsWith(`${alias}/`)));
  }
  const controller = new AbortController();
  await assert.rejects(
    createYouTubeBrowser(() =>
      Promise.try(() => {
        controller.abort();
        throw controller.signal.reason;
      })
    )({ url: alias }, controller.signal),
    { name: "AbortError" }
  );
});

void test("legacy and newly saved ID titles use their known channel name without looking up or rewriting legacy data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-youtube-title-"));
  const databasePath = join(directory, "favorites.sqlite");
  const url = "https://www.youtube.com/channel/UCDKjZ6tnLsoxSEfy0GMsfbw";
  const legacy: ProviderItem = {
    id: providerItemId("youtube", url),
    provider: "youtube",
    kind: "channel",
    url,
    title: "UCDKjZ6tnLsoxSEfy0GMsfbw",
    subtitle: "Sabaku no Pureeyaa",
    thumbnail: "https://yt3.googleusercontent.com/avatar=s900",
  };
  const db = new Database(databasePath);
  db.exec(
    "CREATE TABLE provider_favorites (id TEXT PRIMARY KEY, item TEXT NOT NULL, position INTEGER NOT NULL)"
  );
  db.query("INSERT INTO provider_favorites VALUES (?, ?, ?)").run(
    legacy.id,
    JSON.stringify(legacy),
    7
  );
  let changes = 0,
    lookups = 0;
  const providers = createProviders({
    databasePath,
    onChange() {
      changes++;
    },
    browse: standIn<Browse>({
      youtube: () =>
        Promise.try(() => {
          lookups++;
          throw new Error("Saved must not browse");
        }),
    }),
  });
  const read = async () => readFavorites(providers);
  try {
    assert.deepEqual(await read(), [{ ...legacy, title: legacy.subtitle }]);
    assert.equal(
      db
        .query<{ item: string }, [string]>(
          "SELECT item FROM provider_favorites WHERE id = ?"
        )
        .get(legacy.id)?.item,
      JSON.stringify(legacy)
    );
    assert.equal(
      changes,
      0,
      "reading Saved leaves the stored legacy entry intact"
    );
    assert.equal(lookups, 0, "a known saved name needs no metadata lookup");
    const saved = await providers.handle(
      post("/api/providers/favorites", { item: legacy })
    );
    const { item } = await bodyOf<{ item: ProviderItem }>(saved);
    assert.equal(item.title, legacy.subtitle);
    assert.equal(
      jsonIn<ProviderItem>(
        present(
          db
            .query<{ item: string }, [string]>(
              "SELECT item FROM provider_favorites WHERE id = ?"
            )
            .get(legacy.id)
        ).item
      ).title,
      legacy.subtitle
    );
    const custom = { ...legacy, title: "My  streams", description: "My note" };
    await providers.handle(post("/api/providers/favorites", { item: custom }));
    assert.deepEqual(await read(), [custom]);
    await providers.handle(
      post("/api/providers/favorites", {
        item: { ...legacy, subtitle: undefined },
      })
    );
    const [first] = await read();
    assert.equal(
      first?.title,
      legacy.title,
      "an unknown name keeps the address fallback"
    );
    await providers.handle(
      post("/api/providers/favorites", {
        item: { ...legacy, kind: "collection" },
      })
    );
    const [unknown] = await read();
    assert.equal(
      unknown?.title,
      legacy.title,
      "the fallback applies only to channels"
    );
  } finally {
    providers.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

for (const duplicate of [false, true]) {
  void test(`alias migration preserves chosen metadata${duplicate ? " from an existing canonical bookmark" : ""}`, async () => {
    const providers = catalog(
      createYouTubeBrowser(runner({ collection: channelItem, items: [] }))
    );
    const saved: ProviderItem = {
      id: providerItemId("youtube", alias),
      provider: "youtube",
      kind: "channel",
      url: alias,
      title: "My  concerts",
      description: "My note",
      thumbnail: "https://yt3.googleusercontent.com/custom=s900",
    };
    const canonical = {
      ...saved,
      id: providerItemId("youtube", channel),
      url: channel,
      title: "My  music",
      description: "Canonical note",
    };
    const other = {
      ...saved,
      id: providerItemId("youtube", `${alias}-other`),
      url: `${alias}-other`,
    };
    const request = () =>
      get(
        `/api/providers/youtube/items?${new URLSearchParams({ url: alias })}`
      );
    const read = async () => readFavorites(providers);
    try {
      await providers.handle(post("/api/providers/favorites", { item: saved }));
      if (duplicate)
        await providers.handle(
          post("/api/providers/favorites", { item: canonical })
        );
      await providers.handle(post("/api/providers/favorites", { item: other }));
      assert.equal(await statusOf(providers.handle(request())), 200);
      const expected = [
        other,
        duplicate ? canonical : { ...saved, id: canonical.id, url: channel },
      ];
      assert.deepEqual(await read(), expected);
      await providers.handle(request());
      assert.deepEqual(
        await read(),
        expected,
        "cached resolution preserves the same bookmark and order"
      );
      assert.equal(
        await statusOf(
          providers.handle(
            new Request(
              `http://localhost/api/providers/favorites/${canonical.id}`,
              {
                method: "DELETE",
              }
            )
          )
        ),
        204
      );
      assert.deepEqual(await read(), [other]);
    } finally {
      providers.close();
    }
  });
}

void test("channel video credits survive browse, Save and full-list Queue metadata", async () => {
  const url = `${alias}/videos`;
  const run = runner({
    collection: channelItem,
    items: [
      {
        ...video(),
        subtitle: creator.title,
        creator: { name: creator.title, url: channel },
      },
    ],
  });
  const providers = catalog(createYouTubeBrowser(run));
  const later = forLater(providers);
  try {
    const response = await providers.handle(
      get(`/api/providers/youtube/items?${new URLSearchParams({ url })}`)
    );
    assert.equal(response.status, 200);
    const page = await bodyOf<ProviderPage>(response);
    const item = present(page.items[0]);
    assert.deepEqual(page.parent, creator);
    assert.deepEqual(item.creator, creator);
    assert.equal(item.subtitle, creator.title);
    const saved = await later.handle(
      post("/api/for-later", {
        reference: { kind: "web", url: item.url, title: item.title },
      })
    );
    assert.equal(saved.status, 201);
    const [kept] = await readLater(later);
    assert.deepEqual(kept?.creator, creator);
    const list = await createYouTubePlaylistLoader(run)(url);
    const loaded = present(list.items[0]);
    assert.deepEqual(providerMetadata(loaded).creator, creator);
    assert.equal(
      loaded.collection,
      undefined,
      "channel tabs do not define automatic continuation"
    );
  } finally {
    later.close();
    providers.close();
  }
});

void test("entry creators take precedence; playlist and search owners are never inherited", async () => {
  const other = {
    title: "Another channel",
    url: "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
  };
  const entries = [
    video(),
    { ...video("bcdefghijkl"), creator: { name: other.title, url: other.url } },
  ];
  for (const url of [
    playlist,
    `${alias}/videos`,
    `${alias}/playlists`,
    undefined,
  ]) {
    const run = runner(
      url === playlist
        ? playlistPage(entries)
        : { items: entries, collection: url ? channelItem : undefined }
    );
    const page = await createYouTubeBrowser(run)(
      url ? { url } : { query: "music" }
    );
    assert.deepEqual(
      page.items.map((item) => item.creator),
      [undefined, other]
    );
    if (url && !url.endsWith("/playlists")) {
      const loaded = await createYouTubePlaylistLoader(run)(url);
      assert.deepEqual(
        loaded.items.map((item) => item.creator),
        page.items.map((item) => item.creator)
      );
    }
  }
});

void test("complete playlist contexts preserve duplicate positions and continuation uses the selected occurrence", async () => {
  const load = createYouTubePlaylistLoader(
    runner(
      playlistPage([
        video(),
        video("bcdefghijkl"),
        video(),
        video("cdefghijklm"),
      ])
    )
  );
  const page = await load(playlist);
  assert.deepEqual(
    page.items.map((item) => item.collection),
    [0, 1, 2, 3].map((index) => ({
      title: "Fixture playlist",
      url: playlist,
      index,
    }))
  );
  const resolve = createContinuationResolver(() => Promise.resolve(page));
  const selected = present(page.items[2]);
  const entry = {
    id: "selected",
    source: `web:${selected.url}`,
    title: selected.title,
    collection: selected.collection,
  };
  const next = await resolve(entry, new AbortController().signal);
  assert.deepEqual(
    next?.entries.map((item) => item.collection?.index),
    [3]
  );
  assert.equal(
    await resolve(
      { ...entry, collection: { ...present(selected.collection), index: 1 } },
      new AbortController().signal
    ),
    null
  );
  assert.equal(
    await resolve(
      { ...entry, collection: { title: "Fixture playlist", url: playlist } },
      new AbortController().signal
    ),
    null,
    "a duplicate needs its occurrence"
  );
});

void test("a list goes on from a video whose place in it has shifted", async () => {
  const load = createYouTubePlaylistLoader(
    runner(playlistPage([video(), video("bcdefghijkl"), video("cdefghijklm")]))
  );
  const { items } = await load(playlist);
  const played = present(items[1]);
  const rest = await createContinuationResolver(() =>
    Promise.resolve({
      title: "List",
      items,
    })
  )(
    {
      id: "played",
      source: `web:${played.url}`,
      title: played.title,
      collection: { ...present(played.collection), index: 2 },
    },
    new AbortController().signal
  );
  assert.deepEqual(
    rest?.entries.map((item) => item.source),
    [`web:${present(items[2]).url}`]
  );
});

void test("a playlist plays what it still has, and an empty or mismatched one is rejected", async () => {
  const all = playlistPage([
    video(),
    video("bcdefghijkl"),
    video("cdefghijklm"),
  ]);
  const gaps = {
    ...all,
    items: [present(all.items[0]), channelItem, present(all.items[2])],
    unavailable: true,
  };
  const page = await createYouTubePlaylistLoader(runner(gaps))(playlist);
  assert.deepEqual(
    page.items.map((item) => item.collection?.index),
    [0, 1]
  );
  for (const [raw, error] of [
    [playlistPage([]), /empty/u],
    [playlistPage([video()], { url: `${playlist}X` }), /sent another list/u],
  ] as const)
    await assert.rejects(
      createYouTubePlaylistLoader(runner(raw))(playlist),
      error
    );
  const full = await createYouTubePlaylistLoader(
    runner(playlistPage(Array.from({ length: 500 }, () => video())))
  )(playlist);
  assert.equal(full.items.length, 500);
  assert.equal(full.items.at(-1)?.collection?.index, 499);
  const long = await createYouTubePlaylistLoader(
    runner(
      playlistPage(
        Array.from({ length: 501 }, () => video()),
        { total: 4626 }
      )
    )
  )(playlist);
  assert.equal(long.items.length, 500);
  assert.equal(long.count, 4626);
  const { items } = await createYouTubePlaylistLoader(
    runner(playlistPage([video(), video()], { total: null }))
  )(playlist);
  assert.equal(items.length, 2);
});

for (const mode of ["append", "play"] as const) {
  void test(`whole-playlist ${mode} retains manual precedence without repeating queued occurrences`, async () => {
    const page = await createYouTubePlaylistLoader(
      runner(
        playlistPage([
          video(),
          video("bcdefghijkl"),
          video(),
          video("cdefghijklm"),
        ])
      )
    )(playlist);
    const entries = page.items.map((item, index): QueueEntry => ({
      id: `entry-${index}`,
      title: item.title,
      source: `web:${item.url}`,
      ...providerMetadata(item, true),
    }));
    const store = openStore(":memory:");
    const resolve = createContinuationResolver(() => Promise.resolve(page));
    let resolutions = 0;
    const session = createSession(
      { ...store, ...store.playback("playlist") },
      () => {},
      () => {},
      {
        resolveSource: (entry) => ({ source: entry.source.slice(4) }),
        resolveContinuation: async (entry, signal) => {
          resolutions++;
          return resolve(entry, signal);
        },
      }
    );
    const played: string[] = [];
    const record = () =>
      played.push(
        present(
          session.state.queue.find(
            (entry) => entry.id === session.state.currentEntryId
          )
        ).source
      );
    const next = () => {
      void session.command({
        type: "next",
        playbackId: present(session.state.player.playbackId),
      });
    };
    try {
      const added = session.loadQueue(
        entries,
        mode === "play" ? "play" : "append"
      );
      if (mode !== "play")
        void session.command({ type: "play", entryId: present(added[0]).id });
      record();
      await flush();
      const manual = {
        id: "manual",
        title: "Manual choice",
        source: `web:${video("defghijklmn").url}`,
      };
      void session.command({
        type: "enqueue",
        entry: manual,
        placement: "next",
      });
      next();
      record();
      next();
      record();
      next();
      record();
      assert.deepEqual(
        session.state.autoplay?.upcoming.map((entry) => entry.source),
        [present(entries[3]).source]
      );
      next();
      record();
      assert.deepEqual(session.state.autoplay?.upcoming, []);
      const count = session.state.queue.length;
      session.observe({
        ...session.state.player,
        status: "playing",
        position: 1,
        duration: 100,
        seekable: true,
      });
      session.observe({
        ...session.state.player,
        status: "ended",
        position: 100,
        duration: 100,
        seekable: true,
      });
      assert.equal(session.state.queue.length, count);
      assert.equal(session.state.player.status, "ended");
      assert.deepEqual(played, [
        present(entries[0]).source,
        manual.source,
        ...entries.slice(1).map((entry) => entry.source),
      ]);
      assert.equal(resolutions, mode === "play" ? 0 : 1);
    } finally {
      session.close();
      store.close();
    }
  });
}

const longPlaylist = (_source: unknown, offset: number, limit: number) =>
  Promise.try(() => ({
    ...playlistPage(
      Array.from({ length: limit }, (_, index) =>
        video(String(offset + index).padStart(11, "a"))
      ),
      { total: 2425, offset }
    ),
    nextCursor: String(offset + limit),
  }));
void test("the last advertised page preserves every occurrence through route parsing, Save and Queue/Play commands", async () => {
  const providers = catalog(createYouTubeBrowser(longPlaylist));
  const later = forLater(providers);
  try {
    const browse = createYouTubeBrowser(longPlaylist);
    const { nextCursor } = await browse({ url: playlist, cursor: "2376" });
    assert.equal(nextCursor, "2400");
    const response = await providers.handle(
      get(
        `/api/providers/youtube/items?${new URLSearchParams({ url: playlist, cursor: "2400" })}`
      )
    );
    assert.equal(response.status, 200);
    const page = await bodyOf<ProviderPage>(response);
    assert.equal(page.items.length, 24);
    assert.equal(page.nextCursor, undefined);
    assert.deepEqual(
      page.items.map((item) => item.collection?.index),
      Array.from({ length: 24 }, (_, index) => 2400 + index)
    );
    for (const item of page.items) {
      const context = present(item.collection);
      const route = readCollectionSearch(
        jsonIn<Record<string, unknown>>(
          JSON.stringify({ provider: "youtube", url: item.url, context })
        )
      );
      assert.deepEqual(route.context, context);
      assert.equal(providerCollectionCursor("youtube", context), "2400");
      const saved = await later.handle(
        post("/api/for-later", {
          reference: {
            kind: "web",
            url: item.url,
            title: item.title,
            collection: { url: playlist, index: context.index },
          },
        })
      );
      assert.equal(saved.status, 201, `Save occurrence ${context.index}`);
      const { item: kept } = await bodyOf<{ item: ForLaterItem }>(saved);
      assert.deepEqual(kept.collection, context);
    }
    const all = await readLater(later);
    assert.equal(all.length, 24);
    for (const cursor of ["2401", "2424", "-24", "24.5"])
      await assert.rejects(browse({ url: playlist, cursor }), /too old/u);
    for (const index of [-1, 0, 2399, 2400, 2401, 2423, 2424, 1.5]) {
      const context = { title: "Fixture playlist", url: playlist, index };
      const valid = Number.isInteger(index) && index >= 0 && index <= 2423;
      assert.equal(
        readCollectionSearch({ provider: "youtube", url: video().url, context })
          .context?.index,
        valid ? index : undefined
      );
      const command = () =>
        parseCommand(
          JSON.stringify({
            type: "command",
            requestId: "boundary",
            action: {
              type: "enqueueProvider",
              provider: "youtube",
              shape: "atom",
              url: video().url,
              collection: context,
            },
          })
        );
      if (valid) assert.doesNotThrow(command);
      else assert.throws(command, /can't play this/u);
      const saved = await later.handle(
        post("/api/for-later", {
          reference: {
            kind: "web",
            url: video().url,
            title: "Boundary",
            collection: context,
          },
        })
      );
      assert.equal(saved.status < 400, valid, `Save guard occurrence ${index}`);
    }
  } finally {
    later.close();
    providers.close();
  }
});
