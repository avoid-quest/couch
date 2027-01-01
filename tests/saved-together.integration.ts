import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { playbackMediaId } from "../src/server/progress";
import { openSaved } from "../src/server/saved-order";
import { openDatabase } from "../src/server/sqlite";
import { openStore } from "../src/server/store";
import { authorityFixture, resultOk, until } from "./hub-authority.fixture";
import { present, statusOf, bodyOf } from "./values.fixture";

type Saved = {
  id: string;
  mediaId?: string;
  title?: string;
  name?: string;
  url?: string;
  position?: number;
  watched?: true;
  entryCount?: number;
  totalDuration?: number;
};
type Answer = {
  item?: Saved;
  items?: Saved[];
  favorites?: Saved[];
  playlists?: Saved[];
  places?: Record<string, number>;
  removed?: number;
  error?: string;
};
const read = async (response: Response) => {
  const answer = await bodyOf<Answer>(response);
  return answer;
};
const count = 60;
const numbers = Array.from({ length: count }, (_, index) => index);

const kept = ({ id }: { id: string }) => ({ kind: "later", id });
void test("everything Select can hold goes with one request and comes back with one Undo, each at its place", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) => {
    const answer = await couch.api(path, present(couch.devices[1]).token, body);
    return { status: answer.status, body: await read(answer) };
  };
  const store = openStore(couch.databasePath);
  for (const number of numbers) {
    const entry = {
      id: `entry-${number}`,
      title: `Played ${number}`,
      source: `web:https://soundcloud.com/artist/played-${number}`,
    };
    const mediaId = present(playbackMediaId(entry));
    const progress = {
      position: 70,
      duration: 900,
      watched: false,
      lastPlayedAt: number + 1,
    };
    store.saveProgress(
      "household",
      { mediaId, title: entry.title, ...progress },
      entry
    );
  }
  store.close();
  for (const number of numbers) {
    await ask("/api/for-later", {
      reference: {
        kind: "web",
        url: `https://soundcloud.com/artist/later-${number}`,
        title: `Later ${number}`,
      },
    });
    await ask("/api/providers/favorites", {
      item: {
        provider: "soundcloud",
        kind: "collection",
        title: `Artist ${number}`,
        url: `https://soundcloud.com/artist-${number}`,
      },
    });
  }
  const all = async () => {
    const lists = await Promise.all(
      [
        "/api/for-later",
        "/api/providers/favorites",
        "/api/progress/history?limit=100",
      ].map(async (path) => {
        const { body } = await ask(path);
        return body;
      })
    );
    const [later, favorites, played] = lists;
    return {
      later: present(later?.items),
      favorites: present(favorites?.favorites),
      played: present(played?.items),
    };
  };
  const before = await all();
  assert.equal(before.played.length, count);
  const items = [
    ...before.later.map(({ id }) => ({
      kind: "later",
      id,
    })),
    ...before.favorites.map(({ id }) => ({
      kind: "provider",
      id,
    })),
    ...before.played.map(({ mediaId }) => ({
      kind: "played",
      id: mediaId,
    })),
  ];
  const twice = crypto.randomUUID();
  const both = await Promise.all(
    [1, 2].map(() =>
      ask("/api/saved/remove", { items: items.slice(0, 1), token: twice })
    )
  );
  assert.deepEqual(
    both,
    Array.from({ length: 2 }, () => ({ status: 200, body: { removed: 1 } }))
  );
  await ask("/api/saved/restore", { token: twice });
  const half = items.filter((_, index) => index % 2);
  const token = crypto.randomUUID();
  const removal = await ask("/api/saved/remove", { items: half, token });
  assert.equal(removal.body.removed, half.length);
  const left = await all();
  assert.equal(
    left.later.length + left.favorites.length + left.played.length,
    items.length - half.length
  );
  assert.deepEqual(
    await ask("/api/saved/remove", { items: half, token }),
    removal
  );
  for (const _ of [1, 2]) {
    assert.equal(await statusOf(ask("/api/saved/restore", { token })), 200);
    assert.deepEqual(await all(), before);
  }
  assert.deepEqual(
    await ask("/api/saved/remove", { items: half, token }),
    removal
  );
  assert.deepEqual(await all(), before);
  const unknown = await ask("/api/saved/restore", {
    token: crypto.randomUUID(),
  });
  assert.equal(unknown.status, 410);

  const [first, second, third] = before.later;
  assert.ok(first && second && third);
  const again = crypto.randomUUID();
  await ask("/api/saved/remove", {
    items: [{ kind: "later", id: second.id }],
    token: again,
  });
  await ask("/api/for-later", {
    reference: { kind: "web", url: second.url, title: "Saved again" },
  });
  await ask("/api/saved/move", {
    item: kept(third),
    past: kept(first),
    by: -1,
  });
  await ask("/api/saved/restore", { token: again });
  const { later } = await all();
  const titles = later.map(({ title }) => title);
  assert.equal(titles.filter((title) => title === "Saved again").length, 1);
  assert.ok(!titles.includes(second.title));
  assert.ok(titles.indexOf(third.title) < titles.indexOf(first.title));

  for (const wrong of [
    [],
    [{ kind: "nothing", id: "x" }],
    [{ kind: "list", id: "x" }],
    "all",
  ])
    assert.equal(
      await statusOf(
        ask("/api/saved/remove", {
          items: wrong,
          token: crypto.randomUUID(),
        })
      ),
      400
    );
});

