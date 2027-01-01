import assert from "node:assert/strict";
import cp from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { AudioCodec, Roles, SendspinClient } from "@sonn-audio/node-sendspin";

import { helper, startHelpers } from "../src/server/helpers";
import { catalogueTransport } from "../src/server/providers/http";
import { openStore } from "../src/server/store";
import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present, closed, listening } from "./values.fixture";
import { youtubeFixture } from "./youtube.fixture";

async function webFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "couch-routing-web-"));
  const youtube = youtubeFixture(t, "Separate tracks", 60, { separate: true });
  const f = await liveFixture({ receiverQuery: "&vp9=1" });
  const decodeLog = join(directory, "decodes.jsonl");
  writeFileSync(
    f.executable,
    `#!${process.execPath}
const fs = require('node:fs');
if (process.argv.includes('-version')) { console.log('ffmpeg version 7.0'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(decodeLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');
process.stderr.write('Duration: 00:01:00.00\\n');
setInterval(() => fs.writeSync(3, Buffer.alloc(19200)), 100);
process.stdin.resume();
`,
    { mode: 0o755 }
  );
  startHelpers(join(directory, "helpers"));
  await helper("ffmpeg");
  return {
    ...f,
    youtube,
    decodes: () =>
      existsSync(decodeLog)
        ? readFileSync(decodeLog, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as string[])
        : [],
    close: async () => {
      const forcedPlayback = await f.close();
      rmSync(directory, { recursive: true, force: true });
      assert.deepEqual(
        forcedPlayback,
        { children: [], workers: [] },
        "playback children and workers must stop before forced cleanup"
      );
    },
  };
}

const upstream = (source: string) =>
  new URL(source).searchParams.get("url") ?? source;

void test("a broadcast saved while live seeks on two speakers after it becomes a recording", async (t) => {
  const f = await webFixture(t);
  try {
    const store = openStore(f.databasePath);
    store.playback("saved").saveQueue([
      {
        id: "broadcast",
        title: "Broadcast",
        source: "web:https://www.youtube.com/watch?v=abcdefghijk",
        endless: true,
      },
    ]);
    store.close();
    await f.restart();
    const receiver = await f.connect(1, "&video=1&audio=1&vp9=1");
    const other = await f.connect(2, "&audio=1");
    const play = await receiver.command({ type: "play", entryId: "broadcast" });
    assert.ok(play.ok, play.error);
    await until(() => !!receiver.load());
    receiver.report({ duration: 60, seekable: true });
    await until(() => receiver.state.player.status === "playing");
    assert.equal(receiver.state.queue[0]?.endless, false);
    await f.speaker(2);
    const joining = await receiver.command({
      type: "output",
      deviceId: other.id,
      level: 50,
    });
    assert.ok(joining.ok, joining.error);
    await until(
      () => f.heard(2) > 0 && receiver.state.player.status === "playing"
    );
    assert.equal(receiver.state.controls?.seek, true);
  } finally {
    await f.close();
  }
});

void test("a video whose phone left while Core resolved it says so, and plays once the phone is back", async (t) => {
  const f = await webFixture(t);
  try {
    const { fetch } = catalogueTransport,
      asked = Promise.withResolvers<void>(),
      answer = Promise.withResolvers<void>();
    t.mock.method(
      catalogueTransport,
      "fetch",
      async (...request: Parameters<typeof fetch>) => {
        asked.resolve();
        await answer.promise;
        return fetch(...request);
      }
    );
    const phone = await f.connect(2, "&video=1&audio=1&vp9=1");
    void phone.command({
      type: "enqueueWeb",
      entryId: "video",
      url: "https://www.youtube.com/watch?v=abcdefghijk",
      title: "Video",
      playNow: true,
    });
    await asked.promise;
    phone.socket.close();
    await until(
      () =>
        !present(f.receiver.state.devices).some(
          ({ id, online }) => id === phone.id && online
        )
    );
    answer.resolve();
    await until(() =>
      present(f.receiver.state.playbacks).some(
        ({ status }) => status === "unavailable"
      )
    );
    const back = await f.connect(2, "&video=1&audio=1&vp9=1");
    assert.equal(back.state.player.error, "Other is offline.");
    back.report({ playbackId: null, status: "idle", error: null });
    await until(() => back.state.player.error === null);
    const play = await back.command({ type: "play", entryId: "video" });
    assert.ok(play.ok, play.error);
    await until(() => !!back.load());
  } finally {
    await f.close();
  }
});

