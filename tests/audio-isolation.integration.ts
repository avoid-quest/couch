import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import {
  AudioCodec,
  Identity,
  Roles,
  SendspinClient,
  SendspinSession,
  serverNowUs,
} from "@sonn-audio/node-sendspin";
import { createScheduledAudio, type Member } from "../src/server/scheduled-audio";
import { createSendspin } from "../src/server/sendspin";
import { connect, type Socket } from "node:net";
import { syncBuiltinESMExports } from "node:module";
import type { LiveSource } from "../src/shared/live-input";
import { AudioScheduler } from "@sendspin/sendspin-js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const liveCapture: LiveSource = {
  id: "capture",
  deviceId: "host",
  name: "Capture",
  kind: "microphone",
  audio: true,
  video: false,
  intent: "live",
};
const until = async (check: () => boolean, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Expected audio state did not arrive");
    await sleep(10);
  }
};

test(
  "a non-finite player timing declaration cannot crash the shared audio worker",
  { timeout: 10_000 },
  async (t) => {
    const errors: string[] = [],
      frames: number[] = [];
    const audio = createSendspin({
      name: "Timing isolation",
      admit: () => true,
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
    });
    const server = createServer();
    server.on("upgrade", (request, socket, head) => audio.upgrade(request, socket as Socket, head));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    const healthy = new SendspinClient("healthy", "Healthy", [Roles.PLAYER], {
      playerSupport: {
        supported_formats: [
          { codec: AudioCodec.PCM, sample_rate: 48000, channels: 2, bit_depth: 16 },
        ],
        buffer_capacity: 1 << 20,
        supported_commands: [],
      },
    });
    healthy.addAudioChunkListener((timestamp) => frames.push(timestamp));
    const group = audio.group("programme", (state) => {
      if (state.error) errors.push(state.error);
    });
    let bad: WebSocket | undefined, timer: ReturnType<typeof setInterval> | undefined;
    t.after(async () => {
      clearInterval(timer);
      bad?.terminate();
      group.close();
      audio.close();
      await healthy.disconnect();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await healthy.connect(url);
    await healthy.sendPlayerState({ min_buffer_ms: 150 });
    audio.registerSource("capture", liveCapture);
    group.members([
      { deviceId: "healthy", level: 100 },
      { deviceId: "bad", level: 100 },
    ]);
    group.send({
      type: "load",
      playbackId: "programme",
      source: "",
      liveSourceId: "capture",
      captureIntent: "live",
    });
    let sequence = 0;
    const origin = serverNowUs();
    timer = setInterval(() => {
      while (sequence < Math.floor((serverNowUs() - origin) / 10000)) {
        audio.writeSource("capture", {
          generation: "capture",
          sequence,
          samplePosition: sequence * 480,
          capturedAtUs: origin + sequence * 10000,
          sampleRate: 48000,
          channels: 2,
          pcm: new Float32Array(960),
        });
        sequence++;
      }
    }, 5);
    await until(() => frames.length > 10);
    bad = new WebSocket(url);
    await once(bad, "open");
    const greeting = once(bad, "message");
    bad.send(
      JSON.stringify({
        type: "client/hello",
        payload: {
          client_id: "bad",
          version: 1,
          name: "Bad",
          supported_roles: ["player@v1"],
          "player@v1_support": {
            supported_formats: [{ codec: "pcm", sample_rate: 48000, channels: 2, bit_depth: 16 }],
            buffer_capacity: 1 << 20,
            supported_commands: [],
          },
        },
      }),
    );
    await greeting;
    // Valid JSON numbers can overflow JavaScript's finite range.
    bad.send(
      '{"type":"client/state","payload":{"player":{"min_buffer_ms":1e309,"static_delay_ms":0}}}',
    );
    assert.deepEqual(errors, [], "a player's invalid timing must not fail other playbacks");
    const before = frames.length;
    await until(() => frames.length > before + 10);
    assert.equal(audio.connected("healthy"), true);
  },
);

test(
  "public SDK session dispatch isolates a malformed plaintext peer without patches or changing healthy playback",
  { timeout: 15_000 },
  async (t) => {
    const errors: string[] = [],
      frames: number[] = [];
    const audio = createScheduledAudio({
      name: "Isolation",
      admit: (id) => ["healthy", "bad"].includes(id),
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
      sourceFailed: (_id, error) => errors.push(error),
    });
    const server = createServer(),
      sockets = new WebSocketServer({ server, maxPayload: 65536 });
    sockets.on("connection", (socket, request) => audio.accept(socket, request));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    const healthy = new SendspinClient("healthy", "Receiver", [Roles.PLAYER], {
      playerSupport: {
        supported_formats: [
          { codec: AudioCodec.OPUS, sample_rate: 48000, channels: 2, bit_depth: 16 },
        ],
        buffer_capacity: 131072,
        supported_commands: [],
      },
    });
    healthy.addAudioChunkListener((timestamp) => frames.push(timestamp));
    await healthy.connect(url);
    await healthy.sendPlayerState({ min_buffer_ms: 250 });
    audio.registerSource("capture");
    const group = audio.group("programme", () => {});
    group.members([{ deviceId: "healthy", level: 100 }]);
    group.send({
      type: "load",
      playbackId: "programme",
      source: "",
      liveSourceId: "capture",
      live: true,
    });
    let sequence = 0;
    const origin = serverNowUs(),
      timer = setInterval(() => {
        while (sequence < Math.floor((serverNowUs() - origin) / 10000)) {
          audio.writeSource("capture", {
            generation: "capture",
            sequence,
            samplePosition: sequence * 480,
            capturedAtUs: origin + sequence * 10000,
            sampleRate: 48000,
            channels: 2,
            pcm: new Float32Array(960),
          });
          sequence++;
        }
      }, 5);
    t.after(async () => {
      clearInterval(timer);
      group.close();
      audio.close();
      await healthy.disconnect();
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await until(() => frames.length > 5);
    const bad = new WebSocket(url);
    await once(bad, "open");
    const hello = {
      type: "client/hello",
      payload: {
        client_id: "bad",
        version: 1,
        name: "Bad peer",
        supported_roles: ["player@v1"],
        "player@v1_support": {
          supported_formats: [{ codec: "pcm", sample_rate: 48000, channels: 2, bit_depth: 16 }],
          buffer_capacity: 65536,
          supported_commands: [],
        },
      },
    };
    bad.send(JSON.stringify(hello));
    const before = frames.length;
    bad.send("null"); // Not a Sendspin message: neither the SDK nor our dispatch boundary may let it through.
    await until(() => frames.length > before + 5);
    assert.deepEqual(errors, []);
    assert.equal(healthy.isConnected, true);
  },
);

// The stamps of these chunks in the order the SDK's own player, a phone's, plays them.
function playedBySdk(chunks: { at: number; frames: number }[]) {
  const scheduler = new AudioScheduler({
    stateManager: { isPlaying: true, isChunkLive: () => true, resetStreamAnchors() {} },
    timeFilter: {
      is_synchronized: true,
      error: 0,
      drift: 0,
      computeClientTime: (us: number) => us - chunks[0]!.at + (performance.now() + 100) * 1000,
    },
  } as never);
  const createBuffer = (channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (channel: number) => data[channel],
    };
  };
  const createBufferSource = () => ({ playbackRate: {}, connect() {}, start() {}, stop() {} });
  Object.assign(scheduler, {
    audioContext: { state: "running", currentTime: 0, createBuffer, createBufferSource },
    gainNode: {},
  });
  for (const { at, frames } of chunks)
    scheduler.handleDecodedChunk({
      generation: 1,
      serverTimeUs: at,
      sampleRate: 48000,
      samples: [new Float32Array(frames), new Float32Array(frames)],
    });
  scheduler["processAudioQueue"]();
  const played: number[] = scheduler["scheduledSources"].map(
    ({ serverTime }: { serverTime: number }) => serverTime,
  );
  scheduler.clearBuffers();
  return played;
}

test(
  "a PCM listener gets every sample at every input buffer size though capture times jitter",
  { timeout: 40_000 },
  async (t) => {
    const audio = createScheduledAudio({
      name: "Buffers",
      admit: () => true,
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
    });
    const server = createServer(),
      sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => audio.accept(socket, request));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    const clients: SendspinClient[] = [],
      timers: ReturnType<typeof setInterval>[] = [];
    t.after(async () => {
      timers.forEach(clearInterval);
      await audio.close();
      await Promise.all(clients.map((client) => client.disconnect()));
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    // The samples count themselves: the left channel their low 15 bits, the right the rest.
    // timed: AirPlay's kind, whose sender stamps the sound a second before it's due. own: a listener that declares a
    // buffer of 0, as Couch's own does, and finds its place itself. inputMs: how long a block takes to reach Core.
    const listen = async (block: number, kind?: "timed" | "own", inputMs = 0) => {
      const senderTimed = kind === "timed",
        id = `buffer-${block}-${kind}-${inputMs}`,
        samples: number[] = [],
        chunks: { at: number; frames: number }[] = [],
        late = new Set<number>();
      let writtenAt: number | undefined, firstAt: number | undefined;
      const client = new SendspinClient(id, id, [Roles.PLAYER], {
        playerSupport: {
          supported_formats: [{ codec: "pcm", sample_rate: 48000, channels: 2, bit_depth: 16 }],
          buffer_capacity: 1 << 20,
          supported_commands: [],
        },
      });
      clients.push(client);
      client.addAudioChunkListener((at, data) => {
        firstAt ??= serverNowUs();
        // Core leaves out sound whose time has passed: none, unless this computer stood still for two seconds.
        const last = chunks.at(-1);
        if (last && last.at + (last.frames * 1e6) / 48000 + inputMs * 1000 <= serverNowUs())
          late.add(samples.length);
        chunks.push({ at, frames: data.length / 4 });
        for (let i = 0; i < data.length; i += 4)
          samples.push(data.readInt16LE(i) + data.readInt16LE(i + 2) * 32768);
      });
      await client.connect(url);
      await client.sendPlayerState({ min_buffer_ms: kind === "own" ? 0 : 2000 });
      audio.registerSource(id, { ...liveCapture, id, senderTimed });
      const group = audio.group(id, () => {});
      group.members([{ deviceId: id, level: 100 }]);
      group.send({
        type: "load",
        playbackId: id,
        source: "",
        liveSourceId: id,
        live: true,
        captureIntent: "live",
      });
      // The input's clock is measured a little ahead of Core's, so a block can seem to arrive before its time.
      const origin = serverNowUs(),
        aheadUs = senderTimed ? 1_000_000 : 5_000 - inputMs * 1000;
      let sequence = 0;
      const timer = setInterval(() => {
        while (origin + ((sequence + 1) * block * 1e6) / 48000 <= serverNowUs()) {
          const position = sequence * block;
          // Every other block's time is measured 0.4 ms early, the rest as much late.
          const jitter = sequence % 2 ? -400 : 400;
          writtenAt ??= serverNowUs();
          audio.writeSource(id, {
            generation: id,
            sequence: sequence++,
            samplePosition: position,
            capturedAtUs: Math.round(origin + (position * 1e6) / 48000) + aheadUs + jitter,
            sampleRate: 48000,
            channels: 2,
            pcm: Float32Array.from({ length: block * 2 }, (_, i) => {
              const sample = position + (i >> 1);
              return (i % 2 ? sample >> 15 : sample & 0x7fff) / 32768;
            }),
          });
        }
      }, 1);
      timers.push(timer);
      await until(() => samples.length > 48_000, 15_000);
      clearInterval(timer);
      const wrong = samples.findIndex((sample, i) => {
        const next = i ? samples[i - 1]! + 1 : sample;
        return late.has(i) ? sample < next : sample !== next;
      });
      assert.equal(
        wrong,
        -1,
        `${block} frames: ${samples[wrong]} came after ${samples[wrong - 1]}, not the next sample`,
      );
      assert.deepEqual(
        playedBySdk(chunks),
        chunks.map(({ at }) => at),
        `${block} frames: the SDK's player plays the chunks in the order Core sent them`,
      );
      // The first second measures the input side (live-lead.ts). Only sender-timed sound has its place before, and one
      // that finds its place itself needs none, but for an input side as long as its stamps.
      const firstMs = (firstAt! - writtenAt!) / 1000;
      if (inputMs > 200)
        assert.ok(firstMs < 2500, `${id}: the first sound came after ${firstMs} ms`);
      else if (kind) assert.ok(firstMs < 900, `${kind}: the first sound came after ${firstMs} ms`);
      else assert.ok(firstMs > 900, `${block} frames: a chunk came after ${firstMs} ms, unplaced`);
    };
    await Promise.all([120, 256, 512, 1024].map((block) => listen(block)));
    await Promise.all([
      listen(256, "timed"),
      ...[20, 250, 600].map((inputMs) => listen(256, "own", inputMs)),
    ]);
  },
);

test(
  "a Live is told as playing once, though nobody listens and as somebody comes and goes",
  { timeout: 15_000 },
  async (t) => {
    const audio = createScheduledAudio({
      name: "Nobody there",
      admit: () => true,
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
    });
    const server = createServer(),
      sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => audio.accept(socket, request));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const client = new SendspinClient("guest", "Guest", [Roles.PLAYER], {
      minBufferMs: 0,
      playerSupport: {
        supported_formats: [
          { codec: AudioCodec.PCM, sample_rate: 48000, channels: 2, bit_depth: 16 },
        ],
        buffer_capacity: 1 << 20,
        supported_commands: [],
      },
    });
    let chunks = 0;
    client.addAudioChunkListener(() => chunks++);
    const told: string[] = [];
    audio.registerSource("capture", liveCapture);
    const group = audio.group("programme", ({ status }) => {
      if (status !== told.at(-1)) told.push(status);
    });
    group.send({
      type: "load",
      playbackId: "programme",
      source: "",
      liveSourceId: "capture",
      live: true,
      captureIntent: "live",
    });
    const origin = serverNowUs();
    let sequence = 0;
    const timer = setInterval(() => {
      while (origin + (sequence + 1) * 5000 <= serverNowUs()) {
        audio.writeSource("capture", {
          generation: "capture",
          sequence,
          samplePosition: sequence * 240,
          // Some blocks' times are measured a little ahead of Core's clock.
          capturedAtUs: origin + sequence * 5000 + (sequence % 40 < 20 ? 10_000 : 0),
          sampleRate: 48000,
          channels: 2,
          pcm: new Float32Array(480),
        });
        sequence++;
      }
    }, 1);
    t.after(async () => {
      clearInterval(timer);
      await audio.close();
      await client.disconnect();
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await until(() => told.includes("playing"));
    await sleep(1000);
    group.members([{ deviceId: "guest", level: 100 }]);
    // Its page is there before its player is.
    await sleep(500);
    await client.connect(`ws://127.0.0.1:${(server.address() as { port: number }).port}`);
    await until(() => chunks > 20);
    group.members([]);
    await sleep(500);
    assert.deepEqual(told, ["loading", "playing"]);
    // It's still told once the input sends nothing.
    clearInterval(timer);
    await until(() => told.at(-1) === "loading");
  },
);

test(
  "a Live listener with little to spare hears an input that starts again with longer blocks",
  { timeout: 20_000 },
  async (t) => {
    const audio = createScheduledAudio({
      name: "Longer blocks",
      admit: () => true,
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
    });
    const server = createServer(),
      sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => audio.accept(socket, request));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    // How many chunks came of the sound captured in this time.
    const heard = { pcm: 0, opus: 0 };
    let from = 0,
      to = Infinity;
    const clients = (["pcm", "opus"] as const).map((codec) => {
      const client = new SendspinClient(codec, codec, [Roles.PLAYER], {
        playerSupport: {
          supported_formats: [
            { codec: codec as AudioCodec, sample_rate: 48000, channels: 2, bit_depth: 16 },
          ],
          buffer_capacity: 1 << 20,
          supported_commands: [],
        },
      });
      client.addAudioChunkListener((at) => {
        if (at >= from && at < to) heard[codec]++;
      });
      return client;
    });
    for (const client of clients) {
      await client.connect(url);
      await client.sendPlayerState({ min_buffer_ms: 5 });
    }
    audio.registerSource("capture", liveCapture);
    const group = audio.group("programme", () => {});
    group.members(["pcm", "opus"].map((deviceId) => ({ deviceId, level: 100 })));
    group.send({
      type: "load",
      playbackId: "programme",
      source: "",
      liveSourceId: "capture",
      live: true,
      captureIntent: "live",
    });
    let block = 128,
      sequence = 0,
      origin = serverNowUs();
    const timer = setInterval(() => {
      while (origin + ((sequence + 1) * block * 1e6) / 48000 <= serverNowUs()) {
        audio.writeSource("capture", {
          generation: `blocks-${block}`,
          sequence,
          samplePosition: sequence * block,
          capturedAtUs: Math.round(origin + (sequence * block * 1e6) / 48000),
          sampleRate: 48000,
          channels: 2,
          pcm: new Float32Array(block * 2),
        });
        sequence++;
      }
    }, 1);
    t.after(async () => {
      clearInterval(timer);
      await audio.close();
      await Promise.all(clients.map((client) => client.disconnect()));
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await until(() => heard.pcm > 100 && heard.opus > 100, 10_000);
    // The longest a page sends: it arrives 83 ms later, which no delay measured on a busy computer hides.
    block = 4096;
    sequence = 0;
    from = origin = serverNowUs();
    // Core takes a second to measure the input again. This is sound from before that.
    to = from + 900_000;
    heard.pcm = heard.opus = 0;
    await until(() => heard.pcm > 0 && heard.opus > 0, 10_000);
  },
);

test(
  "an encoder that falls behind costs only sound that no listener has time for",
  { skip: process.platform === "win32", timeout: 30_000 },
  async (t) => {
    const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
      folder = await mkdtemp(join(tmpdir(), "couch-slow-encoder-"));
    // After its first three seconds this one encodes half a second of sound a second.
    await writeFile(
      join(folder, "slow"),
      `#!/bin/sh\nexec "${ffmpeg}" -readrate 0.5 -readrate_initial_burst 1.5 "$@"\n`,
      { mode: 0o755 },
    );
    let path = ffmpeg;
    // How far each one's listeners were moved later as its sound came later, by Core's log (ms).
    const moved: Record<string, number> = {},
      last: Record<string, number> = {},
      print = console.log;
    t.mock.method(console, "log", (line: string) => {
      const [, id, ms] = / (\S+) live input side opus: (-?\d+) ms/.exec(line) ?? [];
      if (id) {
        moved[id] = (moved[id] ?? 0) + Math.max(0, Number(ms) - (last[id] ?? Number(ms)));
        last[id] = Number(ms);
      }
      print(line);
    });
    const encoders: ChildProcess[] = [];
    const audio = createScheduledAudio({
      name: "Behind",
      admit: () => true,
      changed() {},
      ffmpeg: async () => path,
      childStarted: (child) => encoders.push(child),
    });
    const server = createServer(),
      sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => audio.accept(socket, request));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    const clients: SendspinClient[] = [],
      timers: ReturnType<typeof setInterval>[] = [];
    t.after(async () => {
      timers.forEach(clearInterval);
      for (const encoder of encoders) encoder.kill("SIGKILL");
      await audio.close();
      await Promise.all(clients.map((client) => client.disconnect()));
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(folder, { recursive: true });
    });
    const listen = async (
      id: string,
      min_buffer_ms: number,
      { aheadUs = 0, static_delay_ms = 0, relaxed = false, heard = true } = {},
    ) => {
      const packets: { at: number; came: number }[] = [],
        senderTimed = aheadUs > 0,
        intent = senderTimed ? undefined : relaxed ? "relaxed" : "live";
      const client = new SendspinClient(id, id, [Roles.PLAYER], {
        playerSupport: {
          supported_formats: [
            { codec: AudioCodec.OPUS, sample_rate: 48000, channels: 2, bit_depth: 16 },
          ],
          buffer_capacity: 1 << 20,
          supported_commands: [],
        },
      });
      clients.push(client);
      client.addAudioChunkListener((at) => packets.push({ at, came: serverNowUs() }));
      await client.connect(url);
      await client.sendPlayerState({ min_buffer_ms, static_delay_ms });
      audio.registerSource(id, { ...liveCapture, id, senderTimed, intent });
      const group = audio.group(id, () => {});
      group.members([{ deviceId: id, level: 100 }]);
      group.send({
        type: "load",
        playbackId: id,
        source: "",
        liveSourceId: id,
        live: true,
        captureIntent: intent,
      });
      const origin = serverNowUs(),
        block = 441;
      let sequence = 0;
      timers.push(
        setInterval(() => {
          for (; origin + (sequence + 1) * 10_000 <= serverNowUs(); sequence++)
            audio.writeSource(id, {
              generation: id,
              sequence,
              samplePosition: sequence * block,
              capturedAtUs: origin + sequence * 10_000 + aheadUs,
              sampleRate: 44_100,
              channels: 2,
              pcm: new Float32Array(block * 2),
            });
        }, 1),
      );
      if (heard) await until(() => packets.length > 20, 10_000);
      return packets;
    };
    // Five seconds is the longest a listener can need. Without its rule each of these loses what is over one.
    const late = await listen("late", 5000),
      // AirPlay's sender stamps its sound before it's due.
      timed = await listen("timed", 100, { aheadUs: 5_000_000 }),
      relaxed = await listen("relaxed", 100, { relaxed: true });
    path = join(folder, "slow");
    const slow = await listen("slow", 200, { static_delay_ms: 700 });
    path = ffmpeg;
    // Held up before Core has measured where this one plays.
    const early = await listen("early", 5000, { heard: false });
    await sleep(1400);
    const held = encoders.filter((_, i) => i !== 3);
    for (const encoder of held) encoder.kill("SIGSTOP");
    // What the relaxed group needs now, its sound gets once the encoder is back: four seconds later than before.
    await clients[2]!.sendPlayerState({ min_buffer_ms: 5000, static_delay_ms: 0 });
    await sleep(1500);
    for (const encoder of held) encoder.kill("SIGCONT");
    const back = [late, timed, relaxed, early].map((packets) => ({
      packets,
      before: packets.length,
    }));
    await until(() => back.every(({ packets, before }) => packets.length > before + 20), 10_000);
    // Stamps say when sound is due. It may only be missing if what follows it came later than that, as on a very busy
    // computer. The relaxed group's is due four seconds later since the hold, and Live's as much later as Core moved it.
    for (const [name, packets, us, laterUs, id] of [
      ["Live", late, 5000, 0, "late"],
      ["Live without a place yet", early, 5000, 0, "early"],
      ["sender-timed", timed, 60_000, 0, "timed"],
      ["relaxed", relaxed, 60_000, 4e6, "relaxed"],
    ] as const)
      assert.deepEqual(
        packets.slice(1).flatMap(({ at, came }, i) => {
          const due = packets[i]!.at + us,
            waitedUs = at - due < laterUs ? 0 : laterUs,
            missing = at - due - waitedUs;
          return missing > 2000 + (moved[id] ?? 0) * 1000 && came < due + waitedUs
            ? [Math.round(missing / 1000)]
            : [];
        }),
        [],
        `${name}: ms missing that could still be heard`,
      );
    // Whoever listens to the slow one, on one of its two formats and with an output that needs its sound earlier, goes on
    // hearing some of it. What always comes just too late is never sent.
    const before = slow.length;
    await until(() => slow.length > before + 200, 10_000);
  },
);

test("a stalled Live listener resumes at playable audio", { timeout: 20_000 }, async (t) => {
  const delay = 0;
  const frames: number[] = [],
    stalledFrames: number[] = [];
  const audio = createScheduledAudio({
    name: "Stall",
    admit: (id) => ["healthy", "stalled"].includes(id),
    changed() {},
    ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
    sourceFailed() {},
  });
  const server = createServer(),
    sockets = new WebSocketServer({ server });
  const served: WebSocket[] = [];
  sockets.on("connection", (socket, request) => {
    served.push(socket);
    audio.accept(socket, request);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
  const player = (id: string, heard: number[]) => {
    const client = new SendspinClient(id, id, [Roles.PLAYER], {
      playerSupport: {
        supported_formats: [
          { codec: AudioCodec.PCM, sample_rate: 48000, channels: 2, bit_depth: 16 },
        ],
        buffer_capacity: 1 << 20,
        supported_commands: [],
      },
    });
    client.addAudioChunkListener((timestamp) => heard.push(timestamp));
    return client;
  };
  const healthy = player("healthy", frames),
    stalled = player("stalled", stalledFrames);
  await healthy.connect(url);
  await stalled.connect(url);
  await healthy.sendPlayerState({ min_buffer_ms: 150, static_delay_ms: delay });
  await stalled.sendPlayerState({ min_buffer_ms: 150, static_delay_ms: delay });
  await until(() => audio.delay("stalled") === delay);
  const stalledSocket = served.at(-1)!;
  audio.registerSource("capture", liveCapture);
  const group = audio.group("programme", () => {});
  group.members([
    { deviceId: "healthy", level: 100 },
    { deviceId: "stalled", level: 100 },
  ]);
  group.send({
    type: "load",
    playbackId: "programme",
    source: "",
    liveSourceId: "capture",
    live: true,
    captureIntent: "live",
  });
  let sequence = 0;
  const origin = serverNowUs(),
    timer = setInterval(() => {
      while (sequence < Math.floor((serverNowUs() - origin) / 10000)) {
        audio.writeSource("capture", {
          generation: "capture",
          sequence,
          samplePosition: sequence * 480,
          capturedAtUs: origin + sequence * 10000,
          sampleRate: 48000,
          channels: 2,
          pcm: new Float32Array(960),
        });
        sequence++;
      }
    }, 5);
  t.after(async () => {
    clearInterval(timer);
    group.close();
    audio.close();
    await healthy.disconnect();
    await stalled.disconnect();
    sockets.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await until(() => stalledFrames.length > 20 && frames.length > 20);
  // A frozen tab or process: its socket stops reading while the connection stays open. Once the
  // kernel's buffers fill (seconds on Wi-Fi, ~1 MB on loopback), Core's socket reports a backlog.
  const socket = (stalled as unknown as { ws: { _socket: { pause(): void; resume(): void } } }).ws
    ._socket;
  let backlog = true,
    writes = 0;
  Object.defineProperty(stalledSocket, "bufferedAmount", {
    configurable: true,
    get: () => (backlog ? 1 << 20 : 0),
  });
  const send = stalledSocket.send.bind(stalledSocket);
  stalledSocket.send = ((...args: Parameters<typeof send>) => {
    writes++;
    return send(...args);
  }) as typeof send;
  socket.pause();
  const before = frames.length;
  await sleep(4000);
  // Live PCM chunks are the capture's 10 ms blocks: two and a half of the four seconds.
  assert.ok(
    frames.length > before + 250,
    "the healthy listener keeps receiving while another stalls",
  );
  assert.ok(writes < 10, `Core stops queueing audio for the stalled listener (${writes} writes)`);
  // Backed up for most of the last few seconds, it reports stalled; the healthy one doesn't.
  assert.deepEqual(audio.status().stalled, ["stalled"]);
  const resumed = serverNowUs() + delay * 1000;
  stalledFrames.length = 0;
  backlog = false;
  socket.resume();
  await until(() => stalledFrames.some((at) => at > resumed));
  await sleep(500);
  // What the kernel already held arrives first; Core adds no stale backlog behind it.
  const stale = stalledFrames.filter((at) => at < resumed).length;
  assert.ok(stale < 50, `stale chunks after resume: ${stale} of ${stalledFrames.length}`);
});

// One capture shared Live and relaxed, and Sendspin players that listen to it in any group.
async function concert(t: TestContext) {
  const audio = createScheduledAudio({
    name: "Concert",
    admit: () => true,
    changed() {},
    ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
  });
  const server = createServer(),
    sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket, request) => audio.accept(socket, request));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
  const clients: SendspinClient[] = [];
  let generation = "first",
    sequence = 0,
    origin = serverNowUs();
  for (const intent of ["live", "relaxed"] as const)
    audio.registerSource(intent, { ...liveCapture, id: intent, intent });
  const timer = setInterval(() => {
    for (; origin + (sequence + 1) * 10_000 <= serverNowUs(); sequence++)
      for (const intent of ["live", "relaxed"])
        audio.writeSource(intent, {
          generation,
          sequence,
          samplePosition: sequence * 480,
          capturedAtUs: origin + sequence * 10_000,
          sampleRate: 48_000,
          channels: 2,
          pcm: new Float32Array(960),
        });
  }, 5);
  t.after(async () => {
    clearInterval(timer);
    await audio.close();
    await Promise.all(clients.map((client) => client.disconnect()));
    sockets.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const player = async (codecs = ["pcm", "opus"], identity = Identity.generate()) => {
    let chunks = new Set<string>(),
      count = 0;
    const stamps: number[] = [];
    const client = new SendspinClient(identity.peerId, "Listener", [Roles.PLAYER], {
      encryption: { identity, suite: "25519_AESGCM_SHA256" },
      playerSupport: {
        supported_formats: codecs.map((codec) => ({
          codec: codec as AudioCodec,
          sample_rate: 48_000,
          channels: 2,
          bit_depth: 16,
        })),
        buffer_capacity: 1 << 20,
        supported_commands: [],
      },
    });
    clients.push(client);
    // Couch's Opus frames are 200 bytes Live and 1200 relaxed, whatever the stream says it carries.
    client.addAudioChunkListener((at, data, { codec }) => {
      stamps.push(at);
      const wire = [200, 1200].includes(data.length) ? "opus" : "pcm";
      chunks.add(codec === wire ? wire : `${wire} labelled ${codec}`);
      count++;
    });
    await client.connect(url);
    await client.sendPlayerState({ min_buffer_ms: 2000 });
    return {
      id: identity.peerId,
      identity,
      client,
      // The codec of the chunks it gets from now on.
      async hears() {
        await sleep(100); // What was on its way.
        chunks = new Set();
        count = 0;
        await until(() => count > 5, 10_000);
        return [...chunks].join();
      },
      heard: () => count,
      stamps,
      // While it can't play, or while it does.
      async asksFor(codec: string, { away = false, rate = 48_000 } = {}) {
        if (away) {
          await client.sendAvailable(false);
          await sleep(100);
        }
        await client.sendPlayerState({
          state: "synchronized",
          format: { codec: codec as AudioCodec, sample_rate: rate, channels: 2, bit_depth: 16 },
        });
      },
    };
  };
  type Player = Awaited<ReturnType<typeof player>>;
  const room = (id: string, captureIntent: "live" | "relaxed" = "live") => {
    const states: string[] = [],
      group = audio.group(id, ({ status }) => void states.push(status));
    let members: Member[] = [];
    const play = () =>
      group.send({
        type: "load",
        playbackId: id,
        source: "",
        liveSourceId: captureIntent,
        live: true,
        captureIntent,
      });
    play();
    return {
      states,
      play,
      join(...players: Player[]) {
        members = [...members, ...players.map(({ id }) => ({ deviceId: id, level: 100 }))];
        group.members(members);
      },
      leave(player: Player) {
        members = members.filter(({ deviceId }) => deviceId !== player.id);
        group.members(members);
      },
    };
  };
  return {
    player,
    room,
    players: (count: number) => Promise.all(Array.from({ length: count }, () => player())),
    // The input starts again, as when its buffer size changes.
    restart() {
      generation = "second";
      sequence = 0;
      origin = serverNowUs();
    },
  };
}
const hear = (players: { hears(): Promise<string> }[]) =>
  Promise.all(players.map((player) => player.hears()));
const ten = Array.from({ length: 10 }, () => "pcm");

describe("Live listeners that prefer PCM and take Opus", () => {
  test("get PCM until ten have it, and keep what they got", { timeout: 30_000 }, async (t) => {
    const { player, players, room, restart } = await concert(t),
      hall = room("hall");
    const first = await players(10),
      late = await player();
    hall.join(...first, late);
    assert.deepEqual(await hear(first), ten);
    assert.equal(await late.hears(), "opus", "the eleventh");
    const chosen = [await player(["pcm"]), await player(["opus", "pcm"])];
    hall.join(...chosen);
    assert.deepEqual(await hear(chosen), ["pcm", "opus"], "a chosen codec stays");
    // With places free again nobody is moved, not even when the input starts again.
    hall.leave(first[0]!);
    hall.leave(chosen[0]!);
    restart();
    assert.deepEqual(await hear(first.slice(1)), ten.slice(1));
    assert.deepEqual(await hear([late, chosen[1]!]), ["opus", "opus"]);
    const next = await player();
    hall.join(next);
    assert.equal(await next.hears(), "pcm", "the next to join takes the free place");
  });

  test("count over all the source's groups", { timeout: 30_000 }, async (t) => {
    const { player, players, room } = await concert(t),
      hall = room("hall"),
      kitchen = room("kitchen");
    const first = await players(10),
      late = await player();
    hall.join(...first.slice(0, 6));
    kitchen.join(...first.slice(6), late);
    assert.deepEqual(await hear(first), ten);
    assert.equal(await late.hears(), "opus", "the eleventh, though only the fifth in its group");
  });

  test("don't keep a place their next connection gave up", { timeout: 30_000 }, async (t) => {
    const { player, players, room } = await concert(t),
      hall = room("hall");
    const first = await players(10);
    hall.join(...first);
    assert.deepEqual(await hear(first), ten);
    const again = await player(["opus", "pcm"], first[0]!.identity);
    assert.equal(await again.hears(), "opus");
    const next = await player();
    hall.join(next);
    assert.equal(await next.hears(), "pcm");
    await again.client.disconnect();
    assert.equal(
      await first[0]!.hears(),
      "opus",
      "its older connection takes over as the eleventh",
    );
  });

  test("get PCM when they join again with a place free", { timeout: 30_000 }, async (t) => {
    const { player, players, room } = await concert(t),
      hall = room("hall");
    const first = await players(10),
      late = await player();
    hall.join(...first, late);
    assert.equal(await late.hears(), "opus");
    hall.leave(late);
    hall.leave(first[0]!);
    hall.join(late);
    assert.equal(await late.hears(), "pcm");
  });

  test("get what they ask for while they can't play", { timeout: 30_000 }, async (t) => {
    const { player, room, restart } = await concert(t),
      hall = room("hall");
    const listener = await player();
    hall.join(listener);
    assert.equal(await listener.hears(), "pcm");
    await listener.asksFor("opus", { away: true });
    assert.equal(await listener.hears(), "opus");
    restart();
    assert.equal(await listener.hears(), "opus", "though the input starts again");
    await listener.asksFor("pcm", { away: true });
    assert.equal(await listener.hears(), "pcm");
  });

  test("get what Core sends when they ask for what it doesn't", { timeout: 30_000 }, async (t) => {
    const { player, players, room, restart } = await concert(t),
      hall = room("hall");
    const first = await players(10),
      late = await player(["pcm", "opus", "flac"]);
    hall.join(...first, late);
    assert.equal(await late.hears(), "opus", "the eleventh");
    for (const away of [true, false]) {
      await late.asksFor("flac", { away });
      assert.equal(await late.hears(), "opus", "still the eleventh, and told so");
      await late.asksFor("opus");
    }
    restart();
    assert.equal(await late.hears(), "opus");
  });

  test("don't get what an older connection asks for", { timeout: 30_000 }, async (t) => {
    const { player, room, restart } = await concert(t),
      hall = room("hall");
    const older = await player(["opus", "pcm"]);
    hall.join(older);
    assert.equal(await older.hears(), "opus");
    const newer = await player(["opus"], older.identity);
    assert.equal(await newer.hears(), "opus");
    await older.asksFor("pcm");
    restart();
    assert.equal(await newer.hears(), "opus");
    const flac = await player(["flac"], older.identity);
    await older.asksFor("opus");
    await sleep(500);
    assert.equal(flac.heard(), 0, "nor one that takes neither of Core's codecs");
  });

  test("don't carry a codec between Live and relaxed", { timeout: 30_000 }, async (t) => {
    const { player, players, room } = await concert(t),
      hall = room("hall"),
      cinema = room("cinema", "relaxed");
    const first = await players(10),
      late = await player();
    hall.join(...first);
    cinema.join(late);
    assert.deepEqual(await hear([...first, late]), [...ten, "pcm"], "relaxed has no limit");
    cinema.leave(late);
    hall.join(late);
    assert.equal(await late.hears(), "opus", "Live's eleventh, whatever it got before");
    hall.leave(late);
    cinema.join(late);
    assert.equal(await late.hears(), "pcm", "relaxed starts from what the player offers");
  });
});

for (const errors of [1, Infinity])
  test(
    `an error in sending to a Live listener ${errors === 1 ? "ends only that connection" : "that comes back each time costs nobody else a sample"}`,
    { timeout: 30_000 },
    async (t) => {
      let left = 0;
      // Before the concert closes, or errors that nothing catches would keep the run from ending.
      t.after(() => void (left = 0));
      const { player, room } = await concert(t),
        other = await player(["pcm"]),
        broken = await player(["pcm"]);
      room("hall").join(other, broken);
      await hear([other, broken]);
      const { sendPcmAudioFrame } = SendspinSession.prototype;
      t.mock.method(
        SendspinSession.prototype,
        "sendPcmAudioFrame",
        function (this: SendspinSession, frame: Parameters<typeof sendPcmAudioFrame>[0]) {
          if (this.getClientId() === broken.id && left-- > 0) throw new Error("It can't be sent.");
          sendPcmAudioFrame.call(this, frame);
        },
      );
      left = errors;
      await until(() => !broken.client.isConnected);
      // Its page connects again.
      const again = await player(["pcm"], broken.identity);
      if (errors === 1) assert.equal(await again.hears(), "pcm");
      else await until(() => !again.client.isConnected);
      await other.hears();
      // Each block of the input is 10 ms.
      const { stamps } = other;
      assert.deepEqual(
        stamps.slice(1).filter((at, i) => at - stamps[i]! !== 10_000),
        [],
      );
    },
  );

test(
  "an error of a group's own ends only that group, until it's played again",
  { timeout: 30_000 },
  async (t) => {
    const { player, room } = await concert(t),
      hall = room("hall"),
      one = await player(["pcm"]),
      other = await player(["pcm"]);
    hall.join(one);
    room("kitchen").join(other);
    await hear([one, other]);
    const { isAvailable } = SendspinSession.prototype;
    let left = 1;
    t.mock.method(SendspinSession.prototype, "isAvailable", function (this: SendspinSession) {
      if (this.getClientId() === one.id && left-- > 0) throw new Error("Its group can't go on.");
      return isAvailable.call(this);
    });
    await until(() => hall.states.at(-1) === "error");
    hall.play();
    assert.equal(await one.hears(), "pcm");
    assert.deepEqual(
      other.stamps.slice(1).filter((at, i) => at - other.stamps[i]! !== 10_000),
      [],
    );
  },
);

test(
  "an order or a request the audio worker can't read leaves it alone",
  { timeout: 15_000 },
  async (t) => {
    const audio = createSendspin({
      name: "Unreadable",
      admit: () => true,
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
    });
    t.after(() => audio.close());
    const states: string[] = [],
      group = audio.group("programme", ({ status }) => void states.push(status));
    audio.registerSource("capture", liveCapture);
    group.screens(null as never);
    await until(() => states.at(-1) === "error");
    const { port } = new URL((await audio.directUpload("capture"))!),
      socket = connect(Number(port), "127.0.0.1");
    socket.on("error", () => {});
    socket.write("GET // HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    await once(socket, "close");
    // Another order, which only a worker that goes on answers.
    group.screens(null as never);
    await until(() => states.length === 2);
  },
);

test(
  "FFmpeg without a free file handle fails only what it was for",
  { timeout: 15_000 },
  async (t) => {
    // Node gives it no pipes then, and tells the error once they've been asked for.
    const processes = process.getBuiltinModule("node:child_process");
    const spawn = t.mock.method(processes, "spawn", () => {
      const child = Object.assign(new EventEmitter(), { kill: () => false });
      setImmediate(() => child.emit("error", new Error("spawn ffmpeg EMFILE")));
      setImmediate(() => child.emit("close", -24, null));
      return child as ChildProcess;
    });
    syncBuiltinESMExports();
    const failed: string[] = [];
    const audio = createScheduledAudio({
      name: "No handles",
      admit: () => true,
      changed() {},
      ffmpeg: async () => "ffmpeg",
      sourceFailed: (_id, error) => failed.push(error),
    });
    const web = createServer((_request, response) =>
      response.writeHead(200, { "Content-Type": "audio/wav" }).end(),
    );
    await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
      spawn.mock.restore();
      syncBuiltinESMExports();
      await audio.close();
      web.closeAllConnections();
      await new Promise<void>((resolve) => web.close(() => resolve()));
    });
    audio.registerSource("capture", liveCapture);
    audio.writeSource("capture", {
      generation: "capture",
      sequence: 0,
      samplePosition: 0,
      capturedAtUs: serverNowUs(),
      sampleRate: 48_000,
      channels: 2,
      pcm: new Float32Array(960),
    });
    const group = audio.group("programme", ({ error }) => {
      if (error) failed.push(error);
    });
    group.members([{ deviceId: "speaker", level: 100 }]);
    group.send({
      type: "load",
      playbackId: "programme",
      source: `http://127.0.0.1:${(web.address() as { port: number }).port}/tone.wav`,
    });
    await until(() => failed.length === 2);
    await sleep(50);
    assert.deepEqual(failed.sort(), [
      "Couch could not start the capture encoder.",
      "Couch couldn't start FFmpeg.",
    ]);
  },
);

test(
  "a speaker Core holds back or doesn't hear from for most of 5 s reports stalled",
  { timeout: 30_000 },
  async (t) => {
    const audio = createScheduledAudio({
      name: "Held back",
      admit: (id) => ["healthy", "full", "frozen", "muted"].includes(id),
      changed() {},
      ffmpeg: async () => process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
      sourceFailed() {},
    });
    const server = createServer(),
      sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => audio.accept(socket, request));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    const frames: number[] = [];
    // A player whose declared capacity never fits a chunk (5 ms of Live PCM is 960 bytes): its socket
    // stays empty, it never takes sound.
    const player = (id: string, capacity: number) =>
      new SendspinClient(id, id, [Roles.PLAYER], {
        playerSupport: {
          supported_formats: [
            { codec: AudioCodec.PCM, sample_rate: 48000, channels: 2, bit_depth: 16 },
          ],
          buffer_capacity: capacity,
          supported_commands: [],
        },
      });
    const healthy = player("healthy", 1 << 20),
      full = player("full", 512),
      frozen = player("frozen", 1 << 20),
      muted = player("muted", 1 << 20);
    healthy.addAudioChunkListener((timestamp) => frames.push(timestamp));
    for (const client of [healthy, full, frozen, muted]) {
      await client.connect(url);
      await client.sendPlayerState({ min_buffer_ms: 150, static_delay_ms: 0 });
    }
    await until(() => audio.delay("full") === 0 && audio.delay("frozen") === 0);
    audio.registerSource("capture", liveCapture);
    const group = audio.group("programme", () => {});
    group.members([
      { deviceId: "healthy", level: 100 },
      { deviceId: "full", level: 100 },
      { deviceId: "frozen", level: 100 },
      { deviceId: "muted", level: 0 },
    ]);
    group.send({
      type: "load",
      playbackId: "programme",
      source: "",
      liveSourceId: "capture",
      live: true,
      captureIntent: "live",
    });
    let sequence = 0;
    const origin = serverNowUs(),
      timer = setInterval(() => {
        while (sequence < Math.floor((serverNowUs() - origin) / 10000)) {
          audio.writeSource("capture", {
            generation: "capture",
            sequence,
            samplePosition: sequence * 480,
            capturedAtUs: origin + sequence * 10000,
            sampleRate: 48000,
            channels: 2,
            pcm: new Float32Array(960),
          });
          sequence++;
        }
      }, 5);
    t.after(async () => {
      clearInterval(timer);
      group.close();
      audio.close();
      await healthy.disconnect();
      await full.disconnect();
      await frozen.disconnect();
      await muted.disconnect();
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await until(() => frames.length > 20);
    // A frozen tab: its clock-sync requests stop, though its socket keeps taking sound. A muted,
    // hidden tab's are as sparse (Chrome's timers for a hidden, silent page), and it isn't stalled.
    for (const client of [frozen, muted]) {
      const clock = client as unknown as { scheduleTimeSync(): void; stopTimeSync(): void };
      clock.scheduleTimeSync = () => {};
      clock.stopTimeSync();
    }
    await sleep(4000);
    assert.deepEqual(audio.status().stalled, ["full"]);
    // Its last burst was at most 5 s before; 10 s without one, then most of 5 s.
    await sleep(6000);
    await until(() => audio.status().stalled.includes("frozen"));
    await sleep(4000);
    assert.deepEqual(audio.status().stalled.sort(), ["frozen", "full"]);
  },
);
