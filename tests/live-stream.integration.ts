import assert from "node:assert/strict";
import childProcess, { execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";

import { WebSocket, WebSocketServer } from "ws";

import { createLiveStreams } from "../src/server/live-stream";
import {
  textIn,
  present,
  closed,
  statusOf,
  firstOf,
  jsonIn,
} from "./values.fixture";

const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
const hasFfmpeg =
  spawnSync(ffmpeg, ["-version"], { stdio: "ignore" }).status === 0;
const run = async (args: string[]) => {
  const { stdout } = await promisify(execFile)(ffmpeg, args, {
    encoding: "buffer",
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout;
};
const decodedFrames = (input: Buffer) => {
  const decoded = spawnSync(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      "pipe:0",
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      "scale=2:2",
      "-pix_fmt",
      "gray",
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { input }
  );
  assert.equal(decoded.status, 0, String(decoded.stderr));
  return decoded.stdout.length / 4;
};
const videoPts = (input: Buffer) => {
  const probe = spawnSync(
    ffmpeg,
    [
      "-hide_banner",
      "-copyts",
      "-i",
      "pipe:0",
      "-map",
      "0:v:0",
      "-vf",
      "showinfo",
      "-frames:v",
      "1",
      "-f",
      "null",
      "-",
    ],
    { input }
  );
  assert.equal(probe.status, 0, String(probe.stderr));
  const match =
    /Parsed_showinfo[^\n]+n:\s*0\s+pts:\s*\d+\s+pts_time:(?<seconds>[\d.]+)/u.exec(
      String(probe.stderr)
    );
  assert.ok(match, "the picture must retain its MPEG-TS presentation clock");
  return Number(match.groups?.seconds);
};
async function until(check: () => Promise<boolean>, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline)
      throw new Error("Live input did not reach the expected state.");
    const ready = Promise.withResolvers();
    setTimeout(ready.resolve, 25);
    await ready.promise;
  }
}

type Told = { type: string; error?: string };
async function fixture(t: TestContext) {
  const spawn = childProcess.spawn,
    encoders: { pid: number | undefined; directory: string }[] = [];
  t.mock.method(childProcess, "spawn", (...args: Parameters<typeof spawn>) => {
    const child = spawn(...args);
    if (args[0] === ffmpeg)
      encoders.push({ pid: child.pid, directory: String(args[2]?.cwd) });
    return child;
  });
  syncBuiltinESMExports();
  const failures: string[] = [];
  const streams = createLiveStreams({
    ffmpeg: () => Promise.resolve(ffmpeg),
    failed: (_sourceId, error) => failures.push(error),
  });
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    maxPayload: 65_536,
  });
  await once(server, "listening");
  const clients: WebSocket[] = [];
  const upload = async (sourceId: string) => {
    const connected = once(server, "connection");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const client = new WebSocket(`ws://127.0.0.1:${address.port}`);
    clients.push(client);
    const messages: Told[] = [];
    client.on("message", (data) => messages.push(jsonIn<Told>(textIn(data))));
    await once(client, "open");
    const socket = await firstOf(connected);
    assert.ok(socket instanceof WebSocket);
    const accepted = streams.accept(sourceId, socket);
    if (!accepted) socket.close();
    return { client, socket, messages, accepted };
  };
  t.after(async () => {
    await streams.close();
    for (const client of clients) client.terminate();
    for (const socket of server.clients) socket.terminate();
    await closed(server);
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return { streams, upload, failures, encoders };
}

void test(
  "one continuous upload becomes bounded HLS with real audio and video before EOF",
  { skip: !hasFfmpeg, timeout: 25_000 },
  async (t) => {
    const f = await fixture(t);
    const recording = await run([
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=10",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:sample_rate=48000",
      "-t",
      "18",
      "-c:v",
      "libvpx",
      "-threads",
      "1",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-g",
      "10",
      "-c:a",
      "libopus",
      "-f",
      "webm",
      "pipe:1",
    ]);
    await f.streams.start("screen", { audio: true, video: true });
    const uploader = await f.upload("screen");
    assert.equal(uploader.accepted, true);
    for (let at = 0; at < recording.length; at += 16_384)
      uploader.client.send(recording.subarray(at, at + 16_384));
    await f.streams.ready("screen", AbortSignal.timeout(10_000));
    await until(() =>
      Promise.try(() =>
        uploader.messages.some((message) => message.type === "ready")
      )
    );
    assert.equal(uploader.client.readyState, WebSocket.OPEN);
    let playlist = "";
    await until(async () => {
      const answer = await f.streams.response("screen", "stream.m3u8");
      playlist = await answer.text();
      return (
        Number(
          /#EXT-X-MEDIA-SEQUENCE:(?<first>\d+)/u.exec(playlist)?.groups?.first
        ) > 5
      );
    });
    const segments = playlist
      .split("\n")
      .filter((line) => line.endsWith(".ts"));
    assert.ok(segments.length > 0 && segments.length <= 8);
    assert.equal(
      await statusOf(f.streams.response("screen", "segment-000000000.ts")),
      404
    );
    assert.equal(
      await statusOf(f.streams.response("screen", "../stream.m3u8")),
      404
    );
    assert.equal(
      await statusOf(f.streams.response("screen", "stream.m3u8.tmp")),
      404
    );
    const segment = await f.streams.response(
      "screen",
      present(segments.at(-1))
    );
    assert.equal(segment.status, 200);
    assert.equal(segment.headers.get("cache-control"), "no-store");
    const bytes = Buffer.from(await segment.arrayBuffer());
    assert.equal(
      decodedFrames(bytes),
      10,
      "Lower capture rates must not be raised"
    );
    const decoded = spawnSync(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-f",
        "null",
        "-",
      ],
      { input: bytes }
    );
    assert.equal(decoded.status, 0, String(decoded.stderr));
    for (const rendition of ["audio", "video"] as const) {
      const response = await f.streams.response(
        "screen",
        "stream.m3u8",
        rendition
      );
      const filtered = await response.text();
      const name = present(
        filtered
          .split("\n")
          .filter((line) => line.endsWith(".ts"))
          .at(-1)
      );
      const answer = await f.streams.response("screen", name, rendition);
      const input = Buffer.from(await answer.arrayBuffer());
      const included = rendition === "audio" ? "a" : "v",
        excluded = rendition === "audio" ? "v" : "a";
      assert.equal(
        spawnSync(
          ffmpeg,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-map",
            `0:${included}:0`,
            "-f",
            "null",
            "-",
          ],
          { input }
        ).status,
        0
      );
      assert.notEqual(
        spawnSync(
          ffmpeg,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-map",
            `0:${excluded}:0`,
            "-f",
            "null",
            "-",
          ],
          { input }
        ).status,
        0,
        `${rendition} output must omit the unselected captured track`
      );
      if (rendition === "video") {
        const reply = await f.streams.response("screen", name);
        const combined = Buffer.from(await reply.arrayBuffer());
        assert.equal(
          videoPts(input),
          videoPts(combined),
          "In sync picture must keep Core's exact source PTS"
        );
      }
    }
    assert.deepEqual(f.failures, []);
    assert.equal(
      f.encoders.length,
      1,
      "one real encoder serves every rendition"
    );
    const encoder = present(f.encoders[0]);
    assert.ok(encoder.pid);
    f.streams.end("screen");
    await f.streams.close();
    assert.equal(
      await statusOf(f.streams.response("screen", "stream.m3u8")),
      404
    );
    await assert.rejects(access(join(encoder.directory, "av")));
    assert.throws(() => process.kill(present(encoder.pid), 0), {
      code: "ESRCH",
    });
  }
);

