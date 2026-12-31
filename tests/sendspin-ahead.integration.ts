import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import {
  AudioCodec,
  Identity,
  Roles,
  SendspinClient,
  serverNowUs,
} from "@sonn-audio/node-sendspin";
import { createSendspin } from "../src/server/sendspin";
import { createPassThrough } from "../src/server/pass-through";
import type { PlayerState } from "../src/shared/protocol";

const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
const available = spawnSync(ffmpeg, ["-version"], { stdio: "ignore" }).status === 0;
async function until(predicate: () => boolean, message: string, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// Core and a WAV server for one test: receivers connect as Sendspin players with the codec they ask for.
// opusLate: FFmpeg's Opus reaches Core so many seconds after its PCM.
async function fixture(t: TestContext, { opusLate = 0, decoderLate = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "couch-sendspin-ahead-"));
  const late = join(directory, "ffmpeg-opus-late");
  // It becomes FFmpeg, so stopping it leaves nothing running.
  writeFileSync(
    late,
    decoderLate
      ? `#!/bin/bash\nsleep 1.2\nexec "${ffmpeg}" "$@"\n`
      : `#!/bin/bash\nexec "${ffmpeg}" "$@" > >(exec 3>&-; sleep ${opusLate}; exec cat)\n`,
    {
      mode: 0o755,
    },
  );
  const clients: SendspinClient[] = [];
  const keys = [Identity.generate(), Identity.generate()];
  const core = createSendspin({
    name: "Ahead fixture",
    admit: (id) => keys.some((key) => key.peerId === id),
    changed: () => {},
    ffmpeg: async () => (opusLate || decoderLate ? late : ffmpeg),
  });
  const states: ({ at: number } & Pick<PlayerState, "status" | "position" | "duration">)[] = [];
  const group = core.group("ahead", ({ status, position, duration }) =>
    states.push({ at: serverNowUs(), status, position, duration }),
  );
  const server = createServer(async (request, response) => {
    if (request.url?.startsWith("/late/")) {
      request.url = request.url.slice(5);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    response.setHeader("Content-Type", "audio/wav");
    if (request.url === "/slow.wav") {
      // It only comes as fast as it plays.
      const wav = readFileSync(join(directory, "tone.wav"));
      let sent = 0;
      const more = () => response.write(wav.subarray(sent, (sent += 19_200)));
      more();
      const timer = setInterval(more, 100);
      response.on("close", () => clearInterval(timer));
      return;
    }
    if (request.url === "/station") {
      // Four seconds at once, as stations send whoever connects, and then as fast as it plays.
      const wav = counting(30),
        second = 192_000;
      response.write(wav.subarray(0, 44 + 4 * second));
      let at = 44 + 4 * second;
      const timer = setInterval(() => {
        response.write(wav.subarray(at, (at += second / 10)));
      }, 100);
      response.once("close", () => clearInterval(timer));
      return;
    }
    if (request.url === "/ends") return void response.end(counting(0.5));
    if (request.url === "/breaks") {
      // Without a length, so that only its picture's can tell that more should have come.
      response.write(counting(30));
      return void response.end();
    }
    if (request.url === "/paced") {
      // Nothing at once: every page as it is played.
      const child = spawn(
        ffmpeg,
        // prettier-ignore
        ["-v", "error", "-re", "-i", join(directory, "tone.wav"), "-c:a", "libopus", "-page_duration", "60000", "-f", "ogg", "pipe:1"],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      child.stdout.pipe(response);
      response.once("close", () => child.kill());
      return;
    }
    if (request.url !== "/count.wav" && request.url !== "/barely.wav") {
      if (request.url === "/silent.mp4") response.setHeader("Content-Type", "video/mp4");
      response.end(
        readFileSync(join(directory, request.url === "/silent.mp4" ? "silent.mp4" : "tone.wav")),
      );
      return;
    }
    // FFmpeg reads ahead before it goes to its place, so it has to ask for that again.
    const wav = counting(30),
      from = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0);
    response.writeHead(206, {
      "Content-Length": wav.length - from,
      "Content-Range": `bytes ${from}-${wav.length - 1}/${wav.length}`,
    });
    if (request.url === "/barely.wav") {
      // At once up to 0.7 s past the place the group begins from (20 s), and then as fast as it plays.
      let at = 44 + 20.7 * 192_000;
      response.write(wav.subarray(from, at));
      const timer = setInterval(() => response.write(wav.subarray(at, (at += 19_200))), 100);
      response.once("close", () => clearInterval(timer));
      return;
    }
    response.end(wav.subarray(from));
  });
  const sockets = new WebSocketServer({ server, path: "/sendspin" });
  sockets.on("connection", (socket, request) => core.accept(socket, request));
  t.after(async () => {
    group.close();
    core.close();
    await Promise.all(clients.map((client) => client.disconnect()));
    await new Promise<void>((resolve) => sockets.close(() => resolve()));
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  execFileSync(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "30",
      "-ac",
      "2",
      join(directory, "tone.wav"),
    ],
    { stdio: "pipe" },
  );
  execFileSync(
    ffmpeg,
    // prettier-ignore
    ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=10", "-t", "30", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(directory, "silent.mp4")],
    { stdio: "pipe" },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  async function receiver(index: number, codec: AudioCodec, capacity: number, interval: number) {
    const key = keys[index]!,
      frames: { timestamp: number; bytes: Buffer }[] = [],
      streams: string[] = [],
      progress: { timestamp: number; place: number; speed: number }[] = [];
    // What it has to play, in order: a clear takes everything, or only what's from a time on.
    let kept: typeof frames = [];
    let most = 0;
    const roles = [Roles.PLAYER, Roles.METADATA];
    const client = new SendspinClient(key.peerId, `Receiver ${index}`, roles, {
      playerSupport: {
        supported_formats: [{ codec, channels: 2, sample_rate: 48_000, bit_depth: 16 }],
        buffer_capacity: capacity,
        supported_commands: [],
      },
    });
    clients.push(client);
    // Where the sound is for a picture that follows it (s), and when that was so.
    client.addMetadataListener(({ metadata }) => {
      const { track_progress, playback_speed } = metadata?.progress ?? {};
      if (track_progress === undefined || playback_speed === undefined) return;
      const { timestamp } = metadata!;
      progress.push({ timestamp, place: track_progress / 1000, speed: playback_speed / 1000 });
    });
    client.addStreamStartListener(() => streams.push("start"));
    client.addStreamClearListener(() => streams.push("clear"));
    // The client's own listener isn't told from when on.
    const raw = client as unknown as {
      handleStreamClear(message: { payload: { from_timestamp?: number } }): void;
    };
    const cleared = raw.handleStreamClear;
    raw.handleStreamClear = (message) => {
      const from = message.payload.from_timestamp ?? serverNowUs();
      kept = kept.filter((frame) => frame.timestamp < from);
      cleared.call(client, message);
    };
    client.addStreamEndListener((roles) => streams.push(roles ? `end ${roles.join(",")}` : "end"));
    client.addAudioChunkListener((timestamp, bytes) => {
      frames.push({ timestamp, bytes: Buffer.from(bytes) });
      kept.push(frames.at(-1)!);
      // Held: chunks not yet played, with their 13-byte headers. A PCM chunk is 100 ms; Opus here is 60 ms.
      const now = serverNowUs();
      most = Math.max(
        most,
        frames.reduce(
          (sum, frame) => (frame.timestamp + interval > now ? sum + frame.bytes.length + 13 : sum),
          0,
        ),
      );
    });
    await client.connect(`${origin.replace("http:", "ws:")}/sendspin`, { timeoutMs: 15_000 });
    return {
      id: key.peerId,
      codec,
      client,
      frames,
      streams,
      progress,
      // Every sound it heard so far: from which ms of its source to which (PCM of `counts`), and when.
      get heard() {
        const heard: { from: number; to: number; at: number; end: number }[] = [];
        for (const { timestamp, bytes } of kept)
          for (let i = 0; i < bytes.length; i += 4) {
            const at = timestamp + i / 0.192,
              ms = bytes.readInt16LE(i),
              last = heard.at(-1);
            if (at > serverNowUs()) return heard;
            // Core fades the first item in, as it starts in its middle.
            if (at < kept[0]!.timestamp + 5000) continue;
            if (last && ms - last.to <= 1 && ms >= last.to && at - last.end < 100)
              Object.assign(last, { to: ms, end: at });
            else heard.push({ from: ms, to: ms, at, end: at });
          }
        return heard;
      },
      get most() {
        return most;
      },
    };
  }
  return {
    group,
    states,
    source: `${origin}/tone.wav`,
    slow: `${origin}/slow.wav`,
    counts: `${origin}/count.wav`,
    countsLate: `${origin}/late/count.wav`,
    barely: `${origin}/barely.wav`,
    station: `${origin}/station`,
    paced: `${origin}/paced`,
    ends: `${origin}/ends`,
    breaks: `${origin}/breaks`,
    silent: `${origin}/silent.mp4`,
    receiver,
  };
}
// Every sample says which millisecond it is.
const counting = (seconds: number) => {
  const rate = 48_000,
    wav = Buffer.alloc(44 + seconds * rate * 4);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let frame = 0; frame < seconds * rate; frame++) {
    const ms = Math.floor((frame * 1000) / rate);
    wav.writeInt16LE(ms, 44 + frame * 4);
    wav.writeInt16LE(ms, 46 + frame * 4);
  }
  return wav;
};
const skip = !available && "Set COUCH_TEST_FFMPEG to run the send-ahead test.";

// A locked Android phone runs its page's timers late and its Wi-Fi dozes. Speakers are filled toward
// their buffer_capacity, up to 30 s, and a speaker that joins late gets that sound too. A speaker never
// holds more than its buffer_capacity: 512 KiB is under 3 s of PCM. The song has 30 s: at the pace speakers are filled,
// 12 s ahead is as far as both get before it ends.
const cases = [
  { codec: AudioCodec.OPUS, capacity: 2_000_000, lead: 12_000_000, interval: 60_000 },
  { codec: AudioCodec.PCM, capacity: 512 * 1024, lead: 2_000_000, interval: 100_000 },
];
for (const { codec, capacity, lead, interval } of cases)
  test(
    `synced ${codec} goes out seconds ahead, also to a late speaker`,
    { timeout: 30_000, skip },
    async (t) => {
      const { group, source, receiver } = await fixture(t);
      const first = await receiver(0, codec, capacity, interval);
      group.members([{ deviceId: first.id, level: 100 }]);
      group.send({ type: "load", playbackId: "ahead", source });
      await until(
        () => (first.frames.at(-1)?.timestamp ?? 0) - serverNowUs() > lead,
        "Speakers were not sent sound seconds ahead",
        10_000,
      );
      await until(
        () => serverNowUs() > first.frames[0]!.timestamp + 1_000_000,
        "The first speaker never started playing",
      );

      const second = await receiver(1, codec, capacity, interval);
      const joinedAt = serverNowUs();
      group.members([
        { deviceId: first.id, level: 100 },
        { deviceId: second.id, level: 100 },
      ]);
      await until(
        () => (second.frames.at(-1)?.timestamp ?? 0) - serverNowUs() > lead,
        "A late speaker was not sent the sound others hold",
        10_000,
      );
      if (codec === AudioCodec.OPUS)
        assert.ok(
          serverNowUs() - joinedAt > 3_000_000,
          "a speaker that starts must not be sent all its sound at once",
        );
      assert.ok(
        second.frames[0]!.timestamp - joinedAt < 500_000,
        "a late speaker must start with the sound that plays next",
      );
      // An existing speaker still holds its partly played chunk; the fresh one can
      // hold one more future chunk. Wait for this fixed snapshot on the first socket.
      const joined = [...second.frames];
      await until(
        () => first.frames.at(-1)!.timestamp >= joined.at(-1)!.timestamp,
        "The original speaker did not receive the joined speaker's queued sound",
      );
      const original = new Map(first.frames.map((frame) => [frame.timestamp, frame.bytes]));
      for (const frame of joined)
        assert.deepEqual(
          original.get(frame.timestamp),
          frame.bytes,
          "both speakers must receive identical samples with identical play times",
        );
      for (let index = 1; index < second.frames.length; index++)
        assert.equal(
          second.frames[index]!.timestamp - second.frames[index - 1]!.timestamp,
          interval,
          "a late speaker's sound must have no gap",
        );
      for (const speaker of [first, second])
        assert.ok(
          speaker.most <= capacity,
          `a speaker held ${speaker.most} bytes, over its ${capacity}`,
        );
      t.diagnostic(
        `lead ${((first.frames.at(-1)!.timestamp - serverNowUs()) / 1e6).toFixed(1)} s; late speaker started ${((second.frames[0]!.timestamp - joinedAt) / 1e3).toFixed(0)} ms after joining`,
      );
    },
  );

for (const source of [
  "buffered WAV",
  "mixed buffered WAV",
  "stalled HLS",
  "disconnected WAV",
  "disconnected HLS",
  "private disconnected HLS",
  "unrecoverable HLS",
  "forbidden HLS",
])
  test(
    ["unrecoverable HLS", "forbidden HLS"].includes(source)
      ? `${source} reports failure and can be retried`
      : `${source} resumes its sound and picture clock without losing media`,
    { timeout: 30_000, skip: !available && "Set COUCH_TEST_FFMPEG to run the buffering test." },
    async (t) => {
      const directory = mkdtempSync(join(tmpdir(), "couch-sendspin-buffering-"));
      const hls = source.endsWith("HLS");
      const disconnectedHls = hls && source !== "stalled HLS";
      const unrecoverable = source === "unrecoverable HLS";
      const forbidden = source === "forbidden HLS";
      const publicNetwork = disconnectedHls && source !== "private disconnected HLS";
      const filename = hls ? "tone.m3u8" : "tone.wav";
      execFileSync(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-t",
        "10",
        "-ac",
        "2",
        ...(hls
          ? [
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
            ]
          : []),
        join(directory, filename),
      ]);
      const key = Identity.generate();
      const opusKey = Identity.generate();
      let opus: SendspinClient | undefined;
      const opusFrames: number[] = [];
      const frames: { timestamp: number; bytes: Buffer }[] = [];
      const states: (PlayerState & { at: number })[] = [];
      // The clock pictures follow, with the time Core read it at: its states reach this process later.
      const clocks: { at: number; position: number; playing: boolean }[] = [];
      let release: (() => void) | undefined;
      const heldResponses: (() => void)[] = [];
      let heldAt = 0;
      let recovered = false;
      const server = createServer((request, response) => {
        const path = new URL(request.url!, "http://localhost").pathname.slice(1);
        const media = readFileSync(join(directory, path));
        if (forbidden && !recovered && path === "segment06.ts") {
          const reject = () => response.writeHead(403).end("Source expired");
          if (!heldAt) {
            heldAt = Date.now();
            release = reject;
          } else reject();
          return;
        }
        response.setHeader(
          "Content-Type",
          path.endsWith(".m3u8")
            ? "application/vnd.apple.mpegurl"
            : hls
              ? "video/mp2t"
              : "audio/wav",
        );
        response.setHeader("Accept-Ranges", "bytes");
        response.setHeader("ETag", JSON.stringify(path));
        const from = unrecoverable
          ? 0
          : Number(/^bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0);
        response.setHeader("Content-Length", media.length - from);
        if (request.headers.range && !unrecoverable) {
          response.statusCode = 206;
          response.setHeader("Content-Range", `bytes ${from}-${media.length - 1}/${media.length}`);
        }
        if (
          (hls || request.headers["user-agent"]?.startsWith("Lavf")) &&
          (!heldAt || (!hls && !recovered)) &&
          (!hls || path === "segment06.ts")
        ) {
          heldAt ||= Date.now();
          // Six seconds lets FFmpeg finish probing, then its decoded sound runs out.
          // A partial TS response must reach the decoder before its socket drops.
          const prefix = disconnectedHls ? 24 * 188 : hls ? 0 : 6 * 192_000;
          response.flushHeaders();
          response.write(media.subarray(from, prefix));
          heldResponses.push(() => {
            if (response.destroyed) return;
            if (source === "disconnected WAV" || disconnectedHls) response.destroy();
            else if (source === "mixed buffered WAV") {
              response.write(media.subarray(prefix, 6.2 * 192_000));
              setTimeout(() => response.write(media.subarray(6.2 * 192_000, 6.4 * 192_000)), 800);
              setTimeout(() => response.end(media.subarray(6.4 * 192_000)), 1_600);
            } else response.end(media.subarray(prefix));
          });
          // FFmpeg may reopen a WAV after probing its header; that range must stall too.
          release = () => {
            recovered = true;
            for (const finish of heldResponses) finish();
          };
        } else response.end(media.subarray(from));
      });
      const core = createSendspin({
        name: "Buffering fixture",
        admit: (id) => id === key.peerId || id === opusKey.peerId,
        changed: () => {},
        ffmpeg: async () => ffmpeg,
      });
      // The fixture supplies local upstream media; the real relay and FFmpeg proxy still run.
      const relay = disconnectedHls ? createPassThrough(() => true, fetch) : undefined;
      const group = core.group("buffering", (state) =>
        states.push({ ...state, at: serverNowUs() }),
      );
      const sockets = new WebSocketServer({ server, path: "/sendspin" });
      sockets.on("connection", (socket, request) => core.accept(socket, request));
      const client = new SendspinClient(key.peerId, "Receiver", [Roles.PLAYER, Roles.METADATA], {
        playerSupport: {
          supported_formats: [
            { codec: AudioCodec.PCM, channels: 2, sample_rate: 48_000, bit_depth: 16 },
          ],
          buffer_capacity: 2_000_000,
          supported_commands: [],
        },
      });
      client.addAudioChunkListener((timestamp, bytes) =>
        frames.push({ timestamp, bytes: Buffer.from(bytes) }),
      );
      client.addMetadataListener(({ metadata }) => {
        if (metadata?.progress)
          clocks.push({
            at: metadata.timestamp,
            position: metadata.progress.track_progress / 1000,
            playing: metadata.progress.playback_speed > 0,
          });
      });
      t.after(async () => {
        group.close();
        await client.disconnect();
        await opus?.disconnect();
        await core.close();
        await relay?.close();
        await new Promise<void>((resolve) => sockets.close(() => resolve()));
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        rmSync(directory, { recursive: true, force: true });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const origin = `http://127.0.0.1:${address.port}`;
      await client.connect(`${origin.replace("http:", "ws:")}/sendspin`, { timeoutMs: 15_000 });
      if (source === "mixed buffered WAV") {
        opus = new SendspinClient(opusKey.peerId, "Opus receiver", [Roles.PLAYER], {
          playerSupport: {
            supported_formats: [
              { codec: AudioCodec.OPUS, channels: 2, sample_rate: 48_000, bit_depth: 16 },
            ],
            buffer_capacity: 2_000_000,
            supported_commands: [],
          },
        });
        opus.addAudioChunkListener((timestamp) => opusFrames.push(timestamp));
        opus.addStreamStartListener((message) =>
          assert.equal(message.payload.player?.codec, AudioCodec.OPUS),
        );
        await opus.connect(`${origin.replace("http:", "ws:")}/sendspin`, { timeoutMs: 15_000 });
      }
      group.members([
        { deviceId: key.peerId, level: 100 },
        ...(opus ? [{ deviceId: opusKey.peerId, level: 100 }] : []),
      ]);
      group.screens([key.peerId]);
      const media = relay
        ? await relay.prepare(
            "buffering",
            { source: `${origin}/${filename}`, publicNetwork },
            {},
            { origin: await relay.coreOrigin(), userAgent: "Couch" },
            AbortSignal.timeout(3_000),
            true,
          )
        : { source: `${origin}/${filename}` };
      group.send({
        type: "load",
        playbackId: "buffering",
        ...media,
        publicNetwork,
      });
      await until(() => frames.length > 0, "No sound arrived before the source stalled");
      await until(
        () => states.some((state) => state.buffering && state.position > 0),
        "The stalled source never entered buffering",
        8_000,
      );
      const stalled = states.at(-1)!;
      const boundary = frames.length,
        opusBoundary = opusFrames.length;
      if (source === "stalled HLS") {
        // An eleven-second read stall must preserve the whole segment.
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, heldAt + 11_000 - Date.now())),
        );
      }
      release!();
      if (unrecoverable || forbidden) {
        await until(
          () => ["ended", "error"].includes(states.at(-1)!.status),
          "The interrupted programme neither ended nor reported an error",
          8_000,
        );
        assert.equal(states.at(-1)!.status, "error", "An unreadable segment must not be skipped");
        assert.equal(states.at(-1)!.buffering, false);
        recovered = true;
        group.send({ type: "load", playbackId: "retry", ...media, publicNetwork });
        await until(
          () => states.at(-1)?.playbackId === "retry" && states.at(-1)?.status === "playing",
          "The failed programme could not be retried",
        );
        return;
      }
      await until(() => frames.length > boundary, "The source never supplied its remaining sound");
      const resumedAt = frames[boundary]!.timestamp;
      await until(
        () => states.at(-1)?.status === "playing",
        "The buffered programme never resumed playing",
      );
      const recovery = states.filter((state) => state.at >= stalled.at);
      assert.ok(
        recovery.every(
          (state, index) => state.position >= (recovery[index - 1]?.position ?? stalled.position),
        ),
        "Buffering recovery must not rewind the shared picture clock",
      );
      const played = recovery.find((state) => state.status === "playing")!.at,
        after = (at?: number) => (at === undefined ? "never" : `${(at - stalled.at) / 1000} ms`);
      assert.ok(
        played >= resumedAt,
        `The picture clock must stay stopped until resumed sound starts playing: after the stall it played at ${after(played)}, PCM is due at ${after(resumedAt)}, Opus at ${after(opusFrames[opusBoundary])}`,
      );
      const expected = execFileSync(
        ffmpeg,
        ["-v", "error", "-i", join(directory, filename), "-f", "s16le", "pipe:1"],
        { maxBuffer: 4_000_000 },
      );
      await until(
        () => frames.reduce((bytes, frame) => bytes + frame.bytes.length, 0) >= expected.length,
        "The source lost sound while recovering",
      );
      assert.ok(
        Buffer.concat(frames.map((frame) => frame.bytes)).equals(expected),
        "All source samples must survive buffering exactly once",
      );
      if (opus) assert.ok(opusFrames.length > 0, "Both wire formats must participate in recovery");
      await until(() => states.at(-1)?.status === "ended", "The recovered programme never ended");
      const completeRecovery = states.filter((state) => state.at >= stalled.at);
      assert.ok(
        completeRecovery.every(
          (state, index) =>
            state.position >= (completeRecovery[index - 1]?.position ?? stalled.position),
        ),
        `The recovered clock must never rewind: ${completeRecovery.map((state) => state.position).join(", ")}`,
      );
      if (opus) {
        assert.ok(
          clocks.some((clock) => clock.playing && clock.at >= resumedAt),
          "The picture clock never went on with the resumed sound",
        );
        for (const clock of clocks) {
          let heard = 0;
          for (const frame of frames) {
            const duration = frame.bytes.length / 192_000;
            const elapsed = (clock.at - frame.timestamp) / 1e6;
            // Told before its sound starts, it goes on to where that does.
            if (elapsed >= 0 || clock.playing) heard += Math.min(elapsed, duration);
            if (elapsed < duration) break;
          }
          // A buffered picture corrects errors above 25 ms; codec boundaries must not trigger it.
          assert.ok(
            Math.abs(clock.position - heard) < 0.025,
            `The picture clock was ${clock.position} while its sound was ${heard}`,
          );
        }
      }
      assert.ok(
        Math.abs(states.at(-1)!.position - expected.length / 192_000) < 0.001,
        `Completion must report the final sound position: ${states.at(-1)!.position} != ${expected.length / 192_000}, duration ${states.at(-1)!.duration}`,
      );
    },
  );
