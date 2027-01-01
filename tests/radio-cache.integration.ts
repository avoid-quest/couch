import assert from "node:assert/strict";
import { test } from "node:test";

import { createRadio } from "../src/server/radio";
import { present } from "./values.fixture";

void test("configured playlist rows take precedence over fresh directory search metadata", async () => {
  let stationId = "",
    directoryCalls = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://fixture.api.radio-browser.info"],
    fetch: (input) =>
      Promise.try(() => {
        if (String(input) === "https://playlist.example/radio.m3u")
          return new Response(
            "#EXTM3U\n#EXTINF:-1,Playlist FM\nhttps://audio.example/fm\n"
          );
        directoryCalls++;
        return Response.json([
          {
            stationuuid: stationId,
            name: "Directory FM",
            url: "https://audio.example/old",
            homepage: "",
            countrycode: "IT",
            codec: "MP3",
            bitrate: 128,
          },
        ]);
      }),
  });
  try {
    const playlist = await radio.addPlaylist({
      name: "My stations",
      url: "https://playlist.example/radio.m3u",
    });
    const [local] = radio.playlistStations({ playlistId: playlist.id });
    assert.ok(local);
    stationId = local.id;
    const [search] = await radio.search({ q: "FM" });
    assert.equal(search?.name, "Directory FM");
    assert.deepEqual(await radio.getStation(stationId), local);
    assert.equal(directoryCalls, 2);
  } finally {
    radio.close();
  }
});

void test("a favorite saved with main's station ID is still found, played and matched by the directory", async () => {
  const id = "9617a958-0601-11e8-ae97-52543be04c81";
  const saved = {
    id,
    name: "Saved FM",
    url: "http://audio.example/saved",
    homepage: null,
    countryCode: "IT",
    codec: "MP3",
    bitrate: 128,
  };
  const lookups: string[] = [];
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://fixture.api.radio-browser.info"],
    fetch: (input) =>
      Promise.try(() => {
        lookups.push(String(input));
        return Response.json([
          {
            stationuuid: id.toUpperCase(),
            name: "Saved FM",
            url: "http://audio.example/saved",
            countrycode: "IT",
            codec: "MP3",
            bitrate: 128,
          },
        ]);
      }),
  });
  try {
    radio.saveFavorite(saved);
    assert.deepEqual(radio.favorites(), [saved]);
    assert.deepEqual(await radio.getStation(id.toUpperCase()), saved);
    assert.equal(radio.getPlayable(id.toUpperCase()).source, saved.url);
    assert.deepEqual(lookups, []);
    const [found] = await radio.search({ q: "Saved", countrycode: "it" });
    assert.equal(found?.id, id);
    assert.equal(found?.url, saved.url);
    const search = new URL(present(lookups[0]));
    assert.equal(search.pathname, "/json/stations/search");
    assert.equal(search.searchParams.get("countrycode"), "IT");
    assert.equal(search.searchParams.has("is_https"), false);
  } finally {
    radio.close();
  }
});

void test("a directory search finds stations by name, then by genre, each once", async () => {
  let genres = false;
  const station = (id: number, name: string) => ({
    stationuuid: `00000000-0000-4000-8000-00000000000${id}`,
    name,
    url: `https://audio.example/${id}`,
    homepage: "",
    countrycode: "US",
    codec: "MP3",
    bitrate: 128,
  });
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://fixture.api.radio-browser.info"],
    fetch: (input) =>
      Promise.try(() => {
        const { searchParams } = new URL(String(input));
        if (searchParams.get("tag") === "jazz" && !genres)
          return new Response(null, { status: 500 });
        if (searchParams.get("tag") === "jazz")
          return Response.json([station(1, "KEXP"), station(2, "Jazz FM")]);
        if (searchParams.get("name") === "jazz")
          return Response.json([station(2, "Jazz FM")]);
        return Response.json([]);
      }),
  });
  try {
    const names = async () => {
      const all = await radio.search({ q: "jazz" });
      return all.map(({ name }) => name);
    };
    assert.deepEqual(await names(), ["Jazz FM"]);
    genres = true;
    assert.deepEqual(await names(), ["Jazz FM", "KEXP"]);
  } finally {
    radio.close();
  }
});

void test("a silent Radio Browser mirror is given up after main's 3 s", async () => {
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://silent.api.radio-browser.info"],
    fetch: (_input, init) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      init?.signal?.addEventListener("abort", () =>
        reject(init.signal?.reason)
      );
      return promise;
    },
  });
  try {
    const start = Date.now();
    await assert.rejects(radio.search({ q: "jazz" }), { status: 503 });
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 2_900 && elapsed < 5_000, `${elapsed} ms`);
  } finally {
    radio.close();
  }
});
