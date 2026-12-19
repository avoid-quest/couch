import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRadio } from "../src/server/radio";
import { Database } from "../src/server/sqlite";
import { createRadioSettings } from "../src/server/radio-settings";
import { readRadioSource } from "../src/server/radio-playlists";
import { avoidRadioPlaylistId, radioNow } from "../src/shared/radio";

const m3u = readFileSync("tests/fixtures/radio/community.m3u", "utf8");
const xml = readFileSync("tests/fixtures/radio/community.xml", "utf8");

test("generic source-scoped guides, explicit override, favourites, directory tags and no-guide sources survive reload", async () => {
  const realNow = Date.now;
  Date.now = () => Date.parse("2026-10-24T23:45:00Z");
  const scratch = mkdtempSync(join(tmpdir(), "couch-radio-guides-"));
  const calls: string[] = [];
  const request: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    // avoid radio's stations read their own services through Kit; none answer here.
    if (!url.includes(".example") && !url.includes(".api.radio-browser.info"))
      return new Response(null, { status: 404 });
    if (url.includes(".api.radio-browser.info"))
      return Response.json([
        {
          stationuuid: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
          name: "Directory",
          url: "https://audio.example/dir",
          tags: "Jazz, jazz ,Talk,Deep House",
          bitrate: 128,
        },
      ]);
    if (url.includes("bad-guide") && url.endsWith(".xml")) return new Response("broken guide");
    if (url.endsWith(".xml"))
      return new Response(
        url.includes("override") ? xml.replaceAll("Night Shift", "Other programme") : xml,
      );
    return new Response(url.includes("no-guide") ? m3u.replace(' x-tvg-url="guide.xml"', "") : m3u);
  };
  let radio = createRadio({
    databasePath: join(scratch, "couch.sqlite"),
    fetch: request,
    servers: ["https://fixture.api.radio-browser.info"],
  });
  try {
    const first = await radio.addPlaylist({
      name: "Community",
      url: "https://community.example/list.m3u",
    });
    const second = await radio.addPlaylist({
      name: "Other",
      url: "https://other.example/list.m3u",
      guideUrl: "https://override.example/schedule.xml",
    });
    const bare = await radio.addPlaylist({
      name: "No guide",
      url: "https://no-guide.example/list.m3u",
    });
    const failedGuide = await radio.addPlaylist({
      name: "Bad guide",
      url: "https://bad-guide.example/list.m3u",
    });
    const one = radio.playlistStations({ playlistId: first.id })[0]!,
      two = radio.playlistStations({ playlistId: second.id })[0]!;
    assert.notEqual(one.id, two.id);
    radio.saveFavorite(one);
    const guides = await radio.programmes();
    assert.equal(radioNow(guides[one.id], one.id)?.title, "Night Shift");
    assert.equal(radioNow(guides[two.id], two.id)?.title, "Other programme");
    assert.equal(guides[radio.playlistStations({ playlistId: bare.id })[0]!.id], undefined);
    const failedStation = radio.playlistStations({ playlistId: failedGuide.id })[0]!;
    assert.equal(guides[failedStation.id], undefined);
    assert.equal(radio.getPlayable(failedStation.id).source, failedStation.url);
    assert.equal(calls.includes("https://other.example/guide.xml"), false);
    assert.equal((await radio.metadata.get(one.id, one.url)).programme?.title, "Night Shift");
    const capturedAt = Date.now();
    Date.now = () => Date.parse("2026-10-25T00:45:00Z");
    assert.equal((await radio.metadata.get(one.id, one.url)).programme, null);
    assert.equal(
      (await radio.metadata.get(one.id, one.url, undefined, capturedAt)).programme?.title,
      "Night Shift",
      "Recognition keeps the programme at capture time after its slot ends",
    );
    Date.now = () => capturedAt;
    const [directory] = await radio.search({ q: "Directory" });
    assert.deepEqual(directory!.tags, ["Jazz", "Talk", "Deep House"]);
    radio.saveFavorite(directory);
    await radio.refreshPlaylist(first.id);
    assert.equal(radio.favorites().find((item) => item.id === one.id)?.id, one.id);
    radio.close();
    radio = createRadio({ databasePath: join(scratch, "couch.sqlite"), fetch: request });
    assert.equal(radio.favorites().find((item) => item.id === one.id)?.sourceId, first.id);
    assert.deepEqual(
      radio.favorites().find((item) => item.id === directory!.id)?.tags,
      directory!.tags,
    );
    assert.equal(
      radio.playlists().find((item) => item.id === second.id)?.guideUrl,
      "https://override.example/schedule.xml",
    );
    radio.removePlaylist(first.id);
    assert.equal(radio.getPlayable(one.id).source, one.url);
    assert.equal(
      radio.favorites().some((item) => item.id === one.id),
      true,
    );
  } finally {
    radio.close();
    Date.now = realNow;
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("avoid radio lists Kit's stations under their saved IDs; browsing and playback share one live read with its guide", async () => {
  const hour = 3_600_000;
  const start = Math.floor(Date.now() / hour) * hour;
  const iso = (time: number) => new Date(time).toISOString();
  const slot = (title: string, from: number, genre: string) => ({
    broadcast_title: title,
    start_timestamp: iso(from),
    end_timestamp: iso(from + hour),
    embeds: {
      details: {
        description: `${title} description`,
        genres: [{ value: genre }],
        media: { picture_large: "https://media.ntslive.co.uk/live.jpg" },
        links: [{ rel: "details", href: "https://www.nts.live/api/v2/shows/night-shift" }],
      },
    },
  });
  let liveCalls = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: async (input) => {
      if (String(input) !== "https://www.nts.live/api/v2/live")
        return new Response(null, { status: 404 });
      liveCalls++;
      return Response.json({
        results: ["1", "2"].map((channel_name) => ({
          channel_name,
          now: slot("Night Shift", start, "Soul"),
          next: slot("After Hours", start + hour, "Jazz"),
        })),
      });
    },
  });
  try {
    const catalog = await radio.avoid();
    const listed = await readRadioSource(
      "https://radio.avoid.quest/playlist.m3u",
      avoidRadioPlaylistId,
      async () => new Response(readFileSync("tests/fixtures/radio/avoid.m3u")),
      new AbortController().signal,
    );
    assert.deepEqual(catalog.stations, listed.stations, "the playlist's stations, IDs and order");
    const item = catalog.stations.find(
      (station) => station.tvgId === "avoid-radio-nts-radio-channel-1",
    )!;
    const [a, b] = await Promise.all([radio.metadata.get(item.id, item.url), radio.programmes()]);
    assert.equal(a.programme?.title, "Night Shift");
    assert.equal(a.programme?.genre, "Soul");
    assert.equal(a.programme?.description, "Night Shift description");
    assert.equal(a.programme?.artworkUrl, "https://media.ntslive.co.uk/live.jpg");
    assert.equal(a.programme?.programmeUrl, "https://www.nts.live/shows/night-shift");
    assert.deepEqual(radioNow(b[item.id], item.id), a.programme);
    assert.deepEqual(
      b[item.id]?.programmes.map((show) => show.title),
      ["Night Shift", "After Hours"],
    );
    const reads = liveCalls;
    assert.ok(reads >= 1);
    await Promise.all([radio.metadata.get(item.id, item.url), radio.programmes()]);
    assert.equal(liveCalls, reads, "discovery and playback reuse the station's live read");
    assert.equal(radio.getPlayable(item.id).source, item.url);
    const settings = createRadioSettings(radio);
    const get = () => new Request("http://couch.local/api/radio/programmes");
    assert.equal((await settings.handle(get(), () => null)).status, 401);
    assert.equal(
      (
        await settings.handle(get(), () => ({
          device: null,
          authority: "controller",
          claimAvailable: false,
        }))
      ).status,
      200,
    );
    const post = () =>
      new Request("http://couch.local/api/radio/playlists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Bad",
          url: "https://example.com/list",
          guideUrl: "file:///etc/passwd",
        }),
      });
    assert.equal(
      (
        await settings.handle(post(), () => ({
          device: null,
          authority: "controller",
          claimAvailable: false,
        }))
      ).status,
      403,
    );
    assert.equal(
      (
        await settings.handle(post(), () => ({
          device: null,
          authority: "host",
          claimAvailable: false,
        }))
      ).status,
      400,
    );
  } finally {
    radio.close();
  }
});

