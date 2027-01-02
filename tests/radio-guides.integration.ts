import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { createRadio } from "../src/server/radio";
import { readRadioSource } from "../src/server/radio-playlists";
import { createRadioSettings } from "../src/server/radio-settings";
import { Database } from "../src/server/sqlite";
import { avoidRadioPlaylistId, radioNow } from "../src/shared/radio";
import { urlOf, present, statusOf } from "./values.fixture";

const m3u = readFileSync("tests/fixtures/radio/community.m3u", "utf8");
const xml = readFileSync("tests/fixtures/radio/community.xml", "utf8");

void test("generic source-scoped guides, explicit override, favourites, directory tags and no-guide sources survive reload", async () => {
  const realNow = Date.now;
  Date.now = () => Date.parse("2026-10-24T23:45:00Z");
  const scratch = mkdtempSync(join(tmpdir(), "couch-radio-guides-"));
  const calls: string[] = [];
  const request: typeof fetch = (input) =>
    Promise.try(() => {
      const url = urlOf(input);
      calls.push(url);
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
      if (url.includes("bad-guide") && url.endsWith(".xml"))
        return new Response("broken guide");
      if (url.endsWith(".xml"))
        return new Response(
          url.includes("override")
            ? xml.replaceAll("Night Shift", "Other programme")
            : xml
        );
      return new Response(
        url.includes("no-guide")
          ? m3u.replace(' x-tvg-url="guide.xml"', "")
          : m3u
      );
    });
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
    const one = present(radio.playlistStations({ playlistId: first.id })[0]),
      two = present(radio.playlistStations({ playlistId: second.id })[0]);
    assert.notEqual(one.id, two.id);
    radio.saveFavorite(one);
    const guides = await radio.programmes();
    assert.equal(radioNow(guides[one.id], one.id)?.title, "Night Shift");
    assert.equal(radioNow(guides[two.id], two.id)?.title, "Other programme");
    assert.equal(
      guides[present(radio.playlistStations({ playlistId: bare.id })[0]).id],
      undefined
    );
    const failedStation = present(
      radio.playlistStations({
        playlistId: failedGuide.id,
      })[0]
    );
    assert.equal(guides[failedStation.id], undefined);
    assert.equal(radio.getPlayable(failedStation.id).source, failedStation.url);
    assert.equal(calls.includes("https://other.example/guide.xml"), false);
    const { programme } = await radio.metadata.get(one.id, one.url);
    assert.equal(programme?.title, "Night Shift");
    const capturedAt = Date.now();
    Date.now = () => Date.parse("2026-10-25T00:45:00Z");
    const nightLater = await radio.metadata.get(one.id, one.url);
    assert.equal(nightLater.programme, null);
    Date.now = () => capturedAt;
    const [directory] = await radio.search({ q: "Directory" });
    assert.deepEqual(present(directory).tags, ["Jazz", "Talk", "Deep House"]);
    radio.saveFavorite(directory);
    await radio.refreshPlaylist(first.id);
    assert.equal(
      radio.favorites().find((item) => item.id === one.id)?.id,
      one.id
    );
    radio.close();
    radio = createRadio({
      databasePath: join(scratch, "couch.sqlite"),
      fetch: request,
    });
    assert.equal(
      radio.favorites().find((item) => item.id === one.id)?.sourceId,
      first.id
    );
    assert.deepEqual(
      radio.favorites().find((item) => item.id === present(directory).id)?.tags,
      present(directory).tags
    );
    assert.equal(
      radio.playlists().find((item) => item.id === second.id)?.guideUrl,
      "https://override.example/schedule.xml"
    );
    radio.removePlaylist(first.id);
    assert.equal(radio.getPlayable(one.id).source, one.url);
    assert.equal(
      radio.favorites().some((item) => item.id === one.id),
      true
    );
  } finally {
    radio.close();
    Date.now = realNow;
    rmSync(scratch, { recursive: true, force: true });
  }
});