// Firefox's player takes only PCM. Joining a Playback whose speakers take Opus must not restart their sound.
test(
  "a PCM speaker joins without restarting an Opus speaker",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, source, receiver } = await fixture(t);
    const opus = await receiver(0, AudioCodec.OPUS, 2_000_000, 60_000);
    group.members([{ deviceId: opus.id, level: 100 }]);
    group.send({ type: "load", playbackId: "wires", source });
    await until(
      () => !!opus.frames.length && serverNowUs() > opus.frames[0]!.timestamp + 1_000_000,
      "The Opus speaker never started playing",
    );
    const pcm = await receiver(1, AudioCodec.PCM, 512 * 1024, 100_000);
    group.members([
      { deviceId: opus.id, level: 100 },
      { deviceId: pcm.id, level: 100 },
    ]);
    await until(
      () => !!pcm.frames.length && serverNowUs() > pcm.frames[0]!.timestamp + 1_000_000,
      "The PCM speaker never started playing",
    );
    for (let index = 1; index < opus.frames.length; index++)
      assert.equal(
        opus.frames[index]!.timestamp - opus.frames[index - 1]!.timestamp,
        60_000,
        "the Opus speaker's sound must run on, never restart",
      );
  },
);

// Opus starts a few ms before PCM (its pre-skip), and either can reach Core first.
test(
  "an Opus speaker gets the first sound when PCM is ready before it",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, source, receiver } = await fixture(t, { opusLate: 0.3 });
    const opus = await receiver(0, AudioCodec.OPUS, 2_000_000, 60_000);
    const pcm = await receiver(1, AudioCodec.PCM, 512 * 1024, 100_000);
    group.members([
      { deviceId: opus.id, level: 100 },
      { deviceId: pcm.id, level: 100 },
    ]);
    group.send({ type: "load", playbackId: "first", source });
    await until(
      () => !!opus.frames.length && !!pcm.frames.length,
      "The speakers were not sent sound",
    );
    const lateBy = (opus.frames[0]!.timestamp - pcm.frames[0]!.timestamp) / 1000;
    assert.ok(lateBy <= 0, `Opus starts ${lateBy} ms into the sound`);
  },
);

