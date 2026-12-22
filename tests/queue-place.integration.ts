import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession } from "../src/server/session";
import { openStore } from "../src/server/store";

const entry = (id: string) => ({ id, title: id, source: `web:https://media.example/${id}.mp4` });

function open(databasePath: string) {
  const store = openStore(databasePath);
  const playback = store.playback("couch");
  const session = createSession(
    { ...store, ...playback },
    () => {},
    () => {},
    { resolveSource: (item) => ({ source: item.source.replace(/^web:/, "") }) },
  );
  return {
    session,
    queue: () => session.state.queue.map((item) => item.id),
    saved: () => store.playback("couch").queue.map((item) => item.id),
    close() {
      session.close();
      store.close();
    },
  };
}

test("two removals are undone one after the other, newest first", () => {
  const { session, queue, saved, close } = open(":memory:");
  const remove = (entryId: string) => {
    session.command({ type: "remove", entryId });
    return session.state.queueRemoval!.token;
  };
  try {
    session.command({ type: "enqueue", entry: entry("playing"), playNow: true });
    for (const id of ["first", "second", "third"])
      session.command({ type: "enqueue", entry: entry(id) });
    const first = remove("first");
    const third = remove("third");
    assert.deepEqual(queue(), ["playing", "second"]);
    // The older one no longer fits the queue until the newer one is back.
    assert.throws(
      () => session.command({ type: "restoreRemoved", token: first }),
      /Up next or playback changed/,
    );
    session.command({ type: "restoreRemoved", token: third });
    assert.deepEqual(queue(), ["playing", "second", "third"]);
    session.command({ type: "restoreRemoved", token: first });
    assert.deepEqual(queue(), ["playing", "first", "second", "third"]);
    assert.deepEqual(saved(), queue());
    assert.equal(session.state.currentEntryId, "playing");
    assert.throws(() => session.command({ type: "restoreRemoved", token: first }), /Undo expired/);

    // Removing what plays stops it, and its Undo still waits behind a newer one.
    const playing = remove("playing");
    const second = remove("second");
    assert.equal(session.state.currentEntryId, null);
    session.command({ type: "restoreRemoved", token: second });
    session.command({ type: "restoreRemoved", token: playing });
    assert.deepEqual(queue(), ["playing", "first", "second", "third"]);
    assert.deepEqual(saved(), queue());
  } finally {
    close();
  }
});

test("Up next, its place and Autoplay are where they were after a restart", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-queue-place-"));
  const databasePath = join(directory, "couch.sqlite");
  try {
    const before = open(databasePath);
    for (const id of ["one", "two", "three"])
      before.session.command({ type: "enqueue", entry: entry(id) });
    before.session.command({ type: "play", entryId: "one" });
    before.session.playNewEntries([entry("two-and-a-half")], {
      continuation: { title: "Album", entries: [entry("later"), entry("last")] },
    });
    assert.deepEqual(before.queue(), ["one", "two-and-a-half", "two", "three"]);
    before.close();

    const after = open(databasePath);
    try {
      const { state } = after.session;
      assert.deepEqual(after.queue(), ["one", "two-and-a-half", "two", "three"]);
      assert.equal(state.currentEntryId, null);
      assert.equal(state.queueCursorEntryId, "two-and-a-half");
      assert.equal(state.autoplay?.contextTitle, "Album");
      assert.deepEqual(
        state.autoplay?.upcoming.map((item) => item.id),
        ["later", "last"],
      );
      // Play next and Play both go by the place, not by the start of the queue.
      after.session.command({ type: "enqueue", entry: entry("new"), placement: "next" });
      assert.deepEqual(after.queue(), ["one", "two-and-a-half", "new", "two", "three"]);
      after.session.command({ type: "play", entryId: "three" });
      assert.deepEqual(after.queue(), ["one", "two-and-a-half", "three", "new", "two"]);
    } finally {
      after.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a saved place that is gone, or an id saved twice, does not stop Couch from starting", () => {
  const store = openStore(":memory:");
  try {
    const saved = store.playback("couch");
    const start = (ids: string[], place: string) =>
      createSession(
        { ...store, ...saved, queue: ids.map(entry), queueCursorEntryId: () => place },
        () => {},
        () => {},
      ).state;
    const gone = start(["one", "two"], "gone");
    assert.deepEqual(
      gone.queue.map((item) => item.id),
      ["one", "two"],
    );
    assert.equal(gone.queueCursorEntryId, null);
    const twice = start(["one", "two", "one"], "two");
    assert.deepEqual(
      twice.queue.map((item) => item.id),
      ["one", "two"],
    );
    assert.equal(twice.queueCursorEntryId, "two");
  } finally {
    store.close();
  }
});