const iso = (time: number) => new Date(time).toISOString();
const get = () => new Request("http://couch.local/api/radio/programmes");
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
void test("avoid radio lists Kit's stations under their saved IDs; browsing and playback share one live read with its guide", async () => {
  const hour = 3_600_000;
  const start = Math.floor(Date.now() / hour) * hour;
  const slot = (title: string, from: number, genre: string) => ({
    broadcast_title: title,
    start_timestamp: iso(from),
    end_timestamp: iso(from + hour),
    embeds: {
      details: {
        description: `${title} description`,
        genres: [{ value: genre }],
        media: { picture_large: "https://media.ntslive.co.uk/live.jpg" },
        links: [
          {
            rel: "details",
            href: "https://www.nts.live/api/v2/shows/night-shift",
          },
        ],
      },
    },
  });
  let liveCalls = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: (input) =>
      Promise.try(() => {
        if (urlOf(input) !== "https://www.nts.live/api/v2/live")
          return new Response(null, { status: 404 });
        liveCalls++;
        return Response.json({
          results: ["1", "2"].map((channel_name) => ({
            channel_name,
            now: slot("Night Shift", start, "Soul"),
            next: slot("After Hours", start + hour, "Jazz"),
          })),
        });
      }),
  });
  try {
    const catalog = await radio.avoid();
    const listed = await readRadioSource(
      "https://radio.avoid.quest/playlist.m3u",
      avoidRadioPlaylistId,
      () =>
        Promise.try(
          () => new Response(readFileSync("tests/fixtures/radio/avoid.m3u"))
        ),
      new AbortController().signal
    );
    assert.deepEqual(
      catalog.stations,
      listed.stations,
      "the playlist's stations, IDs and order"
    );
    const item = present(
      catalog.stations.find(
        (station) => station.tvgId === "avoid-radio-nts-radio-channel-1"
      )
    );
    const [a, b] = await Promise.all([
      radio.metadata.get(item.id, item.url),
      radio.programmes(),
    ]);
    assert.equal(a.programme?.title, "Night Shift");
    assert.equal(a.programme?.genre, "Soul");
    assert.equal(a.programme?.description, "Night Shift description");
    assert.equal(
      a.programme?.artworkUrl,
      "https://media.ntslive.co.uk/live.jpg"
    );
    assert.equal(
      a.programme?.programmeUrl,
      "https://www.nts.live/shows/night-shift"
    );
    assert.deepEqual(radioNow(b[item.id], item.id), a.programme);
    assert.deepEqual(
      b[item.id]?.programmes.map((show) => show.title),
      ["Night Shift", "After Hours"]
    );
    const reads = liveCalls;
    assert.ok(reads >= 1);
    await Promise.all([
      radio.metadata.get(item.id, item.url),
      radio.programmes(),
    ]);
    assert.equal(
      liveCalls,
      reads,
      "discovery and playback reuse the station's live read"
    );
    assert.equal(radio.getPlayable(item.id).source, item.url);
    const settings = createRadioSettings(radio);
    assert.equal(await statusOf(settings.handle(get(), () => null)), 401);
    assert.equal(
      await statusOf(
        settings.handle(get(), () => ({
          device: null,
          authority: "controller",
          claimAvailable: false,
        }))
      ),
      200
    );
    assert.equal(
      await statusOf(
        settings.handle(post(), () => ({
          device: null,
          authority: "controller",
          claimAvailable: false,
        }))
      ),
      403
    );
    assert.equal(
      await statusOf(
        settings.handle(post(), () => ({
          device: null,
          authority: "host",
          claimAvailable: false,
        }))
      ),
      400
    );
  } finally {
    radio.close();
  }
});

void test("the shows of all stations are read one station at a time, so Core passes on sound in between", async () => {
  let together = 0,
    most = 0,
    reads = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: () =>
      Promise.try(() => {
        reads++;
        most = Math.max(most, ++together);
        setImmediate(() => (together = 0));
        return new Response(null, { status: 404 });
      }),
  });
  try {
    await radio.avoid();
    reads = most = 0;
    await radio.programmes();
    assert.ok(
      reads > 5 && most < reads / 2,
      `${most} of ${reads} reads in one go`
    );
  } finally {
    radio.close();
  }
});

void test("a slow station holds up nobody: the others' shows come first, and its own with a change", async () => {
  const slow = Promise.withResolvers<Response>();
  const silent = Promise.withResolvers<Response>();
  let changes = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    onChange: () => changes++,
    fetch: async (input) => {
      const { hostname } = new URL(urlOf(input));
      if (hostname === "www.nts.live")
        return Response.json({
          results: [
            { channel_name: "1", now: { broadcast_title: "Quick show" } },
          ],
        });
      if (hostname === "ch2.radioalhara.net") return slow.promise;
      if (hostname === "radioblackout.org") return silent.promise;
      return new Response(null, { status: 404 });
    },
  });
  const titles = async () =>
    Object.values(await radio.programmes())
      .map(({ live }) => live?.title ?? "")
      .toSorted();
  try {
    await radio.avoid();
    changes = 0;
    const start = Date.now();
    assert.deepEqual(await titles(), ["Quick show"]);
    const waited = Date.now() - start;
    assert.ok(waited >= 900 && waited < 3_000, `${waited} ms`);
    assert.equal(changes, 0);

    slow.resolve(Response.json({ title: "Slow show" }));
    silent.resolve(new Response(null, { status: 404 }));
    while (!changes) await sleep(10);
    assert.deepEqual(await titles(), ["Quick show", "Slow show"]);
    await sleep(50);
    assert.equal(changes, 1, "a list that has everything announces nothing");
  } finally {
    radio.close();
  }
});