// Nobody hears Opus here, so it can't move the sound that the group has.
test(
  "a group without an Opus speaker plays on when Opus begins late",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, source, receiver } = await fixture(t, { opusLate: 1.2 });
    const { id, frames } = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: id, level: 100 }]);
    group.send({ type: "load", playbackId: "late", source });
    await until(
      () => frames.length > 0 && frames.at(-1)!.timestamp > frames[0]!.timestamp + 2_500_000,
      "The speaker got no 2.5 s of sound.",
    );
    const holes = frames
      .slice(1)
      .map((frame, i) => (frame.timestamp - frames[i]!.timestamp) / 1000 - 100);
    assert.ok(Math.max(...holes) < 2, `a hole of ${Math.max(...holes)} ms`);
  },
);

// Clearing paused sound keeps the phone's audio element alive; Stop still ends the stream.
test(
  "pause ends the player stream and keeps the cover, Play starts a new one, and Stop ends every stream",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, source, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.OPUS, 2_000_000, 60_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    group.send({ type: "load", playbackId: "pause", source });
    await until(() => speaker.frames.length > 0, "The speaker never got sound");
    group.send({ type: "pause", playbackId: "pause", paused: true });
    // Sendspin: a paused group ends its player and visualizer streams, not the artwork stream.
    await until(() => speaker.streams.length > 1, "Pausing never ended the player stream");
    assert.deepEqual(speaker.streams, ["start", "end player,visualizer"]);
    const pausedFrames = speaker.frames.length;
    group.send({ type: "pause", playbackId: "pause", paused: false });
    await until(() => speaker.frames.length > pausedFrames, "Playing again never supplied sound");
    assert.deepEqual(speaker.streams, ["start", "end player,visualizer", "start"]);
    group.send({ type: "stop", playbackId: "pause" });
    await until(() => speaker.streams.includes("end"), "Stop never ended the stream");
    assert.deepEqual(speaker.streams, ["start", "end player,visualizer", "start", "end"]);
  },
);

