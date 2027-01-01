import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  hasWords,
  isOnHome,
  keptFor,
  keptId,
  savedSorts,
  type Kept,
} from "../src/client/sections/saved/kept";
import { createProviders } from "../src/server/providers";
import { openDatabase } from "../src/server/sqlite";
import { openStore } from "../src/server/store";
import type { ProviderId, ProviderItem } from "../src/shared/providers";
import { moved } from "../src/shared/saved";
import { bodyOf } from "./values.fixture";

const page = (
  provider: ProviderId,
  kind: ProviderItem["kind"],
  url: string
): Kept => ({
  key: url,
  kind: "provider",
  item: { id: url, provider, kind, title: url.split("/").at(-1) ?? "", url },
  place: 0,
});
const later = (title: string, url: string, duration?: number): Kept => ({
  key: title,
  kind: "later",
  item: { id: title, title, url, duration },
  place: 0,
});
const all: Kept[] = [
  later("Così fan tutte", "https://www.youtube.com/watch?v=abcdefghijk", 7200),
  later(
    "Texas Sun",
    "https://open.spotify.com/track/24ntSW3QVJzR79lHAAOTaY",
    250
  ),
  page("youtube", "channel", "https://www.youtube.com/@kexp"),
  page("soundcloud", "collection", "https://soundcloud.com/floatingpoints"),
  page(
    "bandcamp",
    "collection",
    "https://khruangbin.bandcamp.com/album/mordechai"
  ),
  page(
    "animeunity",
    "collection",
    "https://www.animeunity.so/anime/12-one-piece"
  ),
  {
    key: "list",
    kind: "list",
    item: {
      id: "list",
      name: "Sunday slow",
      revision: 1,
      updatedAt: 6,
      source: null,
      entryCount: 5,
      totalDuration: 1000,
    },
    place: 0,
  },
  {
    key: "played",
    kind: "played",
    item: {
      mediaId: "played",
      title: "Played",
      position: 0,
      duration: 60,
      watched: true,
      lastPlayedAt: 99,
    },
    place: -99,
  },
];
const keys = (
  ...how: [
    Parameters<typeof keptFor>[1],
    Parameters<typeof keptFor>[2],
    string?,
  ]
) =>
  keptFor(all, how[0], how[1], how[2] ?? "").map((kept) =>
    kept.key.split("/").at(-1)?.replace("watch?v=", "")
  );

test("each thing in Saved has one filter, and All holds everything but what was only played", () => {
  expect(keys("videos", "newest")).toEqual(["Così fan tutte", "12-one-piece"]);
  expect(keys("music", "newest")).toEqual(["Texas Sun", "mordechai"]);
  expect(keys("channels", "newest")).toEqual(["@kexp", "floatingpoints"]);
  expect(keys("lists", "newest")).toEqual(["list"]);
  expect(keys("played", "newest")).toEqual(["played"]);
  expect(keys(undefined, "newest")).toHaveLength(all.length - 1);
});

test("what has no length comes last, in its own order", () => {
  expect(keys(undefined, "shortest").slice(0, 4)).toEqual([
    "Texas Sun",
    "list",
    "Così fan tutte",
    "@kexp",
  ]);
});

test("Home's Saved row has what one plays, without channels, stations and streams", () => {
  const stream: Kept = {
    key: "stream",
    kind: "later",
    item: { id: "stream", title: "Stream", endless: true },
    place: 0,
  };
  expect(
    [...all.slice(0, -1), stream].filter(isOnHome).map((kept) => kept.key)
  ).toEqual([
    "Così fan tutte",
    "Texas Sun",
    "https://khruangbin.bandcamp.com/album/mordechai",
    "https://www.animeunity.so/anime/12-one-piece",
    "list",
  ]);
});

test("what was watched stands last, however it is sorted, and leaves Home", () => {
  const seen: Kept = {
    key: "Seen",
    kind: "later",
    item: { id: "Seen", title: "A film", duration: 1, watched: true },
    place: -1,
  };
  for (const sort of savedSorts)
    expect(keptFor([seen, ...all], undefined, sort, "").at(-1)?.key).toBe(
      "Seen"
    );
  expect(isOnHome(seen)).toBe(false);
});

test("a search finds every word, wherever it stands and without its accents", () => {
  expect(keys(undefined, "newest", "tutte cosi")).toEqual(["Così fan tutte"]);
  expect(keys(undefined, "newest", "spotify")).toEqual(["Texas Sun"]);
  expect(keys("music", "newest", "cosi")).toEqual([]);
});

test("identified songs are searched like the rest", () => {
  expect(hasWords("Halo Beyoncé Radio Alhara", "beyonce halo")).toBe(true);
  expect(hasWords("Halo Beyoncé Radio Alhara", "beyonce hello")).toBe(false);
});