test("a forced avoid radio refresh after a finished one reads its stations again", async () => {
  let changes = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: async () => new Response(null, { status: 404 }),
    onChange: () => changes++,
  });
  try {
    await radio.avoid();
    assert.equal(changes, 1);
    await radio.avoid(true);
    assert.equal(changes, 2, "the second refresh ran instead of reusing the first");
  } finally {
    radio.close();
  }
});

test("a failed live read keeps the programme that is still on air", async () => {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const hour = 3_600_000;
  const start = realNow() - 60_000;
  const iso = (time: number) => new Date(time).toISOString();
  const slot = (title: string, from: number) => ({
    broadcast_title: title,
    start_timestamp: iso(from),
    end_timestamp: iso(from + hour),
  });
  let liveCalls = 0;
  let failing = false;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: async (input) => {
      if (String(input) !== "https://www.nts.live/api/v2/live")
        return new Response(null, { status: 404 });
      liveCalls++;
      if (failing) return new Response(null, { status: 500 });
      return Response.json({
        results: ["1", "2"].map((channel_name) => ({
          channel_name,
          now: slot("Night Shift", start),
          next: slot("After Hours", start + hour),
        })),
      });
    },
  });
  try {
    const item = (await radio.avoid()).stations.find(
      (station) => station.tvgId === "avoid-radio-nts-radio-channel-1",
    )!;
    assert.equal((await radio.metadata.get(item.id, item.url)).programme?.title, "Night Shift");
    const reads = liveCalls;
    failing = true;
    offset = 15 * 60_000;
    radio.retryNow();
    const [playing, guides] = await Promise.all([
      radio.metadata.get(item.id, item.url),
      radio.programmes(),
    ]);
    assert.ok(liveCalls > reads, "the live status was read again");
    assert.equal(playing.programme?.title, "Night Shift");
    assert.equal(radioNow(guides[item.id], item.id)?.title, "Night Shift");
  } finally {
    radio.close();
    Date.now = realNow;
  }
});

test("an existing installation adds guide columns without changing saved station identities", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "couch-radio-upgrade-"));
  const databasePath = join(scratch, "couch.sqlite");
  const saved = {
    id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
    name: "Saved station",
    url: "https://audio.example/saved",
    homepage: null,
    countryCode: "IT",
    codec: "MP3",
    bitrate: 128,
  };
  const db = new Database(databasePath);
  db.exec(
    "CREATE TABLE radio_playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, updated_at INTEGER, error TEXT); CREATE TABLE radio_favorites (id TEXT PRIMARY KEY, station TEXT NOT NULL)",
  );
  db.query("INSERT INTO radio_favorites VALUES (?, ?)").run(saved.id, JSON.stringify(saved));
  db.close();
  const radio = createRadio({ databasePath });
  try {
    assert.deepEqual(radio.favorites(), [saved]);
    assert.deepEqual(await radio.getStation(saved.id), saved);
    assert.equal(radio.getPlayable(saved.id).source, saved.url);
    assert.deepEqual(radio.playlists(), []);
  } finally {
    radio.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