// A picture needs a moment to start, so its page is told when the sound will, not once it did.
for (const startPosition of [0, 5])
  test(
    `a screen is told ahead when a song starts at ${startPosition} s`,
    { timeout: 20_000, skip },
    async (t) => {
      const { group, counts, receiver } = await fixture(t);
      const room = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
      group.screens([room.id]);
      group.members([{ deviceId: room.id, level: 100 }]);
      group.send({
        type: "load",
        playbackId: "ahead",
        source: counts,
        duration: 30,
        startPosition,
      });
      const told = () => room.progress.find(({ speed }) => speed === 1);
      await until(() => !!told() && room.frames.length > 0, "The song never started.");
      const { timestamp: heardAt } = room.frames[0]!,
        { timestamp, place } = told()!;
      assert.ok(
        timestamp < heardAt,
        `told ${(timestamp - heardAt) / 1000} ms after its first sound`,
      );
      const then = place + (heardAt - timestamp) / 1e6;
      assert.ok(Math.abs(then - startPosition) < 0.003, `at ${then} s with its first sound`);
    },
  );

// A relaxed start waits for each player's declared startup lead, a hint Core honours up to 5 s.
for (const { declared, expected } of [
  { declared: 3_000, expected: 3_000 },
  { declared: 60_000, expected: 5_000 },
])
  test(
    `a relaxed start gives a ${declared / 1000} s startup lead ${expected / 1000} s`,
    { timeout: 20_000, skip },
    async (t) => {
      const { group, source, receiver } = await fixture(t);
      const speaker = await receiver(0, AudioCodec.OPUS, 2_000_000, 60_000);
      let startedAt: number | undefined;
      speaker.client.addStreamStartListener(() => (startedAt ??= serverNowUs()));
      await speaker.client.sendPlayerState({ required_lead_time_ms: declared });
      await new Promise((resolve) => setTimeout(resolve, 100));
      group.members([{ deviceId: speaker.id, level: 100 }]);
      group.send({ type: "load", playbackId: "startup", source });
      await until(() => speaker.frames.length > 0, "The speaker never got sound");
      const lead = (speaker.frames[0]!.timestamp - startedAt!) / 1000;
      assert.ok(
        Math.abs(lead - expected) < 100,
        `the first sound played ${lead.toFixed(0)} ms after the start, not ${expected} ms`,
      );
    },
  );

