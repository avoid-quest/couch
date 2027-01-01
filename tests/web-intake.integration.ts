import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { updateStatus } from "../src/server/helper-status";
import { helper, startHelpers } from "../src/server/helpers";
import { createHub } from "../src/server/hub";
import type {
  Action,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { executableName, nodeExecutables } from "./executable.fixture";
import { publicSite } from "./public-site.fixture";
import { textIn, present } from "./values.fixture";
import { withState } from "./whole-state.fixture";
import { youtubeFixture } from "./youtube.fixture";

const hostId = "h".repeat(43),
  hostToken = "h".repeat(64);
const video = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const options = { timeout: 15_000 };
async function until(predicate: () => boolean, message: string) {
  const deadline = Date.now() + 5_000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, message);
    await sleep(10);
  }
}
async function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "couch-web-intake-")),
    bin = join(directory, "bin"),
    helpers = join(directory, "helpers");
  const before = {
    PATH: process.env.PATH,
    COUCH_DATA_DIR: process.env.COUCH_DATA_DIR,
    SSL_CERT_FILE: process.env.SSL_CERT_FILE,
  };
  const fixtures = nodeExecutables(directory);
  mkdirSync(bin);
  process.env.PATH = bin;
  process.env.COUCH_DATA_DIR = directory;
  const timers: ReturnType<typeof setInterval>[] = [],
    interval = globalThis.setInterval;
  t.mock.method(
    globalThis,
    "setInterval",
    (...args: Parameters<typeof setInterval>) => {
      const timer = interval(...args);
      timers.push(timer);
      return timer;
    }
  );
  t.mock.method(globalThis, "fetch", () =>
    Promise.reject(new Error("Offline fixture"))
  );
  let upstreamRequests = 0;
  publicSite(t, "cdn.googlevideo.com", (request) => {
    upstreamRequests++;
    request.socket.destroy();
  });
  for (const [name, version] of [["ffmpeg", "ffmpeg version 9.0.2"]]) {
    writeFileSync(
      join(bin, executableName(present(name))),
      `#!${process.execPath}\nconsole.log(${JSON.stringify(version)});\n`,
      { mode: 0o755 }
    );
  }
  const youtube = youtubeFixture(t);
  startHelpers(helpers);
  await helper("ffmpeg");
  const hub = await createHub({
    databasePath: join(directory, "couch.sqlite"),
    hostToken,
    hostname: "127.0.0.1",
    port: 0,
    streamingCommunityFetch: () =>
      Promise.resolve(new Response("", { status: 503 })),
  });
  const socket = new WebSocket(
    `${hub.origin.replace("http:", "ws:")}/api/ws?token=${hostToken}&device=${hostId}&tv=1`,
    { headers: { Origin: hub.origin } }
  );
  let state: SessionState | undefined,
    sequence = 0;
  const pending = new Map<
    string,
    (result: Extract<ServerMessage, { type: "result" }>) => void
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
    if (message.type === "text")
      socket.send(
        JSON.stringify({
          type: "textResult",
          requestId: message.requestId,
          ok: true,
        })
      );
    if (message.type === "player" && message.command.type === "load")
      socket.send(
        JSON.stringify({
          type: "player",
          state: {
            playbackId: message.command.playbackId,
            status: "playing",
            position: 0,
            duration: 60,
            volume: 80,
            seekable: true,
            buffering: false,
            error: null,
            speed: 1,
            tracks: [],
            audioDelay: 0,
            subtitleDelay: 0,
          },
        })
      );
  };
  t.after(async () => {
    socket.terminate();
    await hub.close();
    for (const timer of timers) clearInterval(timer);
    await updateStatus(helpers, () => {});
    t.mock.restoreAll();
    syncBuiltinESMExports();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fixtures.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await until(() => !!state, "Core published its state");
  return {
    get state() {
      return present(state);
    },
    get upstreamRequests() {
      return upstreamRequests;
    },
    youtube,
    command: async (action: Action) => {
      const requestId = String(++sequence);
      const answer =
        Promise.withResolvers<Extract<ServerMessage, { type: "result" }>>();
      const timer = setTimeout(
        () => answer.reject(new Error("Core did not answer")),
        3_000
      );
      pending.set(requestId, (result) => {
        clearTimeout(timer);
        answer.resolve(result);
      });
      socket.send(JSON.stringify({ type: "command", requestId, action }));
      const result = await answer.promise;
      assert.equal(result.ok, true, result.ok ? undefined : result.error);
    },
  };
}

for (const intake of ["enqueueWeb", "enqueueProvider"] as const)
  void test(
    `${intake} Play extracts once and retains title, artwork and creator`,
    options,
    async (t) => {
      const f = await fixture(t),
        url = video("abcdefghijk");
      await f.command(
        intake === "enqueueWeb"
          ? { type: intake, entryId: "playing", url, playNow: true }
          : {
              type: intake,
              provider: "youtube",
              shape: "atom",
              url,
              playNow: true,
            }
      );
      await until(
        () => f.state.player.status === "playing",
        "pasted video played"
      );
      const entry = present(f.state.queue[0]);
      assert.equal(entry.title, "Title abcdefghijk");
      assert.equal(entry.duration, 60);
      assert.equal(
        entry.thumbnail,
        "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
      );
      assert.deepEqual(entry.creator, {
        title: "Channel",
        url: "https://www.youtube.com/channel/UC4eYXhJI4-7wSWc8UNRwD4A",
      });
      assert.deepEqual(f.youtube.runs, [url]);
      assert.equal(f.youtube.probes, 1);
      assert.equal(
        f.upstreamRequests,
        1,
        "Core probes the resolved media once to decide whether the device fetches it directly"
      );
    }
  );

void test(
  "a queued link is inspected immediately without starting playback",
  options,
  async (t) => {
    const f = await fixture(t),
      url = video("abcdefghijk");
    await f.command({ type: "enqueueWeb", entryId: "queued", url });
    await until(
      () => f.state.queue[0]?.title === "Title abcdefghijk",
      "queue title resolved"
    );
    assert.equal(f.state.player.status, "idle");
    assert.deepEqual(f.youtube.runs, [url]);
    assert.equal(f.youtube.probes, 0);
  }
);

void test(
  "playback metadata does not replace a supplied title",
  options,
  async (t) => {
    const f = await fixture(t),
      url = video("abcdefghijk");
    await f.command({
      type: "enqueueWeb",
      entryId: "named",
      url,
      title: "My title",
      playNow: true,
    });
    await until(() => f.state.player.status === "playing", "named item played");
    assert.equal(f.state.queue[0]?.title, "My title");
    assert.deepEqual(f.youtube.runs, [url]);
    assert.equal(f.youtube.probes, 1);
  }
);