for (const rate of [10, 60])
  void test(
    `misleading WebM metadata preserves ${rate} captured frames per second`,
    { skip: !hasFfmpeg, timeout: 15_000 },
    async (t) => {
      const f = await fixture(t);
      const recording = await run([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        `testsrc2=size=160x90:rate=${rate}`,
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-t",
        "4",
        "-c:v",
        "libvpx",
        "-threads",
        "1",
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-g",
        String(rate),
        "-c:a",
        "libopus",
        "-f",
        "webm",
        "pipe:1",
      ]);
      const duration = recording.indexOf(Buffer.from("23e383", "hex"));
      assert.ok(duration > 0);
      const size = present(recording[duration + 3]) & 0x7f;
      assert.ok(size === 3 || size === 4);
      assert.equal(
        recording.readUIntBE(duration + 4, size),
        Math.floor(1_000_000_000 / rate)
      );
      recording.writeUIntBE(1_000_000, duration + 4, size);
      assert.equal(decodedFrames(recording), rate * 4);
      await f.streams.start("misleading-fps", { audio: true, video: true });
      const uploader = await f.upload("misleading-fps");
      for (let at = 0; at < recording.length; at += 16_384)
        uploader.client.send(recording.subarray(at, at + 16_384));
      await f.streams.ready("misleading-fps", AbortSignal.timeout(10_000));
      const response = await f.streams.response(
        "misleading-fps",
        "stream.m3u8"
      );
      const playlist = await response.text();
      const name = present(
        playlist.split("\n").find((line) => line.endsWith(".ts"))
      );
      const seconds = Number(
        /#EXTINF:(?<seconds>[\d.]+)/u.exec(playlist)?.groups?.seconds
      );
      const answer = await f.streams.response("misleading-fps", name);
      const segment = Buffer.from(await answer.arrayBuffer());
      const frames = decodedFrames(segment);
      assert.ok(
        Math.abs(frames - seconds * rate) <= 1,
        `${frames} encoded frames in a ${seconds}s HLS segment must retain ${rate} fps without duplication`
      );
      const timestamps = (track: "a" | "v") => {
        const timing = spawnSync(
          ffmpeg,
          [
            "-hide_banner",
            "-copyts",
            "-i",
            "pipe:0",
            "-map",
            `0:${track}:0`,
            ...(track === "v"
              ? ["-vf", "showinfo", "-fps_mode", "passthrough"]
              : ["-af", "ashowinfo"]),
            "-f",
            "null",
            "-",
          ],
          { input: segment }
        );
        assert.equal(timing.status, 0, String(timing.stderr));
        return [
          ...String(timing.stderr).matchAll(
            /Parsed_a?showinfo[^\n]+n:\s*\d+\s+pts:\s*-?\d+\s+pts_time:(?<seconds>-?[\d.]+)/gu
          ),
        ].map(({ groups }) => Number(groups?.seconds));
      };
      const pts = timestamps("v"),
        audioPts = timestamps("a");
      assert.ok(
        pts.length > 1 && audioPts.length > 1,
        "Both encoded tracks must retain timestamps"
      );
      assert.ok(
        Math.abs(present(pts[0]) - present(audioPts[0])) < 0.05,
        `Picture and sound must start within 50 ms: video ${pts[0]}, audio ${audioPts[0]}`
      );
      assert.ok(
        Math.abs(present(pts.at(-1)) - present(audioPts.at(-1))) <
          1 / rate + 0.025,
        "Picture and sound must finish within a video frame plus one AAC frame"
      );
      assert.ok(
        Math.abs(present(pts.at(-1)) - present(pts[0]) - (seconds - 1 / rate)) <
          0.02,
        "The frame limit must preserve the one-second media timeline"
      );
      t.diagnostic(
        `${frames} frames/${seconds}s; video PTS ${pts[0]}–${pts.at(-1)}, audio PTS ${audioPts[0]}–${audioPts.at(-1)}`
      );
    }
  );