void test("a list whose name was taken since comes back beside it, with everything removed with it", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) =>
    read(await couch.api(path, present(couch.devices[1]).token, body));
  const db = openDatabase(couch.databasePath);
  const save = (id: string, name: string) =>
    db
      .query(
        "INSERT INTO saved_playlists (id, name, name_key, revision, updatedAt, entries) VALUES (?, ?, ?, 1, 1, '[]')"
      )
      .run(id, name, name.toLowerCase());
  save("mine", "Party");
  save("other", "Quiet");
  const token = crypto.randomUUID();
  const items = ["mine", "other"].map((id) => ({
    kind: "list",
    id,
    revision: 1,
  }));
  const { removed } = await ask("/api/saved/remove", { items, token });
  assert.equal(removed, 2);
  save("theirs", "PARTY");
  save("third", "Party 2");
  db.close();
  await ask("/api/saved/restore", { token });
  const { playlists } = await ask("/api/playlists");
  assert.deepEqual(
    playlists?.map(({ id, name }) => [id, name]),
    [
      ["theirs", "PARTY"],
      ["third", "Party 2"],
      ["mine", "Party 3"],
      ["other", "Quiet"],
    ]
  );
});

void test("what leaves Continue stays in Played, and Undo brings back where it was left", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) =>
    read(await couch.api(path, present(couch.devices[1]).token, body));
  const store = openStore(couch.databasePath);
  const entry = {
    id: "film",
    title: "Film",
    source: "web:https://soundcloud.com/artist/film",
  };
  const mediaId = present(playbackMediaId(entry));
  const progress = {
    position: 700,
    duration: 900,
    watched: false,
    lastPlayedAt: 5,
  };
  store.saveProgress(
    "household",
    { mediaId, title: "Film", ...progress },
    entry
  );
  store.close();
  const held = async () => {
    const { items } = await ask("/api/progress/history?unfinished");
    return items?.map(({ position }) => position);
  };
  const token = crypto.randomUUID();
  const items = [{ kind: "continue", id: mediaId }];
  assert.deepEqual(await ask("/api/saved/remove", { items, token }), {
    removed: 1,
  });
  assert.deepEqual(await held(), []);
  const played = await ask("/api/progress/history");
  assert.equal(played.items?.length, 1);
  await ask("/api/saved/restore", { token });
  assert.deepEqual(await held(), [700]);
});

const video = (id: string) =>
  `https://www.youtube.com/watch?v=${id.padStart(11, "x")}`;

async function savedNames(couch: Awaited<ReturnType<typeof authorityFixture>>) {
  const ask = async (path: string) =>
    read(await couch.api(path, present(couch.devices[1]).token));
  const lists = [
    await ask("/api/for-later"),
    await ask("/api/providers/favorites"),
    await ask("/api/radio/favorites"),
    await ask("/api/playlists"),
  ];
  return lists
    .flatMap(({ places, items, favorites, playlists }) =>
      present(items ?? favorites ?? playlists).map((item) => ({
        name: item.title ?? item.name,
        place: present(places?.[item.id]),
      }))
    )
    .toSorted((a, b) => a.place - b.place)
    .map(({ name }) => name);
}