const id = (kept: Kept) => keptId(kept) ?? { kind: "later" as const, id: "" };
test("two people who move things at once each keep theirs", () => {
  const [film, song, channel, artist] = all;
  const list = all.at(-2);
  if (!film || !song || !channel || !artist || !list)
    throw new Error("Five things are saved.");
  const order = [film, song, channel, artist, list];
  const up = { item: id(list), past: id(channel), by: -1 } as const;
  const once = moved(order, up, keptId) ?? [];
  expect(once).toEqual([film, song, list, channel, artist]);
  const top = { item: id(list), past: id(film), by: -1 } as const;
  const both = moved(once, top, keptId) ?? [];
  expect(both[0]).toBe(list);
  expect(moved(both, up, keptId)).toEqual(both);
  expect(
    moved(both, { item: id(list), past: id(song), by: 1 }, keptId)?.[2]
  ).toBe(list);
  expect(moved([film, song], up, keptId)).toBeUndefined();
});

test("a channel that is saved again keeps its place, and Core says that it was there", async () => {
  const providers = createProviders({ databasePath: ":memory:" });
  const save = async (name: string) => {
    const url = `https://www.youtube.com/@${name}`;
    const item = { provider: "youtube", kind: "channel", title: name, url };
    const answer = await providers.handle(
      new Request("http://couch/api/providers/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item }),
      })
    );
    const { isNew } = await bodyOf<{ isNew: boolean }>(answer);
    return isNew;
  };
  expect([await save("kexp"), await save("npr"), await save("kexp")]).toEqual([
    true,
    true,
    false,
  ]);
  const answer = await providers.handle(
    new Request("http://couch/api/providers/favorites")
  );
  const { favorites } = await bodyOf<{ favorites: ProviderItem[] }>(answer);
  expect(favorites.map(({ title }) => title)).toEqual(["npr", "kexp"]);
  providers.close();
});

test("what an older Couch saved still loads, and one damaged entry doesn't take the rest along", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-saved-"));
  const path = join(directory, "couch.sqlite");
  const film = {
    id: "one",
    title: "A film",
    source: "web:https://www.youtube.com/watch?v=abcdefghijk",
  };
  const station = {
    id: "two",
    title: "A station",
    source: "radio:11111111-1111-4111-8111-111111111111",
    kind: "radio" as const,
  };
  const old = openDatabase(path);
  old.exec(`
    CREATE TABLE session (id INTEGER PRIMARY KEY CHECK (id = 1), queue TEXT NOT NULL, volume REAL NOT NULL);
    CREATE TABLE queue_position (id INTEGER PRIMARY KEY CHECK (id = 1), entryId TEXT);
    INSERT INTO queue_position VALUES (1, 'two');
    CREATE TABLE watching_preferences (profileId TEXT PRIMARY KEY, preferences TEXT NOT NULL);
  `);
  old
    .query("INSERT INTO session VALUES (1, ?, 80)")
    .run(JSON.stringify([film, { id: "lost" }, { ...station, live: true }]));
  old.query("INSERT INTO watching_preferences VALUES ('household', ?)").run(
    JSON.stringify({
      audioLanguage: "it",
      subtitleLanguage: "en",
      subtitles: "off",
      speed: 1.25,
      replayGain: "track",
    })
  );
  old.close();
  const store = openStore(path);
  const [playbackId = ""] = store.playbackIds();
  const playback = store.playback(playbackId);
  expect(playback.queue).toEqual([film, { ...station, endless: true }]);
  expect(playback.queueCursorEntryId()).toBe("two");
  store.saveProgress("household", {
    mediaId: "media:lost",
    title: "Lost",
    position: 30,
    duration: 60,
    watched: false,
    lastPlayedAt: 1,
  });
  const damaged = openDatabase(path);
  damaged.exec(`
    UPDATE viewing_progress SET playedBy = '{"deviceId"';
    INSERT INTO history_sources VALUES ('media:lost', '{"id":');
    INSERT INTO device_groups VALUES ('g', 'Nothing', '[{"deviceId":"a","picture":false,"sound":false}]');
  `);
  damaged.close();
  expect(store.sharedHistory().map(({ title }) => title)).toEqual(["Lost"]);
  expect(store.historySource("media:lost")).toBeNull();
  expect(store.groups()).toEqual([]);
  expect(store.playbackPreferences("household").profile).toEqual({
    audioLanguage: "it",
    subtitleLanguage: "en",
    subtitles: "off",
    speed: 1.25,
  });
  store.close();
  rmSync(directory, { recursive: true });
});

test("a row that has to be there is named when it's missing", () => {
  const db = openDatabase(":memory:");
  db.exec("CREATE TABLE installation (id INTEGER, name TEXT)");
  const name = db.query<{ name: string }, []>("SELECT name FROM installation");
  expect(name.get()).toBeNull();
  expect(() => name.one()).toThrow("SELECT name FROM installation");
  db.exec("INSERT INTO installation VALUES (1, 'Couch')");
  expect(name.one().name).toBe("Couch");
  db.close();
});
