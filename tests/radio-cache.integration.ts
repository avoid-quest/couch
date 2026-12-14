import assert from "node:assert/strict";
import { test } from "node:test";
import { createRadio } from "../src/server/radio";

test("configured playlist rows take precedence over fresh directory search metadata", async () => {
  let stationId = "",
    directoryCalls = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://fixture.api.radio-browser.info"],
    fetch: async (input) => {
      if (String(input) === "https://playlist.example/radio.m3u")
        return new Response("#EXTM3U\n#EXTINF:-1,Playlist FM\nhttps://audio.example/fm\n");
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
    },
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
    assert.equal(directoryCalls, 1);
  } finally {
    radio.close();
  }
});

test("recognition resolves only catalog or directory stations and preserves their identity", async (t) => {
  const directoryStation = {
    stationuuid: "01234567-89ab-4cde-8fab-0123456789ab",
    name: "Directory FM",
    url: "https://audio.example/fm",
    homepage: "",
    countrycode: "IT",
    codec: "MP3",
    bitrate: 128,
  };
  const lookups: string[] = [];
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://fixture.api.radio-browser.info"],
    fetch: async (input) => {
      const url = new URL(String(input));
      lookups.push(url.href);
      if (url.hostname === "playlist.example")
        return new Response("#EXTM3U\n#EXTINF:-1,Playlist FM\nhttps://playlist.example/fm\n");
      return Response.json([directoryStation]);
    },
  });
  t.after(() => radio.close());
  const playlist = await radio.addPlaylist({
    name: "Radio",
    url: "https://playlist.example/radio.m3u",
  });
  const [local] = radio.playlistStations({ playlistId: playlist.id });
  assert.ok(local);
  assert.deepEqual(await radio.getStationByUrl(local.url), local);
  const lookedUp = await radio.getStationByUrl(directoryStation.url);
  assert.equal(lookedUp.id, directoryStation.stationuuid);
  assert.equal(lookedUp.name, directoryStation.name);
  assert.equal(new URL(lookups.at(-1)!).pathname, "/json/stations/byurl");
  assert.equal(new URL(lookups.at(-1)!).searchParams.get("url"), directoryStation.url);
  await assert.rejects(radio.getStationByUrl("https://example.com/not-radio"), { status: 404 });
  await assert.rejects(radio.getStationByUrl("file:///tmp/song.mp3"), { status: 400 });
  const [cached] = await radio.search({ q: "FM" });
  const before = lookups.length;
  assert.deepEqual(await radio.getStationByUrl(directoryStation.url), cached);
  assert.equal(lookups.length, before);
  assert.deepEqual(radio.favorites(), []);
});

test("a favorite saved with main's station ID is still found, played and matched by the directory", async () => {
  // main's ID: Radio Browser's bare stationuuid, lowercased; the directory may send it in capitals.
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
    fetch: async (input) => {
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
    },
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
    const search = new URL(lookups[0]!);
    assert.equal(search.pathname, "/json/stations/search");
    assert.equal(search.searchParams.get("countrycode"), "IT");
    assert.equal(search.searchParams.has("is_https"), false);
  } finally {
    radio.close();
  }
});

test("a silent Radio Browser mirror is given up after main's 3 s", async () => {
  const radio = createRadio({
    databasePath: ":memory:",
    servers: ["https://silent.api.radio-browser.info"],
    fetch: (_input, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      ),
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