void test("lists that each had an order of their own become one, and keep it", (t) => {
  const directory = mkdtempSync(
    join(process.env.COUCH_DATA_DIR ?? tmpdir(), "older-")
  );
  const databasePath = join(directory, "couch.sqlite");
  const db = openDatabase(databasePath);
  db.exec(`
    CREATE TABLE for_later (id TEXT PRIMARY KEY, source TEXT NOT NULL UNIQUE, entry TEXT NOT NULL, savedAt INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE provider_favorites (id TEXT PRIMARY KEY, item TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE radio_favorites (id TEXT PRIMARY KEY, station TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, savedAt INTEGER);
    CREATE TABLE saved_playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, updatedAt INTEGER NOT NULL, entries TEXT NOT NULL, source TEXT);
  `);
  const film = (title: string, savedAt: number, position: number) =>
    db
      .query("INSERT INTO for_later VALUES (?, ?, ?, ?, ?)")
      .run(
        title,
        title,
        JSON.stringify({ id: title, title, source: title }),
        savedAt,
        position
      );
  film("Old film", 10, -2);
  film("New film", 50, -1);
  film("Older film", 20, 1);
  const channel = (name: string, position: number) => {
    const url = `https://www.youtube.com/@${name}`;
    const item = { provider: "youtube", kind: "channel", title: name, url };
    db.query("INSERT INTO provider_favorites VALUES (?, ?, ?)").run(
      name,
      JSON.stringify({ ...item, id: name }),
      position
    );
  };
  channel("Second", 2);
  channel("First", 1);
  const station = (
    id: string,
    name: string,
    position: number,
    savedAt: number
  ) =>
    db
      .query("INSERT INTO radio_favorites VALUES (?, ?, ?, ?)")
      .run(
        id,
        JSON.stringify({ id, name, url: `https://radio.example/${id}` }),
        position,
        savedAt
      );
  station("11111111-1111-4111-8111-111111111111", "Radio", 0, 30);
  db.query(
    "INSERT INTO saved_playlists VALUES (?, ?, ?, 1, ?, '[]', NULL)"
  ).run("list", "List", "list", 40);
  db.close();
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const order = () => {
    const database = openSaved(databasePath);
    const rows = database
      .query<{ name: string }, []>(
        `SELECT json_extract(entry, '$.title') AS name, position FROM for_later
        UNION ALL SELECT json_extract(item, '$.title'), position FROM provider_favorites
        UNION ALL SELECT json_extract(station, '$.name'), position FROM radio_favorites
        UNION ALL SELECT name, position FROM saved_playlists JOIN saved_list_places USING (id) ORDER BY position`
      )
      .all();
    database.close();
    return rows.map(({ name }) => name);
  };
  const merged = [
    "Old film",
    "New film",
    "List",
    "Radio",
    "Older film",
    "First",
    "Second",
  ];
  assert.deepEqual(order(), merged);
  assert.deepEqual(order(), merged, "It is merged once.");

  const older = openDatabase(databasePath);
  older.query("DELETE FROM saved_playlists WHERE id = 'list'").run();
  for (const [index, name] of ["Older", "Newer"].entries())
    older
      .query("INSERT INTO saved_playlists VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(name, name, name.toLowerCase(), 1, 60 + index, "[]", null);
  older.close();
  assert.deepEqual(order(), [
    "Newer",
    "Older",
    ...merged.filter((name) => name !== "List"),
  ]);
});

void test("a station nobody can read doesn't keep Core from starting", (t) => {
  const directory = mkdtempSync(
    join(process.env.COUCH_DATA_DIR ?? tmpdir(), "older-")
  );
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, "couch.sqlite");
  const db = openDatabase(databasePath);
  db.exec(`
    CREATE TABLE radio_favorites (id TEXT PRIMARY KEY, station TEXT NOT NULL);
    INSERT INTO radio_favorites VALUES ('b', '{"name":"B"}'), ('broken', '{'), ('a', '{"name":"a"}');
  `);
  db.close();
  const saved = openSaved(databasePath);
  const ids = saved
    .query<{ id: string }, []>(
      "SELECT id FROM radio_favorites ORDER BY position"
    )
    .all()
    .map(({ id }) => id);
  saved.close();
  assert.deepEqual(ids, ["broken", "a", "b"]);
});