// A second in hand gets a source that only comes as fast as it plays through a busy moment. A song that's ahead anyway
// needs no wait. Each bound holds however busy this computer is.
for (const [what, options] of [
  ["a song", {}],
  ["a file that comes no faster than it plays", {}],
  ["a station", { live: true, radio: true }],
] as const)
  test(
    `a group starts ${what} ${what === "a song" ? "at what its speaker needs" : "a second after it has the first of it"}`,
    { timeout: 20_000, skip },
    async (t) => {
      const { group, source, slow, receiver } = await fixture(t);
      const speaker = await receiver(0, AudioCodec.OPUS, 2_000_000, 60_000);
      let heardAfter: number | undefined;
      speaker.client.addAudioChunkListener(
        (timestamp) => (heardAfter ??= timestamp - serverNowUs()),
      );
      await speaker.client.sendPlayerState({ required_lead_time_ms: 300, min_buffer_ms: 300 });
      await new Promise((resolve) => setTimeout(resolve, 100));
      group.members([{ deviceId: speaker.id, level: 100 }]);
      const asked = serverNowUs();
      group.send({
        type: "load",
        playbackId: "start",
        source: what === "a file that comes no faster than it plays" ? slow : source,
        ...options,
      });
      await until(() => heardAfter !== undefined, "The speaker never got sound", 10_000);
      if (what === "a song")
        assert.ok(heardAfter! <= 300_000, `sent ${heardAfter! / 1000} ms ahead`);
      else {
        const took = (speaker.frames[0]!.timestamp - asked) / 1000;
        assert.ok(took >= 1000, `heard ${took} ms after it was asked for`);
      }
    },
  );