const inHours = (offset: number) =>
  `${new Date(Date.now() + offset * 3_600_000).toISOString().slice(0, 19)}Z`;
void test("a station whose service got slow and broken keeps its coming shows, and is not asked in a loop", async () => {
  let reads = 0,
    looks = 0,
    broken = false;
  const ends = `${new Date(Date.now() + 1_500).toISOString().slice(0, 19)}Z`;
  const radio = createRadio({
    databasePath: ":memory:",
    onChange: () => void look(),
    fetch: async (input) => {
      if (new URL(urlOf(input)).hostname !== "www.nts.live")
        return new Response(null, { status: 404 });
      reads++;
      if (broken) {
        await sleep(1_100);
        return new Response(null, { status: 500 });
      }
      return Response.json({
        results: [
          {
            channel_name: "1",
            now: {
              broadcast_title: "Now",
              start_timestamp: inHours(-1),
              end_timestamp: ends,
            },
            next: {
              broadcast_title: "Later",
              start_timestamp: inHours(1),
              end_timestamp: inHours(2),
            },
          },
        ],
      });
    },
  });
  const look = async () => {
    looks++;
    const guides = Object.values(await radio.programmes());
    return guides.flatMap(({ programmes }) =>
      programmes.map(({ title }) => title)
    );
  };
  try {
    await radio.avoid();
    await look();
    await sleep(1_600);
    broken = true;
    reads = looks = 0;
    const all = await look();
    assert.ok(
      all.includes("Later"),
      "a slow answer hides nothing that is known"
    );
    await sleep(2_400);
    assert.ok(looks <= 2, `${looks} looks`);
    assert.ok(reads <= 2, `${reads} reads`);
  } finally {
    radio.close();
  }
});

void test("a forced avoid radio refresh after a finished one reads its stations again", async () => {
  let changes = 0;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: () => Promise.resolve(new Response(null, { status: 404 })),
    onChange: () => changes++,
  });
  try {
    await radio.avoid();
    assert.equal(changes, 1);
    await radio.avoid(true);
    assert.equal(
      changes,
      2,
      "the second refresh ran instead of reusing the first"
    );
  } finally {
    radio.close();
  }
});

void test("a failed live read keeps the programme that is still on air", async () => {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const hour = 3_600_000;
  const start = realNow() - 60_000;
  const slot = (title: string, from: number) => ({
    broadcast_title: title,
    start_timestamp: iso(from),
    end_timestamp: iso(from + hour),
  });
  let liveCalls = 0;
  let failing = false;
  const radio = createRadio({
    databasePath: ":memory:",
    fetch: (input) =>
      Promise.try(() => {
        if (urlOf(input) !== "https://www.nts.live/api/v2/live")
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
      }),
  });
  try {
    const { stations } = await radio.avoid();
    const item = present(
      stations.find(
        (station) => station.tvgId === "avoid-radio-nts-radio-channel-1"
      )
    );
    const { programme } = await radio.metadata.get(item.id, item.url);
    assert.equal(programme?.title, "Night Shift");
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

void test("an existing installation adds guide columns without changing saved station identities", async () => {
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
    "CREATE TABLE radio_playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, updated_at INTEGER, error TEXT); CREATE TABLE radio_favorites (id TEXT PRIMARY KEY, station TEXT NOT NULL)"
  );
  db.query("INSERT INTO radio_favorites VALUES (?, ?)").run(
    saved.id,
    JSON.stringify(saved)
  );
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

void test("a list whose website doesn't answer, or stops in the middle, says so in words", async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "couch-radio-silent-"));
  const radio = createRadio({ databasePath: join(scratch, "couch.sqlite") });
  const website = createServer((socket) => {
    socket.once("data", () =>
      socket.end("HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\n#EXTM3U\n")
    );
  });
  t.after(() => {
    radio.close();
    website.close();
    rmSync(scratch, { recursive: true, force: true });
  });
  await once(website.listen(0, "127.0.0.1"), "listening");
  const address = website.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/list.m3u`;
  const silent = { message: "The website didn't answer. Check its link." };
  await assert.rejects(radio.addPlaylist({ name: "Community", url }), silent);
  website.close();
  const [list] = radio.playlists();
  assert.equal(list?.error, silent.message);
  await assert.rejects(radio.refreshPlaylist(list.id), silent);
});