void test("new things stand on top, moves go past every kind, and Undo brings each back to its place", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body: unknown, device = 1) => {
    const answer = await couch.api(
      path,
      present(couch.devices[device]).token,
      body
    );
    assert.ok(answer.ok || answer.status === 404, await answer.clone().text());
    return read(answer);
  };
  const db = openDatabase(couch.databasePath);
  db.query(
    "INSERT INTO saved_playlists VALUES ('list', 'List', 'list', 1, 1, '[]', NULL)"
  ).run();
  db.query("INSERT INTO saved_list_places VALUES ('list', 1)").run();
  db.close();
  const film = async (title: string) => {
    const url = `https://soundcloud.com/artist/${title.toLowerCase()}`;
    const { item } = await ask("/api/for-later", {
      reference: { kind: "web", url, title },
    });
    return { kind: "later", id: present(item).id };
  };
  const a = await film("A");
  const { item } = await ask("/api/providers/favorites", {
    item: {
      provider: "youtube",
      kind: "channel",
      title: "B",
      url: "https://www.youtube.com/@b",
    },
  });
  const b = { kind: "provider", id: present(item).id };
  const id = "11111111-1111-4111-8111-111111111111";
  const url = "https://radio.example/c";
  const station = {
    id,
    name: "C",
    url,
    countryCode: "",
    codec: "MP3",
    bitrate: 128,
    homepage: null,
  };
  await ask("/api/radio/favorites", { station });
  const c = { kind: "radio", id };
  const list = { kind: "list", id: "list" };
  assert.deepEqual(await savedNames(couch), ["C", "B", "A", "List"]);

  await Promise.all([
    ask("/api/saved/move", { item: list, past: b, by: -1 }),
    ask("/api/saved/move", { item: c, past: a, by: 1 }, 2),
  ]);
  assert.deepEqual(await savedNames(couch), ["List", "B", "A", "C"]);

  const token = crypto.randomUUID();
  await ask("/api/saved/remove", {
    items: [{ ...list, revision: 1 }, a],
    token,
  });
  await film("D");
  await ask("/api/saved/move", { item: c, past: b, by: -1 });
  assert.deepEqual(await savedNames(couch), ["D", "C", "B"]);
  await ask("/api/saved/restore", { token });
  assert.deepEqual(await savedNames(couch), ["D", "List", "C", "A", "B"]);

  await ask("/api/saved/remove", { items: [c], token: crypto.randomUUID() });
  const e = await film("E");
  const again = crypto.randomUUID();
  await ask("/api/saved/remove", { items: [e], token: again });
  await ask("/api/radio/favorites", { station });
  await ask("/api/saved/restore", { token: again });
  assert.deepEqual(await savedNames(couch), ["C", "E", "D", "List", "A", "B"]);

  const { error } = await ask("/api/saved/move", {
    item: { ...a, id: "gone" },
    past: b,
    by: 1,
  });
  assert.equal(error, "Somebody removed it meanwhile.");
});

void test("a film seen to the end after it was saved is watched; one saved once it was seen stays", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) => {
    const answer = await couch.api(path, present(couch.devices[1]).token, body);
    assert.ok(answer.ok, await answer.clone().text());
    return read(answer);
  };
  const save = (title: string, url = video(title)) =>
    ask("/api/for-later", { reference: { kind: "web", url, title } });
  const watched = async () => {
    const { items } = await ask("/api/for-later");
    return items?.filter((item) => item.watched).map(({ title }) => title);
  };
  const order = async () => {
    const { items } = await ask("/api/for-later");
    return items?.map(({ title }) => title);
  };
  const see = (
    title: string,
    page = video(title),
    duration = 600,
    by?: string
  ) => {
    const store = openStore(couch.databasePath);
    const creator = by
      ? { creator: { title: by, url: "https://www.youtube.com/@by" } }
      : {};
    const entry = { id: title, title, source: `web:${page}`, ...creator };
    const mediaId = present(playbackMediaId(entry));
    const progress = {
      position: 0,
      duration,
      watched: true,
      lastPlayedAt: Date.now(),
    };
    const isWatched = store.saveProgress(
      "household",
      { mediaId, title, ...progress },
      entry
    );
    store.close();
    return isWatched;
  };
  await save("first");
  await save("second");
  assert.equal(see("first"), true);
  assert.deepEqual(await watched(), ["first"]);
  see("liked");
  await save("liked");
  assert.equal(see("liked"), false, "Seen before it was saved, it stays.");
  assert.deepEqual(await watched(), ["first"]);

  const { items } = await ask("/api/for-later");
  const first = items?.find((item) => item.watched);
  const token = crypto.randomUUID();
  await ask("/api/saved/remove", {
    items: [{ kind: "later", id: present(first).id }],
    token,
  });
  assert.deepEqual(await watched(), []);
  await ask("/api/saved/restore", { token });
  assert.deepEqual(await watched(), ["first"]);
  assert.deepEqual(await order(), ["liked", "second", "first"]);

  const minute = 60;
  for (const [title, page, duration, by, isWatched] of [
    [
      "track",
      "https://soundcloud.com/artist/song",
      4 * minute,
      "Artist",
      false,
    ],
    ["song", video("song"), 4 * minute, "M83 - Topic", false],
    ["link", "https://example.org/episode.mp3", 40 * minute, undefined, false],
    ["concert", video("concert"), 90 * minute, "KEXP", true],
    [
      "film",
      "https://www.raiplay.it/video/2024/01/film.html",
      90 * minute,
      undefined,
      true,
    ],
  ] as const) {
    await save(title, page);
    assert.equal(see(title, page, duration, by), isWatched, title);
  }
});