for (const [when, secondsLater, status] of [
  ["just before", 0, "paused"],
  ["long before", 60, "error"],
] as const)
  void test(`an error that a page told ${when} it went ${status === "error" ? "stays the item's" : "isn't the item's"}`, async (t) => {
    const f = await webFixture(t);
    try {
      const phone = await f.connect(2, "&video=1&audio=1&vp9=1");
      const play = await phone.command({
        type: "enqueueWeb",
        entryId: "video",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        title: "Video",
        playNow: true,
      });
      assert.ok(play.ok, play.error);
      await until(() => !!phone.load());
      phone.report({
        status: "error",
        position: 0,
        error: "This media couldn't load.",
      });
      await until(() => phone.state.player.status === "error");
      const { now } = Date;
      t.mock.method(Date, "now", () => now() + secondsLater * 1000);
      phone.socket.close();
      await until(
        () =>
          !present(f.receiver.state.devices).some(
            ({ id, online }) => id === phone.id && online
          )
      );
      const back = await f.connect(2, "&video=1&audio=1&vp9=1");
      assert.equal(back.state.player.status, status);
      if (status === "error") return;
      await until(() => !!back.load());
      assert.equal(
        present(back.load()).paused,
        true,
        "nothing plays by itself"
      );
    } finally {
      await f.close();
    }
  });

