import assert from "node:assert/strict";
import { test } from "node:test";
import { playbackMediaId } from "../src/server/progress";
import { openDatabase } from "../src/server/sqlite";
import { openStore } from "../src/server/store";
import { authorityFixture } from "./hub-authority.fixture";

const count = 60;
const numbers = Array.from({ length: count }, (_, index) => index);

test("everything Select can hold goes with one request and comes back with one Undo, each at its place", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) => {
    const answer = await couch.api(path, couch.devices[1]!.token, body);
    return { status: answer.status, body: await answer.json() };
  };
  const store = openStore(couch.databasePath);
  for (const number of numbers) {
    const entry = {
      id: `entry-${number}`,
      title: `Played ${number}`,
      source: `web:https://soundcloud.com/artist/played-${number}`,
    };
    const mediaId = playbackMediaId(entry)!;
    const progress = { position: 70, duration: 900, watched: false, lastPlayedAt: number + 1 };
    store.saveProgress("household", { mediaId, title: entry.title, ...progress }, entry);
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
      ["/api/for-later", "/api/providers/favorites", "/api/progress/history?limit=100"].map(
        async (path) => (await ask(path)).body,
      ),
    );
    return { later: lists[0], favorites: lists[1], played: lists[2] };
  };
  const before = await all();
  assert.equal(before.played.items.length, count);
  const items = [
    ...before.later.items.map(({ id }: { id: string }) => ({ kind: "later", id })),
    ...before.favorites.favorites.map(({ id }: { id: string }) => ({ kind: "provider", id })),
    ...before.played.items.map(({ mediaId }: { mediaId: string }) => ({
      kind: "played",
      id: mediaId,
    })),
  ];
  // Every other one of each, so that their places matter.
  const half = items.filter((_, index) => index % 2);
  const token = crypto.randomUUID();
  const removal = await ask("/api/saved/remove", { items: half, token });
  assert.equal(removal.body.removed, half.length);
  const left = await all();
  assert.equal(
    left.later.items.length + left.favorites.favorites.length + left.played.items.length,
    items.length - half.length,
  );
  // Asked again, as a page does that heard no answer, Core says what it did and does nothing more; so for Undo.
  assert.deepEqual(await ask("/api/saved/remove", { items: half, token }), removal);
  for (const _ of [1, 2]) {
    assert.equal((await ask("/api/saved/restore", { token })).status, 200);
    assert.deepEqual(await all(), before);
  }
  assert.deepEqual(await ask("/api/saved/remove", { items: half, token }), removal);
  assert.deepEqual(await all(), before);
  const unknown = await ask("/api/saved/restore", { token: crypto.randomUUID() });
  assert.equal(unknown.status, 410);

  // Somebody saved one of them again, and put the rest in another order: Undo changes neither.
  const [first, second, third] = before.later.items;
  const again = crypto.randomUUID();
  await ask("/api/saved/remove", { items: [{ kind: "later", id: second.id }], token: again });
  await ask("/api/for-later", {
    reference: { kind: "web", url: second.url, title: "Saved again" },
  });
  await ask("/api/for-later/reorder", { order: [third.id, first.id] });
  await ask("/api/saved/restore", { token: again });
  const titles = (await all()).later.items.map(({ title }: { title: string }) => title);
  assert.equal(titles.filter((title: string) => title === "Saved again").length, 1);
  assert.ok(!titles.includes(second.title));
  assert.ok(titles.indexOf(third.title) < titles.indexOf(first.title));

  for (const wrong of [[], [{ kind: "nothing", id: "x" }], [{ kind: "list", id: "x" }], "all"])
    assert.equal(
      (await ask("/api/saved/remove", { items: wrong, token: crypto.randomUUID() })).status,
      400,
    );
});

test("a list whose name was taken since comes back beside it, with everything removed with it", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) =>
    (await couch.api(path, couch.devices[1]!.token, body)).json();
  const db = openDatabase(couch.databasePath);
  const save = (id: string, name: string) =>
    db
      .query(
        "INSERT INTO saved_playlists (id, name, name_key, revision, updatedAt, entries) VALUES (?, ?, ?, 1, 1, '[]')",
      )
      .run(id, name, name.toLowerCase());
  save("mine", "Party");
  save("other", "Quiet");
  const token = crypto.randomUUID();
  const items = ["mine", "other"].map((id) => ({ kind: "list", id, revision: 1 }));
  assert.equal((await ask("/api/saved/remove", { items, token })).removed, 2);
  save("theirs", "PARTY");
  save("third", "Party 2");
  db.close();
  await ask("/api/saved/restore", { token });
  const { playlists } = await ask("/api/playlists");
  assert.deepEqual(
    playlists.map(({ id, name }: { id: string; name: string }) => [id, name]),
    [
      ["theirs", "PARTY"],
      ["third", "Party 2"],
      ["mine", "Party 3"],
      ["other", "Quiet"],
    ],
  );
});

test("what leaves Continue stays in Played, and Undo brings back where it was left", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const ask = async (path: string, body?: unknown) =>
    (await couch.api(path, couch.devices[1]!.token, body)).json();
  const store = openStore(couch.databasePath);
  const entry = { id: "film", title: "Film", source: "web:https://soundcloud.com/artist/film" };
  const mediaId = playbackMediaId(entry)!;
  const progress = { position: 700, duration: 900, watched: false, lastPlayedAt: 5 };
  store.saveProgress("household", { mediaId, title: "Film", ...progress }, entry);
  store.close();
  const held = async () =>
    (await ask("/api/progress/history?unfinished")).items.map(
      ({ position }: { position: number }) => position,
    );
  const token = crypto.randomUUID();
  const items = [{ kind: "continue", id: mediaId }];
  assert.deepEqual(await ask("/api/saved/remove", { items, token }), { removed: 1 });
  assert.deepEqual(await held(), []);
  assert.equal((await ask("/api/progress/history")).items.length, 1);
  await ask("/api/saved/restore", { token });
  assert.deepEqual(await held(), [700]);
});

test("an own order holds as many as Saved does", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const { token } = couch.devices[1]!;
  const ids = Array.from({ length: 500 }, () => crypto.randomUUID());
  const db = openDatabase(couch.databasePath);
  for (const [index, id] of ids.entries())
    db.query(
      "INSERT INTO for_later (id, source, entry, savedAt, position) VALUES (?, ?, ?, 1, ?)",
    ).run(id, id, JSON.stringify({ id, title: id, source: `web:https://e.x/${id}` }), index);
  db.close();
  const order = ids.toReversed();
  const answer = await couch.api("/api/for-later/reorder", token, { order });
  assert.equal(answer.status, 200, await answer.text());
  const { items } = await (await couch.api("/api/for-later", token)).json();
  assert.deepEqual(
    items.map(({ id }: { id: string }) => id),
    order,
  );
});
