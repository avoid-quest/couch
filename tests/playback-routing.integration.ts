import assert from "node:assert/strict";
import { test } from "node:test";
import cp from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioCodec, Roles, SendspinClient } from "@sonn-audio/node-sendspin";
import { liveFixture, until } from "./live-input.fixture";

test(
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
        if (fixture) assert.deepEqual(await fixture.close(), { children: [], workers: [] });
      } finally {
        origin?.closeAllConnections();
        if (origin) await new Promise<void>((resolve) => origin!.close(() => resolve()));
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
      ["-v", "error", "-i", join(directory, "tone.m3u8"), "-f", "s16le", "pipe:1"],
      { maxBuffer: 4_000_000 },
    );
    let interrupted = false;
    let resumed = false;
    let release: (() => void) | undefined;
    const server = createServer((request, response) => {
      const path = new URL(request.url!, "http://localhost").pathname;
      const complete = readFileSync(join(directory, path));
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
      const from = range ? Number(range[1]) : 0;
      const to = range?.[2] ? Number(range[2]) : complete.length - 1;
      const bytes = complete.subarray(from, to + 1);
      if (range) {
        response.statusCode = 206;
        response.setHeader("Content-Range", `bytes ${from}-${to}/${complete.length}`);
      }
      response.setHeader("ETag", JSON.stringify(path));
      response.setHeader("Accept-Ranges", "bytes");
      response.setHeader(
        "Content-Type",
        path.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t",
      );
      response.setHeader("Content-Length", bytes.length);
      if (path.endsWith("segment06.ts") && !interrupted) {
        interrupted = true;
        // Twenty-four transport packets pass the relay sniff before the connection drops.
        response.write(bytes.subarray(0, 4512));
        release = () => response.destroy();
      } else {
        if (path.endsWith("segment06.ts") && from === 4512) resumed = true;
        response.end(bytes);
      }
    });
    origin = server;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const source = `http://127.0.0.1:${address.port}/tone.m3u8`;
    const f = await liveFixture({ media: { ffmpeg, recording: new Uint8Array() } });
    fixture = f;
    const identity = f.identities[1]!;
    const frames: Buffer[] = [];
    let received = 0;
    const speaker = new SendspinClient(identity.id, "Programme speaker", [Roles.PLAYER], {
      playerSupport: {
        supported_formats: [
          { codec: AudioCodec.PCM, channels: 2, sample_rate: 48_000, bit_depth: 16 },
        ],
        buffer_capacity: 2_000_000,
        supported_commands: [],
      },
    });
    client = speaker;
    speaker.addAudioChunkListener((_timestamp, bytes) => {
      received += bytes.length;
      frames.push(Buffer.from(bytes));
    });
    await speaker.connect(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`,
      { timeoutMs: 3_000 },
    );
    await f.receiver.command({
      type: "enqueue",
      entry: { id: "first", title: "Private HLS", source },
      playNow: true,
      deviceId: f.receiver.id,
    });
    await until(() => !!f.receiver.load());
    f.receiver.report({ position: 0, duration: 10, seekable: true });
    await until(() => f.receiver.state.player.status === "playing");
    const other = await f.connect(2, "&video=1&audio=1");
    assert.equal(
      (await f.receiver.command({ type: "output", deviceId: other.id, picture: true })).ok,
      true,
    );
    // Exercise both a direct programme becoming shared and a new programme on that shared route.
    for (const id of ["first", "next"]) {
      if (id === "next") {
        frames.length = 0;
        received = 0;
        interrupted = false;
        resumed = false;
        release = undefined;
        assert.equal(
          (
            await f.receiver.command({
              type: "enqueue",
              entry: { id, title: "Next private HLS", source },
              playNow: true,
            })
          ).ok,
          true,
        );
      }
      await until(() => !!release);
      await until(() => frames.length > 0);
      release!();
      const deadline = Date.now() + 15_000;
      while (received < expected.length) {
        assert.notEqual(f.receiver.state.player.status, "error", f.receiver.state.player.error);
        assert.ok(
          Date.now() < deadline,
          `the recovered programme did not finish: ${JSON.stringify({ status: f.receiver.state.player.status, bytes: received, expected: expected.length, resumed })}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(resumed, true, "the missing segment bytes must be requested");
      assert.ok(
        Buffer.concat(frames).equals(expected),
        "shared HLS lost or repeated decoded samples",
      );
    }
  },
);
