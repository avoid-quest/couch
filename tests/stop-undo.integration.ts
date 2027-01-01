import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { Identity } from "@sonn-audio/node-sendspin";
import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { textIn, present } from "./values.fixture";
import { withState } from "./whole-state.fixture";

const until = async (predicate: () => boolean, timeout = 3_000) => {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected state was not published.");
    await sleep(10);
  }
};

void test(
  "Stop keeps the last item until its Undo has had time, then the Playback ends",
  { timeout: 40_000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "couch-stop-undo-")),
      databasePath = join(directory, "couch.sqlite");
    const store = openStore(databasePath, true);
    const id = Identity.generate().peerId,
      token = store.pair(id, "Phone");
    store.close();
    const hub = await createHub({
      databasePath,
      hostToken: "h".repeat(64),
      hostname: "127.0.0.1",
      port: 0,
    });
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${id}&audio=1&video=1`,
      { headers: { Origin: hub.origin } }
    );
    let state: SessionState | undefined,
      sequence = 0;
    const pending = new Map<
      string,
      (message: Extract<ServerMessage, { type: "result" }>) => void
    >();
    socket.onmessage = (event) => {
      const message = withState(
        socket,
        JSON.parse(textIn(event.data)) as ServerMessage
      );
      if (message.type === "state") state = message.state;
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    };
    const command = (action: Action) => {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const requestId = String(++sequence);
      pending.set(requestId, (result) =>
        result.ok ? resolve() : reject(new Error(result.error))
      );
      socket.send(JSON.stringify({ type: "command", requestId, action }));
      return promise;
    };
    try {
      const ready = Promise.withResolvers();
      socket.once("open", ready.resolve);
      await ready.promise;
      await until(() => !!state);
      await assert.rejects(
        command({ type: "stop", playbackId: "stale-media-session-playback" }),
        /isn't playing anymore/u
      );
      await command({ type: "sharing", sharing: { audio: true, video: true } });
      assert.equal(
        present(state).playbacks?.length,
        0,
        "Rejected Stop must not reserve an empty Playback"
      );
      await command({
        type: "enqueue",
        entry: {
          id: "film",
          title: "Film",
          source: `${hub.origin}/api/health`,
        },
        playNow: true,
      });
      await until(() => present(state).currentEntryId === "film");
      await command({ type: "stop" });
      await assert.rejects(
        command({ type: "stop", playbackId: "stale-media-session-playback" }),
        /isn't playing anymore/u
      );
      await sleep(1_000);
      assert.equal(present(state).currentEntryId, null);
      assert.deepEqual(
        present(state).queue.map((entry) => entry.id),
        ["film"]
      );
      await command({ type: "play", entryId: "film" });
      await until(() => present(state).currentEntryId === "film");
      for (const itemId of ["next", "later"])
        await command({
          type: "enqueue",
          entry: {
            id: itemId,
            title: itemId,
            source: `${hub.origin}/api/health`,
          },
        });
      await command({ type: "clearUpNext" });
      await until(
        () => present(state).queue.length === 1 && !!present(state).queueRemoval
      );
      assert.equal(present(state).currentEntryId, "film");
      await command({
        type: "restoreRemoved",
        token: present(present(state).queueRemoval).token,
      });
      await until(() => present(state).queue.length === 3);
      assert.deepEqual(
        present(state).queue.map((entry) => entry.id),
        ["film", "next", "later"]
      );
      await command({ type: "clearUpNext" });
      await until(() => present(state).queue.length === 1);
      await command({ type: "stop" });
      await command({ type: "remove", entryId: "film" });
      await until(() => !!present(state).queueRemoval);
      await command({
        type: "restoreRemoved",
        token: present(present(state).queueRemoval).token,
      });
      await until(() =>
        present(state).queue.some((entry) => entry.id === "film")
      );
      await command({ type: "play", entryId: "film" });
      await until(() => present(state).currentEntryId === "film");
      await command({ type: "stop" });
      await until(
        () => present(state).queue.length === 0 && !present(state).playback,
        15_000
      );
      await command({
        type: "enqueue",
        entry: {
          id: "alone",
          title: "Alone",
          source: `${hub.origin}/api/health`,
        },
      });
      await command({ type: "clearUpNext" });
      await until(
        () => !!present(state).queueRemoval && !!present(state).playback
      );
      await until(() => !present(state).playback, 15_000);
    } finally {
      socket.terminate();
      await hub.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
);