void test(
  "private HLS keeps every sample when a shared programme loses a segment connection",
  { timeout: 35_000 },
  async (t) => {
    const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
    const directory = mkdtempSync(join(tmpdir(), "couch-routing-hls-"));
    let fixture: Awaited<ReturnType<typeof liveFixture>> | undefined;
    let client: SendspinClient | undefined;
    let origin: ReturnType<typeof createServer> | undefined;
    t.after(async () => {
      try {
        await client?.disconnect();
        if (fixture)
          assert.deepEqual(await fixture.close(), {
            children: [],
            workers: [],
          });
      } finally {
        origin?.closeAllConnections();
        if (origin) await closed(present(origin));
        rmSync(directory, { recursive: true, force: true });
      }
    });
    cp.execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "10",
      "-ac",
      "2",
      "-c:a",
      "aac",
      "-f",
      "hls",
      "-hls_time",
      "1",
      "-hls_list_size",
      "0",
      "-hls_segment_filename",
      join(directory, "segment%02d.ts"),
      join(directory, "tone.m3u8"),
    ]);
    const expected = cp.execFileSync(
      ffmpeg,
      [
        "-v",
        "error",
        "-i",
        join(directory, "tone.m3u8"),
        "-f",
        "s16le",
        "pipe:1",
      ],
      { maxBuffer: 4_000_000 }
    );
    let interrupted = false;
    let resumed = false;
    let release: (() => void) | undefined;
    const server = createServer((request, response) => {
      const path = new URL(present(request.url), "http://localhost").pathname;
      const complete = readFileSync(join(directory, path));
      const range = /^bytes=(?<from>\d+)-(?<to>\d*)$/u.exec(
        request.headers.range ?? ""
      )?.groups;
      const from = range ? Number(range.from) : 0;
      const to = range?.to ? Number(range.to) : complete.length - 1;
      const bytes = complete.subarray(from, to + 1);
      if (range) {
        response.statusCode = 206;
        response.setHeader(
          "Content-Range",
          `bytes ${from}-${to}/${complete.length}`
        );
      }
      response.setHeader("ETag", JSON.stringify(path));
      response.setHeader("Accept-Ranges", "bytes");
      response.setHeader(
        "Content-Type",
        path.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t"
      );
      response.setHeader("Content-Length", bytes.length);
      if (path.endsWith("segment06.ts") && !interrupted) {
        interrupted = true;
        response.write(bytes.subarray(0, 4512));
        release = () => response.destroy();
      } else {
        if (path.endsWith("segment06.ts") && from === 4512) resumed = true;
        response.end(bytes);
      }
    });
    origin = server;
    await listening(server);
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const source = `http://127.0.0.1:${address.port}/tone.m3u8`;
    const f = await liveFixture({
      media: { ffmpeg, recording: new Uint8Array() },
    });
    fixture = f;
    const identity = present(f.identities[1]);
    const frames: Buffer[] = [];
    let received = 0;
    const speaker = new SendspinClient(
      identity.id,
      "Programme speaker",
      [Roles.PLAYER],
      {
        playerSupport: {
          supported_formats: [
            {
              codec: AudioCodec.PCM,
              channels: 2,
              sample_rate: 48_000,
              bit_depth: 16,
            },
          ],
          buffer_capacity: 2_000_000,
          supported_commands: [],
        },
      }
    );
    client = speaker;
    speaker.addAudioChunkListener((_timestamp, bytes) => {
      received += bytes.length;
      frames.push(Buffer.from(bytes));
    });
    await speaker.connect(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`,
      { timeoutMs: 3_000 }
    );
    await f.receiver.command({
      type: "enqueue",
      entry: { id: "first", title: "Private HLS", source },
      playNow: true,
      deviceId: f.receiver.id,
    });
    await until(() => !!f.receiver.load());
    f.receiver.report({ position: 0, duration: null, seekable: true });
    await until(() => f.receiver.state.player.status === "playing");
    const other = await f.connect(2, "&video=1&audio=1");
    resultOk(
      await f.receiver.command({
        type: "output",
        deviceId: other.id,
        picture: true,
      })
    );
    for (const id of ["first", "next"]) {
      if (id === "next") {
        frames.length = 0;
        received = 0;
        interrupted = false;
        resumed = false;
        release = undefined;
        resultOk(
          await f.receiver.command({
            type: "enqueue",
            entry: { id, title: "Next private HLS", source },
            playNow: true,
          })
        );
      }
      await until(() => !!release);
      await until(() => frames.length > 0);
      present(release)();
      const deadline = Date.now() + 15_000;
      while (received < expected.length) {
        assert.notEqual(
          f.receiver.state.player.status,
          "error",
          f.receiver.state.player.error ?? undefined
        );
        assert.ok(
          Date.now() < deadline,
          `the recovered programme did not finish: ${JSON.stringify({ status: f.receiver.state.player.status, bytes: received, expected: expected.length, resumed })}`
        );
        await sleep(10);
      }
      assert.equal(
        resumed,
        true,
        "the missing segment bytes must be requested"
      );
      assert.ok(
        Buffer.concat(frames).equals(expected),
        "shared HLS lost or repeated decoded samples"
      );
    }
  }
);

void test(
  "a picture-only group re-resolves omitted audio when its first speaker joins",
  { timeout: 15_000 },
  async (t) => {
    const f = await webFixture(t);
    try {
      await f.receiver.command({
        type: "enqueue",
        entry: {
          id: "seed",
          title: "Seed",
          source: `${f.hub.origin}/api/health`,
        },
        playNow: true,
        deviceId: f.receiver.id,
      });
      await until(() => !!f.receiver.load());
      f.receiver.report();
      await until(() => f.receiver.state.player.status === "playing");
      await f.receiver.command({
        type: "output",
        deviceId: f.receiver.id,
        level: 0,
      });
      await f.receiver.command({
        type: "enqueue",
        entry: {
          id: "programme",
          title: "Separate tracks",
          source: "web:https://www.youtube.com/watch?v=abcdefghijk",
        },
        playNow: true,
      });
      await until(
        () =>
          f.receiver.load()?.playbackId ===
            f.receiver.state.player.playbackId &&
          f.receiver.state.currentEntryId === "programme"
      );
      f.receiver.report({ position: 13, duration: 60, seekable: true });
      await until(() => f.receiver.state.player.position === 13);
      const playbackId = present(f.receiver.state.player.playbackId);
      const other = await f.connect(2, "&video=1&audio=1");
      await f.receiver.command({
        type: "output",
        deviceId: other.id,
        picture: true,
      });
      await until(() => f.receiver.state.player.timeline?.mapping === "media");
      assert.equal(
        f.receiver.state.outputs?.some((output) => output.sound),
        false
      );
      const resolutions = f.youtube.runs.length,
        sounds = f.youtube.sounds().length;
      await f.speaker(2);
      const joined = await f.receiver.command({
        type: "output",
        deviceId: other.id,
        level: 80,
      });
      assert.equal(joined.ok, true, joined.error ?? "");
      await until(() => f.youtube.runs.length > resolutions);
      await until(() => f.youtube.sounds().length > sounds);
      await until(() => f.heard(2) > 0);
      assert.equal(f.receiver.state.player.playbackId, playbackId);
      assert.ok(f.receiver.state.player.position >= 13);
      const paused = await f.receiver.command({
        type: "pause",
        playbackId,
        paused: true,
      });
      assert.equal(paused.ok, true, paused.error ?? "");
      await until(() => f.receiver.state.player.status === "paused");
    } finally {
      await f.close();
    }
  }
);

for (const restored of ["sound", "picture"] as const)
  void test(
    `restoring omitted ${restored} re-resolves separate tracks without losing programme state`,
    { timeout: 15_000 },
    async (t) => {
      const f = await webFixture(t);
      try {
        await f.receiver.command({
          type: "enqueue",
          entry: {
            id: "seed",
            title: "Seed",
            source: `${f.hub.origin}/api/health`,
          },
          playNow: true,
          deviceId: f.receiver.id,
        });
        await until(() => !!f.receiver.load());
        f.receiver.report();
        await until(() => f.receiver.state.player.status === "playing");
        await f.receiver.command({
          type: "output",
          deviceId: f.receiver.id,
          ...(restored === "sound" ? { level: 0 } : { picture: false }),
        });
        await f.receiver.command({
          type: "enqueue",
          entry: {
            id: "programme",
            title: "Separate tracks",
            source: "web:https://www.youtube.com/watch?v=abcdefghijk",
          },
          playNow: true,
        });
        await until(
          () =>
            f.receiver.load()?.playbackId ===
              f.receiver.state.player.playbackId &&
            f.receiver.state.currentEntryId === "programme"
        );
        const loaded = present(f.receiver.load()),
          playback = f.receiver.state.playback;
        assert.equal(
          upstream(loaded.source),
          restored === "sound"
            ? "https://cdn.googlevideo.com/video-only.mp4"
            : "https://cdn.googlevideo.com/audio.m4a"
        );
        assert.equal(loaded.audioSource, undefined);
        f.receiver.report({
          status: "paused",
          position: 13,
          duration: 60,
          seekable: true,
          speed: 1.5,
          subtitleDelay: 0.25,
          tracks: [
            {
              id: "a0",
              kind: "audio",
              index: 0,
              label: "English",
              language: "en",
              selected: false,
            },
            {
              id: "a1",
              kind: "audio",
              index: 1,
              label: "Italian",
              language: "it",
              selected: true,
            },
            {
              id: "s0",
              kind: "subtitle",
              index: 0,
              label: "English",
              language: "en",
              selected: true,
            },
          ],
        });
        await until(() => f.receiver.state.player.status === "paused");
        await f.receiver.command({
          type: "enqueue",
          entry: {
            id: "next",
            title: "Next",
            source: `${f.hub.origin}/api/health`,
          },
        });
        const queue = f.receiver.state.queue.map((entry) => entry.id),
          resolutions = f.youtube.runs.length;
        const result = await f.receiver.command({
          type: "output",
          deviceId: f.receiver.id,
          ...(restored === "sound" ? { level: 80 } : { picture: true }),
        });
        assert.equal(result.ok, true, result.error ?? "");
        const fresh = present(f.receiver.load());
        assert.equal(
          f.youtube.runs.length,
          resolutions + 1,
          "a resolver cannot restore a channel it was never asked for"
        );
        assert.equal(
          upstream(fresh.source),
          "https://cdn.googlevideo.com/video-only.mp4"
        );
        assert.equal(
          upstream(present(fresh.audioSource)),
          "https://cdn.googlevideo.com/audio.m4a"
        );
        assert.deepEqual(fresh.output, { picture: true, sound: true });
        assert.equal(fresh.playbackId, loaded.playbackId);
        assert.equal(fresh.startPosition, 13);
        assert.equal(fresh.paused, true);
        assert.equal(fresh.preferences?.speed, 1.5);
        assert.equal(fresh.audioTrack, 1);
        assert.equal(fresh.subtitleTrack, 0);
        assert.equal(fresh.subtitleDelay, 0.25);
        assert.equal(f.receiver.state.playback, playback);
        assert.deepEqual(
          f.receiver.state.queue.map((entry) => entry.id),
          queue
        );
      } finally {
        await f.close();
      }
    }
  );