// Late receivers warm up on the existing programme; skipped sound never occupies their buffer.
for (const { codec, startup, buffer, delay, expected, capacity, interval } of [
  {
    codec: AudioCodec.OPUS,
    startup: 3_000,
    buffer: 250,
    delay: 0,
    expected: 3_000,
    capacity: 2_000_000,
    interval: 60_000,
  },
  {
    codec: AudioCodec.PCM,
    startup: 0,
    buffer: 3_000,
    delay: 500,
    expected: 3_500,
    capacity: 512 * 1024,
    interval: 100_000,
  },
  {
    codec: AudioCodec.OPUS,
    startup: 60_000,
    buffer: 250,
    delay: 250,
    expected: 5_250,
    capacity: 2_000_000,
    interval: 60_000,
  },
])
  test(
    `a late ${codec} speaker warms up for ${expected} ms without moving the group`,
    { timeout: 20_000, skip },
    async (t) => {
      const { group, source, receiver } = await fixture(t);
      const first = await receiver(0, codec, 2_000_000, interval);
      group.members([{ deviceId: first.id, level: 100 }]);
      group.send({ type: "load", playbackId: "late-startup", source });
      await until(
        () => first.frames.length > 0 && serverNowUs() > first.frames[0]!.timestamp + 1_000_000,
        "The first speaker never started playing",
      );
      const second = await receiver(1, codec, capacity, interval);
      let startedAt: number | undefined;
      second.client.addStreamStartListener(() => (startedAt ??= serverNowUs()));
      await second.client.sendPlayerState({
        required_lead_time_ms: startup,
        min_buffer_ms: buffer,
        static_delay_ms: delay,
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      group.members([
        { deviceId: first.id, level: 100 },
        { deviceId: second.id, level: 100 },
      ]);
      await until(
        () => second.frames.length >= 25,
        "The late speaker was not filled from already buffered sound",
      );
      assert.ok(
        serverNowUs() - startedAt! < 500_000,
        "skipped warmup must not occupy the receiver's buffer and delay its initial fill",
      );
      const lead = (second.frames[0]!.timestamp - startedAt!) / 1000;
      assert.ok(
        lead >= expected - 20 && lead <= expected + interval / 1000,
        `The late speaker got ${lead.toFixed(0)} ms instead of its ${expected} ms startup window`,
      );
      assert.deepEqual(
        first.streams,
        ["start"],
        "joining must not restart or pause existing sound",
      );
      const late = [...second.frames];
      await until(
        () => first.frames.at(-1)!.timestamp >= late.at(-1)!.timestamp,
        "The first speaker was not sent the sound the late one has",
      );
      const original = new Map(first.frames.map((frame) => [frame.timestamp, frame.bytes]));
      for (const frame of late)
        assert.deepEqual(
          original.get(frame.timestamp),
          frame.bytes,
          "the late receiver keeps the group's samples and presentation timestamps",
        );
      assert.ok(second.most <= capacity, "the startup window must still respect buffer capacity");
      t.diagnostic(
        `late ${codec}: first packet ${lead.toFixed(0)} ms after stream/start; ${second.frames.length} packets buffered`,
      );
    },
  );

// Which millisecond of the counting song a chunk begins with, read 5 ms into it: Core fades in what it cuts.
const beginsAt = ({ bytes }: { bytes: Buffer }) => bytes.readInt16LE(240 * 4) - 5;

// Somebody hears the song on one Device already. When others join, that Device plays on until the group is heard, so
// the group has to be where that Device is by then, however long FFmpeg took to begin.
for (const [startPosition, delay, description] of [
  [5, {}, ""],
  [5, { opusLate: 0.3 }, ", also when Opus begins late"],
  [5, { decoderLate: true }, ", also when decoding takes longer than the lead"],
  [0, {}, ""],
] as const)
  test(
    `a group joins a song where the Device that plays it is, from ${startPosition} s${description}`,
    { timeout: 20_000, skip },
    async (t) => {
      const { group, states, counts, receiver } = await fixture(t, delay);
      const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
      group.members([{ deviceId: speaker.id, level: 100 }]);
      const since = Date.now() - 400;
      group.send({
        type: "load",
        playbackId: "count",
        source: counts,
        duration: 30,
        startPosition,
        since,
      });
      await until(() => speaker.frames.length > 0, "The speaker got no sound.");
      const wall = Date.now() * 1000 - serverNowUs(),
        first = speaker.frames[0]!;
      const due = (first.timestamp + wall) / 1000 - since + startPosition * 1000;
      assert.ok(Math.abs(beginsAt(first) - due) <= 3, `${beginsAt(first)} at ${due}`);
      const lead = (first.timestamp - serverNowUs()) / 1000;
      assert.ok(lead > 0, `its first sound came ${-lead} ms late`);
      // It says that it plays once it is heard, not when the song would have begun.
      await until(() => states.at(-1)?.status === "playing", "The group never played.");
      const told = (states.find(({ status }) => status === "playing")!.at - first.timestamp) / 1000;
      assert.ok(told >= 0 && told < 100, `told ${told} ms after its first sound`);
    },
  );

// A group that opened with less than a second in hand would run dry at once and go silent in every room.
test(
  "a group that joins a file that comes no faster than it plays has no hole",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, barely, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    group.send({
      type: "load",
      playbackId: "barely",
      source: barely,
      duration: 30,
      startPosition: 20,
      since: Date.now(),
    });
    const { frames } = speaker;
    await until(
      () => frames.length > 0 && frames.at(-1)!.timestamp > frames[0]!.timestamp + 2_500_000,
      "The speaker got no 2.5 s of sound.",
    );
    const holes = frames
      .slice(1)
      .map((frame, i) => (frame.timestamp - frames[i]!.timestamp) / 1000 - 100);
    assert.ok(Math.max(...holes) < 2, `a hole of ${Math.max(...holes)} ms`);
  },
);

// The group is heard a second after its own first sound. The Device that plays the station didn't wait for that, so the
// group leaves the second out, less what that Device is behind: else everybody hears some of it twice, or none of it.
for (const [behind, from, to] of [
  [undefined, 0, 0],
  [0, 900, 1500],
  // A browser tells its place, and so this, with a fraction.
  [900.4, 0, 1500],
  [5000, 0, 0],
] as const)
  test(
    `a group that ${behind === undefined ? "begins a station" : `joins a station on a Device ${behind} ms behind`} leaves out ${to ? `about ${Math.round(1000 - behind!)} ms` : "nothing"}`,
    { timeout: 20_000, skip },
    async (t) => {
      const { group, station, receiver } = await fixture(t);
      const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
      group.members([{ deviceId: speaker.id, level: 100 }]);
      const sentAt = Date.now();
      group.send({
        type: "load",
        playbackId: "station",
        source: station,
        radio: true,
        live: true,
        ...(behind === undefined ? {} : { since: Date.now() + behind }),
      });
      await until(() => speaker.frames.length > 0, "The speaker got no sound.");
      const [first] = speaker.frames,
        ms = beginsAt(first!),
        lead = (first!.timestamp - serverNowUs()) / 1000;
      assert.ok(ms >= from && ms <= to, `it began at ${ms}`);
      // The station's first sound was due when that Device heard it, or later, if Core got it later.
      const due = Date.now() + lead - ms - sentAt;
      if (behind === 900.4) assert.ok(due > behind - 60, `its first sound was due after ${due} ms`);
      // Nobody waits longer for it.
      assert.ok(lead > 700 && lead < 1200, `its first sound came ${lead} ms ahead`);
    },
  );

test(
  "a group that joins a station sent as it plays says so only once it is heard",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, states, paced, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    group.send({
      type: "load",
      playbackId: "station",
      source: paced,
      radio: true,
      live: true,
      since: Date.now(),
    });
    await until(() => states.some(({ status }) => status === "playing"), "It never played.");
    // The first room stops then.
    const early =
      (speaker.frames[0]?.timestamp ?? Infinity) -
      states.find(({ status }) => status === "playing")!.at;
    assert.ok(early <= 0, `${early / 1000} ms before its first sound`);
  },
);

