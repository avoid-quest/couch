import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { capturePlaylistEntries } from "../src/server/playlist-entries";
import { createPlaylists } from "../src/server/playlists";
import { openDatabase } from "../src/server/sqlite";
import type { SavedPlaylist } from "../src/shared/playlists";
import { present, statusOf, bodyOf } from "./values.fixture";

afterEach(() => {
  setSystemTime();
});

test("a saved radio station or Live TV channel keeps its station", () => {
  const radio = {
    id: "radio",
    title: "Lyl Radio",
    source: "radio:lyl",
    kind: "radio" as const,
    endless: true,
    station: { id: "lyl", name: "Lyl Radio" },
  };
  const channel = {
    id: "channel",
    title: "Rai 1",
    source: `iptv:${"a".repeat(64)}`,
    endless: true,
    station: { id: "a".repeat(64), name: "Rai 1" },
  };
  expect(capturePlaylistEntries([radio, channel])).toEqual([radio, channel]);
});

test("what plays starts a list or joins one, once, and what a device shares joins none", async () => {
  const folder = mkdtempSync(join(tmpdir(), "couch-lists-"));
  const song = {
    id: "song",
    title: "Pelota",
    source: "web:https://example.com/pelota",
  };
  const mix = {
    id: "mix",
    title: "A mix",
    source: "web:https://example.com/mix",
  };
  const shared = {
    id: "shared",
    title: "A screen",
    source: "live:screen",
    liveSourceId: "screen",
  };
  const lists = createPlaylists({
    databasePath: join(folder, "couch.sqlite"),
    queue: () => [song, mix, shared],
    loadQueue: () => {},
    onChange: () => {},
  });
  const send = async (path: string, body: object) => {
    const response = await lists.handle(
      new Request(`http://couch${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    );
    const { playlist } = await bodyOf<{
      playlist?: SavedPlaylist;
    }>(response);
    return { status: response.status, playlist };
  };
  try {
    const { playlist } = await send("/api/playlists", {
      name: "Evening",
      entryId: "song",
    });
    const path = `/api/playlists/${present(playlist).id}`;
    const add = (entryId: string, revision: number) =>
      send(path, { revision, operation: "add", entryId });
    const both = await add("mix", present(playlist).revision);
    expect(present(both.playlist).entries.map(({ title }) => title)).toEqual([
      "Pelota",
      "A mix",
    ]);
    expect(await statusOf(add("mix", present(both.playlist).revision))).toBe(
      409
    );
    expect(await statusOf(add("shared", present(both.playlist).revision))).toBe(
      400
    );
    expect(await statusOf(add("gone", present(both.playlist).revision))).toBe(
      404
    );
  } finally {
    lists.close();
    rmSync(folder, { recursive: true });
  }
});

const soundCloudSong = (id: string) => ({
  id,
  title: id,
  source: `web:https://soundcloud.com/a/${id}`,
});
test("an evening is saved whole, named by the day it began, and can be named afterwards", async () => {
  const evening = [
    soundCloudSong("played"),
    soundCloudSong("playing"),
    soundCloudSong("waiting"),
  ];
  const playlists = createPlaylists({
    databasePath: ":memory:",
    onChange: () => {},
    queue: () => evening,
    upNext: () => [soundCloudSong("waiting")],
    loadQueue: () => {},
  });
  const send = async (path: string, body: unknown) => {
    const request = new Request(`http://couch/api/playlists${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const response = await playlists.handle(request);
    const { playlist } = await bodyOf<{ playlist: SavedPlaylist }>(response);
    return playlist;
  };
  setSystemTime(new Date(2026, 11, 31, 23, 30));
  const playlist = await send("", {});
  expect(playlist.name).toBe("31 December");
  expect(playlist.entries.map(({ title }) => title)).toEqual([
    "played",
    "playing",
    "waiting",
  ]);
  const again = await send("", {});
  expect(again.id, "a second press").toBe(playlist.id);
  evening.push(soundCloudSong("later"));
  setSystemTime(new Date(2027, 0, 1, 4, 30));
  const night = await send("", {});
  expect(night.name).toBe("31 December 2");
  evening.push(soundCloudSong("tomorrow"));
  setSystemTime(new Date(2027, 0, 1, 12));
  const day = await send("", {});
  expect(day.name).toBe("1 January");
  const rename = { operation: "rename", revision: 1, name: "New Year" };
  const renamed = await send(`/${playlist.id}`, rename);
  expect(renamed.name).toBe("New Year");
  playlists.close();
});

test("a list none of whose entries can be read is hidden, and nothing is saved over it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "couch-lists-"));
  const databasePath = join(folder, "couch.sqlite");
  const song = {
    id: "song",
    title: "Pelota",
    source: "web:https://example.com/pelota",
  };
  const lists = createPlaylists({
    databasePath,
    queue: () => [song],
    loadQueue: () => {},
    onChange: () => {},
  });
  const db = openDatabase(databasePath);
  const unreadable = JSON.stringify([{ id: 7 }, { title: "No source" }]);
  for (const [id, entries] of [
    ["empty", "[]"],
    ["odd", unreadable],
  ] as const)
    db.query(
      "INSERT INTO saved_playlists (id, name, name_key, revision, updatedAt, entries) VALUES (?, ?, ?, 1, 1, ?)"
    ).run(id, id, id, entries);
  const shown = () =>
    bodyOf<{ playlists: { id: string; entryCount: number }[] }>(
      lists.handle(new Request("http://couch/api/playlists"))
    );
  const { playlists } = await shown();
  expect(playlists.map(({ id, entryCount }) => [id, entryCount])).toEqual([
    ["empty", 0],
  ]);
  const saved = await lists.handle(
    new Request("http://couch/api/playlists/odd", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: 1, operation: "saveQueue" }),
    })
  );
  expect(saved.ok).toBe(false);
  expect(
    db
      .query<{ entries: string }>(
        "SELECT entries FROM saved_playlists WHERE id = 'odd'"
      )
      .get()?.entries
  ).toBe(unreadable);
  db.close();
  lists.close();
  rmSync(folder, { recursive: true });
});