void test(
  "duplicate, textual and disconnected uploads cannot leave a live encoder",
  { skip: !hasFfmpeg, timeout: 10_000 },
  async (t) => {
    const f = await fixture(t);
    await f.streams.start("bad", { audio: true, video: false });
    const first = await f.upload("bad");
    const second = await f.upload("bad");
    assert.equal(second.accepted, false);
    first.client.send("not binary media");
    await until(() => Promise.resolve(f.failures.length === 1));
    await assert.rejects(f.streams.ready("bad"), /isn't shared anymore/u);
    assert.equal(await statusOf(f.streams.response("bad", "stream.m3u8")), 404);
    await f.streams.start("gone", { audio: true, video: false });
    const gone = await f.upload("gone");
    gone.client.close();
    await until(() => Promise.resolve(f.failures.length === 2));
    assert.match(present(f.failures[1]), /stopped sharing/u);
  }
);

void test(
  "picture-only input includes a silent clock track for shared playback",
  { skip: !hasFfmpeg, timeout: 15_000 },
  async (t) => {
    const f = await fixture(t);
    const recording = await run([
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=10",
      "-t",
      "4",
      "-c:v",
      "libvpx",
      "-threads",
      "1",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-g",
      "10",
      "-an",
      "-f",
      "webm",
      "pipe:1",
    ]);
    await f.streams.start("picture", { audio: false, video: true });
    const uploader = await f.upload("picture");
    for (let at = 0; at < recording.length; at += 16_384)
      uploader.client.send(recording.subarray(at, at + 16_384));
    await f.streams.ready("picture", AbortSignal.timeout(10_000));
    const response = await f.streams.response("picture", "stream.m3u8");
    const playlist = await response.text();
    const name = present(
      playlist.split("\n").find((line) => line.endsWith(".ts"))
    );
    const answer = await f.streams.response("picture", name);
    const bytes = Buffer.from(await answer.arrayBuffer());
    const audio = spawnSync(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-map",
        "0:a:0",
        "-f",
        "s16le",
        "pipe:1",
      ],
      { input: bytes }
    );
    assert.equal(audio.status, 0, String(audio.stderr));
    assert.ok(audio.stdout.length > 0);
    assert.equal(
      audio.stdout.some((value) => value !== 0),
      false
    );
    assert.equal(
      spawnSync(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          "pipe:0",
          "-map",
          "0:v:0",
          "-f",
          "null",
          "-",
        ],
        { input: bytes }
      ).status,
      0
    );
    const pictureOnly = await f.streams.response("picture", name, "video");
    const picture = Buffer.from(await pictureOnly.arrayBuffer());
    assert.equal(
      videoPts(picture),
      videoPts(bytes),
      "picture-only capture keeps Core's silent reference clock"
    );
    assert.notEqual(
      spawnSync(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          "pipe:0",
          "-map",
          "0:a:0",
          "-f",
          "null",
          "-",
        ],
        { input: picture }
      ).status,
      0
    );
    assert.deepEqual(f.failures, []);
  }
);

void test(
  "an input that sends no bytes expires and reports an upload error",
  { skip: !hasFfmpeg, timeout: 10_000 },
  async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const f = await fixture(t);
    await f.streams.start("silent", { audio: true, video: false });
    const uploader = await f.upload("silent");
    const waiting = assert.rejects(
      f.streams.ready("silent"),
      /stopped sending/u
    );
    t.mock.timers.tick(30_001);
    await waiting;
    const done = Promise.withResolvers();
    setTimeout(done.resolve, 350);
    await done.promise;
    assert.equal(f.failures.length, 1);
    assert.match(present(f.failures[0]), /stopped sending/u);
    assert.equal(
      uploader.messages.filter((message) => message.type === "error").length,
      1
    );
    await assert.rejects(f.streams.ready("silent"), /isn't shared anymore/u);
  }
);