test(
  "a group that joins a station just before it ends fails, so that it is tried again",
  { timeout: 20_000, skip },
  async (t) => {
    const { group, states, ends, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    group.send({
      type: "load",
      playbackId: "station",
      source: ends,
      radio: true,
      live: true,
      since: Date.now(),
    });
    await until(() => states.at(-1)?.status === "error", "It loaded for ever.");
  },
);

test(
  "a group that joins just before the end plays what is left, and nothing of it twice",
  { timeout: 10_000, skip },
  async (t) => {
    const { group, states, counts, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    const since = Date.now();
    group.send({
      type: "load",
      playbackId: "count",
      source: counts,
      duration: 30,
      startPosition: 28.3,
      since,
    });
    await until(() => states.at(-1)?.status === "ended", "The group never finished.");
    const took = (Date.now() - since) / 1000;
    assert.ok(Math.abs(took - 1.7) < 0.4, `it ended after ${took} s`);
    // The speaker needs 250 ms, and the Device that plays it goes on meanwhile.
    const ms = beginsAt(speaker.frames[0]!);
    assert.ok(ms >= 28_300 + 250 - 3, `the group began at ${ms}`);
  },
);

// The last seconds of an item, with another one ready behind it.
async function lastSeconds(
  t: TestContext,
  {
    address = "counts",
    startPosition = 26,
    needMs = 250,
  }: {
    address?: "counts" | "breaks";
    startPosition?: number;
    needMs?: number;
  } = {},
) {
  const { group, states, counts, receiver, ...sources } = await fixture(t);
  const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000),
    load = { type: "load", source: counts } as const,
    // Its sound says 10,000 and more.
    wrong = { ...load, playbackId: "wrong", startPosition: 10, duration: 30 };
  await speaker.client.sendPlayerState({ required_lead_time_ms: needMs, min_buffer_ms: needMs });
  group.members([{ deviceId: speaker.id, level: 100 }]);
  const source = { counts, ...sources }[address];
  group.send({ ...load, source, playbackId: "last", duration: 30, startPosition });
  await until(() => states.at(-1)?.status === "playing", "The group never played.");
  // How long until its last sample.
  const left = () => 30 - states.at(-1)!.position - (serverNowUs() - states.at(-1)!.at) / 1e6;
  return {
    group,
    states,
    speaker,
    receiver,
    load,
    wrong,
    until: (seconds: number) => until(() => left() <= seconds, "Its end never came."),
    turn: async () => {
      await until(() => states.at(-1)?.status === "ended", "The group never finished.");
      group.send({ ...load, playbackId: "next" });
    },
    // All of the last item, then the next one from its beginning. Gives the silence between them (ms).
    silence: (heard = speaker.heard) => {
      const sounds = heard.filter(({ to }) => to > 0);
      assert.equal(sounds.length, 2, JSON.stringify(sounds));
      const [last, next] = sounds as [(typeof sounds)[0], (typeof sounds)[0]];
      assert.equal(last.to, 29_999);
      assert.ok(next.from <= 1);
      // Silence reads as its first millisecond.
      return (next.end - last.end) / 1000 - next.to;
    },
  };
}

test(
  "what comes next is heard right behind the last sample, on the same stream",
  { timeout: 15_000, skip },
  async (t) => {
    const { group, states, speaker, receiver, load, wrong, turn, silence } = await lastSeconds(t);
    const opus = await receiver(1, AudioCodec.OPUS, 2_000_000, 60_000);
    group.members([speaker, opus].map(({ id }) => ({ deviceId: id, level: 100 })));
    group.screens([speaker.id]);
    // Another order: the first one goes, and nobody hears of that either.
    group.send({ type: "next", load: wrong });
    await new Promise((resolve) => setTimeout(resolve, 500));
    group.send({ type: "next", load: { ...load, playbackId: "next" } });
    await turn();
    const ended = states.findLast(({ status }) => status === "ended")!;
    // Core hears of the end, not of the place at the turn.
    assert.ok(ended.position > 29.99);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.ok(silence() < 80);
    // A load that takes 180 ms to its page still comes 66 ms before the end.
    assert.ok(speaker.heard.at(-1)!.at - ended.at > 246_000);
    for (const { frames, streams, codec } of [speaker, opus]) {
      assert.deepEqual(streams, ["start"]);
      // A player that finds a short gap between two chunks plays on too early.
      const gaps = frames.slice(1).map(({ timestamp }, i) => {
        const { timestamp: before, bytes } = frames[i]!;
        return timestamp - before - (codec === AudioCodec.OPUS ? 60_000 : bytes.length / 0.192);
      });
      assert.ok(Math.max(...gaps.map(Math.abs)) < 100);
    }
    // The clock its picture follows never stops in between.
    const { progress } = speaker,
      plays = progress.findIndex(({ speed }) => speed > 0);
    assert.ok(plays >= 0 && progress.slice(plays).every(({ speed }) => speed > 0));
    const { at, position, status } = states.at(-1)!;
    assert.equal(status, "playing");
    assert.ok(Math.abs(position - (at - speaker.heard.at(-1)!.at) / 1e6) < 0.05);
  },
);

// As five of six songs do. An older Sendspin wire takes only whole microseconds.
test(
  "what comes next follows an item that ends between two microseconds",
  { timeout: 15_000, skip },
  async (t) => {
    const { group, load, turn, silence } = await lastSeconds(t, { startPosition: 26.01234 });
    group.send({ type: "next", load: { ...load, playbackId: "next" } });
    await turn();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.ok(silence() < 80);
  },
);

test(
  "what comes next is there in time where it's ready late and a room needs it seconds ahead",
  { timeout: 25_000, skip },
  async (t) => {
    const needMs = 3000,
      last = await lastSeconds(t, { startPosition: 21, needMs });
    await last.until(needMs / 1000 + 0.7);
    // How far ahead of its time each of its chunks comes (ms).
    const ahead: number[] = [];
    last.speaker.client.addAudioChunkListener((timestamp) =>
      ahead.push((timestamp - serverNowUs()) / 1000),
    );
    last.group.send({ type: "next", load: { ...last.load, playbackId: "next" } });
    await last.turn();
    await new Promise((resolve) => setTimeout(resolve, needMs + 4000));
    last.silence();
    assert.ok(Math.min(...ahead) > needMs - 150, `one came ${Math.min(...ahead)} ms ahead`);
  },
);

for (const seconds of [1, 0.3])
  test(
    `another next item ${seconds} s before the end: nobody hears the first one, or misses any of the last`,
    { timeout: 15_000, skip },
    async (t) => {
      const last = await lastSeconds(t),
        { group, speaker, load, wrong, turn, silence } = last;
      group.send({ type: "next", load: wrong });
      await last.until(seconds);
      assert.ok(speaker.frames.at(-1)!.timestamp > serverNowUs() + seconds * 1e6 + 100_000);
      group.send({ type: "next", load: { ...load, playbackId: "next" } });
      await turn();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      silence();
      // Its Opus decoder would play the end of what it decoded into the next packet.
      assert.deepEqual(speaker.streams, ["start", "clear", "end", "start"]);
    },
  );

test(
  "nothing comes next any more just before the end: the group falls silent there",
  { timeout: 15_000, skip },
  async (t) => {
    const last = await lastSeconds(t),
      { group, states, speaker, wrong } = last;
    group.send({ type: "next", load: wrong });
    await last.until(0.3);
    group.send({ type: "next" });
    await until(() => states.at(-1)?.status === "ended", "The group never finished.");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(speaker.heard.map(({ to }) => to).filter(Boolean), [29_999]);
    assert.equal(speaker.streams.at(-1), "end");
  },
);

test(
  "Next just before the end starts what comes next at once, from its beginning",
  { timeout: 15_000, skip },
  async (t) => {
    const last = await lastSeconds(t),
      { group, speaker, load } = last;
    group.send({ type: "next", load: { ...load, playbackId: "next" } });
    await last.until(0.5);
    group.send({ ...load, playbackId: "next" });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const heard = speaker.heard.filter(({ to }) => to > 0);
    assert.equal(heard.length, 2, JSON.stringify(heard));
    assert.ok(heard[0]!.to < 29_700 && heard[1]!.from <= 1 && heard[1]!.to > 800);
  },
);

test(
  "an item that breaks off isn't followed before Core says so",
  { timeout: 15_000, skip },
  async (t) => {
    const { group, states, speaker, wrong } = await lastSeconds(t, { address: "breaks" });
    group.duration("last", 40);
    group.send({ type: "next", load: wrong });
    await until(() => states.at(-1)?.status === "ended", "The group never finished.");
    assert.equal(states.at(-1)!.duration, 40);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(speaker.heard.map(({ to }) => to).filter(Boolean), [29_999]);
  },
);

test(
  "a speaker that comes or goes in the last second hears both items, or no more",
  { timeout: 15_000, skip },
  async (t) => {
    const last = await lastSeconds(t),
      { group, speaker, receiver, load, turn, silence } = last;
    const second = await receiver(1, AudioCodec.PCM, 2_000_000, 100_000);
    group.send({ type: "next", load: { ...load, playbackId: "next" } });
    await last.until(0.9);
    const member = (deviceId: string) => ({ deviceId, level: 100 });
    group.members([member(speaker.id), member(second.id)]);
    await turn();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.ok(silence() < 80);
    assert.ok(silence(second.heard) < 80);
    group.members([member(second.id)]);
    await until(() => speaker.streams.at(-1) === "end", "The first speaker never stopped.");
  },
);

test(
  "a group that would be heard after the end leaves it to the Device that plays it",
  { timeout: 10_000, skip },
  async (t) => {
    const { group, states, counts, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    const since = Date.now();
    group.send({
      type: "load",
      playbackId: "count",
      source: counts,
      duration: 30,
      // Its speaker needs 250 ms.
      startPosition: 29.85,
      since,
    });
    await until(() => states.at(-1)?.status === "ended", "The group never finished.");
    const took = Date.now() - since;
    assert.ok(took >= 150, `it ended after ${took} ms`);
    assert.equal(speaker.frames.length, 0);
  },
);

for (const startPosition of [29.3, 30.1])
  test(
    `a group that joins past the last audio sample still ends from ${startPosition} s`,
    { timeout: 10_000, skip },
    async (t) => {
      const { group, states, counts, receiver } = await fixture(t);
      const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
      group.members([{ deviceId: speaker.id, level: 100 }]);
      // The picture lasts 32 seconds, but the sound ends at 30, before the group can be heard.
      group.send({
        type: "load",
        playbackId: "count",
        source: counts,
        duration: 32,
        startPosition,
        since: Date.now(),
      });
      await until(() => states.at(-1)?.status === "ended", "The group never finished.");
      assert.ok(
        states.some(({ status }) => status === "playing"),
        "The last picture was skipped.",
      );
    },
  );

for (const [when, address] of [
  ["", "counts"],
  [", also while Core still waits for its source", "countsLate"],
] as const)
  test(
    `pausing during a join holds the place heard on the original device${when}`,
    { timeout: 10_000, skip },
    async (t) => {
      const { group, states, receiver, ...sources } = await fixture(t);
      const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
      group.members([{ deviceId: speaker.id, level: 100 }]);
      const since = Date.now() - 400;
      group.send({
        type: "load",
        playbackId: "count",
        source: sources[address],
        duration: 30,
        startPosition: 5,
        since,
      });
      if (when) await new Promise((resolve) => setTimeout(resolve, 700));
      else await until(() => speaker.frames.length > 0, "The speaker got no sound.");
      const at = 5 + (Date.now() - since) / 1000;
      group.send({ type: "pause", playbackId: "count", paused: true });
      await until(() => states.at(-1)?.status === "paused", "The group never paused.");
      const paused = states.at(-1)?.position;
      assert.ok(
        paused !== undefined && Math.abs(paused - at) < 0.2,
        `paused at ${paused} instead of ${at}`,
      );
    },
  );

// Core has only the address of a film, and its sound is asked for: only FFmpeg finds that there is none. The Device that
// shows it already plays on, and the group keeps its time.
test(
  "a film without a sound track plays on when a room joins",
  { timeout: 10_000, skip },
  async (t) => {
    const { group, states, silent, counts, receiver } = await fixture(t);
    const speaker = await receiver(0, AudioCodec.PCM, 2_000_000, 100_000);
    group.members([{ deviceId: speaker.id, level: 100 }]);
    const since = Date.now() - 400;
    const film = { type: "load", playbackId: "silent", source: silent, duration: 30 } as const;
    group.send({ ...film, startPosition: 5, since });
    await until(() => states.at(-1)?.status === "playing", "The film never played.");
    const { position } = states.at(-1)!,
      at = 5 + (Date.now() - since) / 1000;
    assert.ok(Math.abs(position - at) < 0.2, `at ${position} instead of ${at}`);
    // A level, or another speaker, doesn't ask for its sound again.
    group.members([{ deviceId: speaker.id, level: 50 }]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(!states.some(({ status }) => status === "error"));
    assert.equal(states.at(-1)?.status, "playing");
    // Sound that comes apart from its picture has to be there.
    group.send({ ...film, playbackId: "apart", source: counts, audioSource: silent });
    await until(() => states.at(-1)?.status === "error", "The missing sound was hidden.");
  },
);
