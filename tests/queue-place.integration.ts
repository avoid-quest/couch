import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { playbackMediaId } from "../src/server/progress";
import { createSession } from "../src/server/session";
import { openStore } from "../src/server/store";
import type { ServerMessage, SessionState } from "../src/shared/protocol";
import { present } from "./values.fixture";
import { withState } from "./whole-state.fixture";

const entry = (id: string) => ({
  id,
  title: id,
  source: `web:https://media.example/${id}.mp4`,
});

function open(databasePath: string) {
  const store = openStore(databasePath);
  const playback = store.playback("couch");
  const session = createSession(
    { ...store, ...playback },
    () => {},
    () => {},
    { resolveSource: (item) => ({ source: item.source.replace(/^web:/, "") }) }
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

void test("two removals are undone one after the other, newest first", () => {
  const { session, queue, saved, close } = open(":memory:");
  const remove = (entryId: string) => {
    void session.command({ type: "remove", entryId });
    return present(session.state.queueRemoval).token;
  };
  try {
    void session.command({
      type: "enqueue",
      entry: entry("playing"),
      playNow: true,
    });
    for (const id of ["first", "second", "third"])
      void session.command({ type: "enqueue", entry: entry(id) });
    const first = remove("first");
    const third = remove("third");
    assert.deepEqual(queue(), ["playing", "second"]);
    assert.throws(
      () => session.command({ type: "restoreRemoved", token: first }),
      /Up next changed/
    );
    void session.command({ type: "restoreRemoved", token: third });
    assert.deepEqual(queue(), ["playing", "second", "third"]);
    void session.command({ type: "restoreRemoved", token: first });
    assert.deepEqual(queue(), ["playing", "first", "second", "third"]);
    assert.deepEqual(saved(), queue());
    assert.equal(session.state.currentEntryId, "playing");
    assert.throws(
      () => session.command({ type: "restoreRemoved", token: first }),
      /too late to undo/
    );

    const playing = remove("playing");
    const second = remove("second");
    assert.equal(session.state.currentEntryId, null);
    void session.command({ type: "restoreRemoved", token: second });
    void session.command({ type: "restoreRemoved", token: playing });
    assert.deepEqual(queue(), ["playing", "first", "second", "third"]);
    assert.deepEqual(saved(), queue());
  } finally {
    close();
  }
});

void test("Up next, its place and Autoplay are where they were after a restart", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-queue-place-"));
  const databasePath = join(directory, "couch.sqlite");
  try {
    const before = open(databasePath);
    for (const id of ["one", "two", "three"])
      void before.session.command({ type: "enqueue", entry: entry(id) });
    void before.session.command({ type: "play", entryId: "one" });
    before.session.playNewEntries([entry("two-and-a-half")], {
      continuation: {
        title: "Album",
        entries: [entry("later"), entry("last")],
      },
    });
    assert.deepEqual(before.queue(), ["one", "two-and-a-half", "two", "three"]);
    before.close();

    const after = open(databasePath);
    try {
      const { state } = after.session;
      assert.deepEqual(after.queue(), [
        "one",
        "two-and-a-half",
        "two",
        "three",
      ]);
      assert.equal(state.currentEntryId, null);
      assert.equal(state.queueCursorEntryId, "two-and-a-half");
      assert.equal(state.autoplay?.contextTitle, "Album");
      assert.deepEqual(
        state.autoplay?.upcoming.map((item) => item.id),
        ["later", "last"]
      );
      void after.session.command({
        type: "enqueue",
        entry: entry("new"),
        placement: "next",
      });
      assert.deepEqual(after.queue(), [
        "one",
        "two-and-a-half",
        "new",
        "two",
        "three",
      ]);
      void after.session.command({ type: "play", entryId: "three" });
      assert.deepEqual(after.queue(), [
        "one",
        "two-and-a-half",
        "three",
        "new",
        "two",
      ]);
    } finally {
      after.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("a saved place that is gone, or an id saved twice, does not stop Couch from starting", () => {
  const store = openStore(":memory:");
  try {
    const saved = store.playback("couch");
    const start = (ids: string[], place: string) =>
      createSession(
        {
          ...store,
          ...saved,
          queue: ids.map(entry),
          queueCursorEntryId: () => place,
        },
        () => {},
        () => {}
      ).state;
    const gone = start(["one", "two"], "gone");
    assert.deepEqual(
      gone.queue.map((item) => item.id),
      ["one", "two"]
    );
    assert.equal(gone.queueCursorEntryId, null);
    const twice = start(["one", "two", "one"], "two");
    assert.deepEqual(
      twice.queue.map((item) => item.id),
      ["one", "two"]
    );
    assert.equal(twice.queueCursorEntryId, "two");
  } finally {
    store.close();
  }
});

void test(
  "after a restart, Resume goes on with the whole list, on the device that asks",
  { timeout: 15_000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "couch-queue-resume-"));
    const databasePath = join(directory, "couch.sqlite");
    const store = openStore(databasePath, true);
    const phone = "p".repeat(43),
      kitchen = "k".repeat(43);
    const token = store.pair(phone, "Phone"),
      kitchenToken = store.pair(kitchen, "Kitchen");
    const local = (id: string) => ({
      id,
      title: id,
      source: `http://127.0.0.1:9/${id}.mp4`,
    });
    const queued = store.playback("queued");
    queued.saveQueue(["one", "two", "three"].map(local), "two");
    const album = store.playback("album");
    album.saveQueue([local("track")], "track");
    album.savePlaybackContinuation({
      title: "Album",
      entries: [local("later"), local("last")],
    });
    for (const id of ["two", "track"])
      store.saveProgress(
        store.activeProfile().id,
        {
          mediaId: present(playbackMediaId(local(id))),
          title: id,
          position: 45,
          duration: 100,
          watched: false,
          lastPlayedAt: 1,
        },
        local(id)
      );
    const profileId = store.activeProfile().id;
    store.close();
    const hub = await createHub({
      databasePath,
      hostToken: "h".repeat(64),
      hostname: "127.0.0.1",
      port: 0,
    });
    const sockets: WebSocket[] = [];
    const connect = async (id: string, token: string) => {
      const socket = new WebSocket(
        `${hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${id}&audio=1&video=1`,
        { headers: { Origin: hub.origin } }
      );
      sockets.push(socket);
      const window: { state?: SessionState } = {};
      socket.onmessage = (event) => {
        const message = withState(
          socket,
          JSON.parse(String(event.data)) as ServerMessage
        );
        if (message.type === "state") window.state = message.state;
      };
      await until(() => !!window.state);
      socket.send(
        JSON.stringify({
          type: "command",
          requestId: "sharing",
          action: { type: "sharing", sharing: { audio: true, video: true } },
        })
      );
      return window;
    };
    const until = async (condition: () => boolean) => {
      const deadline = Date.now() + 3_000;
      while (!condition()) {
        assert.ok(
          Date.now() < deadline,
          "Core did not publish the expected state"
        );
        await sleep(10);
      }
    };
    const resume = async (id: string, on = "") => {
      const response = await fetch(
        `${hub.origin}/api/progress/${encodeURIComponent(present(playbackMediaId(local(id))))}/play${on}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Origin: hub.origin,
            "X-Couch-Device": phone,
          },
          body: JSON.stringify({ profileId }),
        }
      );
      assert.equal(response.status, 200, JSON.stringify(await response.json()));
    };
    try {
      const window = await connect(phone, token);
      await connect(kitchen, kitchenToken);
      assert.equal(
        present(window.state).currentEntryId,
        null,
        "nothing starts without a press"
      );
      await resume("two");
      await until(() => present(window.state).currentEntryId === "two");
      assert.deepEqual(
        present(window.state).queue.map((item) => item.id),
        ["one", "two", "three"]
      );
      assert.deepEqual(
        present(window.state).outputs?.map((output) => output.deviceId),
        [phone]
      );
      await resume("track", `?on=${kitchen}`);
      await until(() => present(window.state).currentEntryId === "track");
      assert.deepEqual(
        present(window.state).autoplay?.upcoming.map((item) => item.id),
        ["later", "last"]
      );
      assert.deepEqual(
        present(window.state).outputs?.map((output) => output.deviceId),
        [kitchen]
      );
    } finally {
      for (const socket of sockets) socket.terminate();
      await hub.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
);