void test("a film that plays as somebody saves it stays where it is; one that waited is watched at its end", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const { token } = present(couch.devices[1]);
  const phone = await couch.connect(couch.devices[1], "&audio=1&video=1");
  const film = async (id: string) => {
    const entry = { id, title: id, source: video(id) };
    resultOk(await phone.command({ type: "enqueue", entry }));
  };
  const save = async (id: string) => {
    const answer = await couch.api("/api/for-later", token, {
      reference: { kind: "queue", id },
    });
    assert.equal(answer.status, 201, await answer.text());
  };
  const watch = async (id: string, meanwhile = () => Promise.resolve()) => {
    resultOk(await phone.command({ type: "play", entryId: id }));
    await until(
      () => phone.state.currentEntryId === id && !!phone.state.player.playbackId
    );
    const { playbackId } = phone.state.player;
    phone.report({ playbackId, status: "playing", position: 30 });
    await until(() => phone.state.player.status === "playing");
    await meanwhile();
    const { "for-later": before } = phone.state.versions ?? {};
    phone.report({ playbackId, status: "ended", position: 60 });
    await until(
      () =>
        phone.state.player.playbackId !== playbackId ||
        phone.state.player.status !== "playing"
    );
    return before;
  };
  await film("waited");
  await film("playing");
  await save("waited");
  const before = await watch("waited");
  await until(() => phone.state.versions?.["for-later"] !== before);
  await watch("playing", () => save("playing"));
  const { items } = await read(await couch.api("/api/for-later", token));
  assert.deepEqual(
    items?.map(({ title, watched }) => [title, !!watched]),
    [
      ["playing", false],
      ["waited", true],
    ]
  );
});

const song = (id: string) => ({
  id,
  title: id,
  source: `web:https://soundcloud.com/a/${id}`,
  duration: 60,
});
void test("one saved thing that can't be read doesn't hide the others, and a list says what it holds now", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) =>
    read(await couch.api(path, present(couch.devices[1]).token, body));
  const db = openDatabase(couch.databasePath);
  const list = (id: string, entries: string) =>
    db
      .query(
        "INSERT INTO saved_playlists (id, name, name_key, revision, updatedAt, entries) VALUES (?, ?, ?, 1, 1, ?)"
      )
      .run(id, id, id, entries);
  list("broken", "[{");
  list("whole", JSON.stringify([song("one"), song("two")]));
  const film = (id: string, entry: string) =>
    db
      .query(
        "INSERT INTO for_later (id, source, entry, savedAt) VALUES (?, ?, ?, 1)"
      )
      .run(id, id, entry);
  film("broken", "{");
  film("film", JSON.stringify(song("film")));
  db.close();
  const lists = async () => {
    const { playlists } = await ask("/api/playlists");
    return playlists?.map(({ id, entryCount, totalDuration }) => [
      id,
      entryCount,
      totalDuration,
    ]);
  };
  assert.deepEqual(await lists(), [["whole", 2, 120]]);
  await ask("/api/playlists/whole", {
    revision: 1,
    operation: "remove",
    entryId: "one",
  });
  assert.deepEqual(await lists(), [["whole", 1, 60]]);
  const { items } = await ask("/api/for-later");
  assert.deepEqual(
    items?.map(({ id }) => id),
    ["film"]
  );
});
