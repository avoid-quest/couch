import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { Worker } from "node:worker_threads";
import { serverNowUs } from "@sonn-audio/node-sendspin";
import { WebSocketServer } from "ws";
import { acceptCaptureUpload } from "../src/server/capture-ingest";
import { createScheduledCapture } from "../src/server/scheduled-capture";

const until = async (check: () => boolean) => {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("Capture output did not arrive");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

for (const lost of [1, 50])
  test(`a browser's capture gap of ${lost * 10} ms becomes silence without ending the source`, async (t) => {
    const errors: string[] = [],
      pcm: { at: number; data: Buffer }[] = [];
    const source = createScheduledCapture((error) => errors.push(error));
    t.after(() => source.close());
    source.subscribe((event) => {
      if (event.type === "chunk" && event.wire === "pcm") pcm.push(event);
    });
    for (let sequence = 0; sequence < 120 + lost; sequence++) {
      if (sequence >= 2 && sequence < 2 + lost) continue; // The browser worker reports the skipped sample position.
      assert.equal(
        source.write({
          generation: "gap",
          sequence,
          samplePosition: sequence * 480,
          capturedAtUs: 1_000_000 + sequence * 10_000,
          sampleRate: 48000,
          channels: 2,
          pcm: new Float32Array(960).fill(0.25),
        }),
        true,
      );
    }
    const fromUs = 1_020_000,
      untilUs = fromUs + lost * 10_000;
    await until(() => errors.length > 0 || pcm.some(({ at }) => at >= untilUs));
    assert.deepEqual(errors, []);
    const hole = pcm.filter(({ at }) => at >= fromUs && at < untilUs);
    assert.ok(hole.length > 0 && hole.every(({ data }) => data.every((byte) => !byte)));
    const after = pcm.find(({ at }) => at >= untilUs)!;
    assert.deepEqual([after.at, after.data.readInt16LE(0)], [untilUs, 8192]);
  });

test(
  "native mono/stereo rates become PCM and Opus, and old capture generations retire",
  { timeout: 15_000 },
  async (t) => {
    const errors: string[] = [],
      output: { wire: string; at: number; duration: number; data: Buffer; generation: number }[] =
        [];
    let generation = 0;
    const source = createScheduledCapture((error) => errors.push(error));
    t.after(() => source.close());
    source.subscribe((event) => {
      if (event.type === "chunk") output.push({ ...event, generation });
    });
    for (const [sampleRate, channels] of [
      [44100, 1],
      [48000, 2],
    ] as const) {
      const origin = 1_000_000 + generation * 10_000_000;
      const count = 180,
        frames = sampleRate / 100;
      for (let sequence = 0; sequence < count; sequence++) {
        // An intentionally non-nominal source clock checks that deadlines use the
        // measured block times, not a new clock synthesized from encoded samples.
        assert.equal(
          source.write({
            generation: `capture-${generation}`,
            sequence,
            samplePosition: sequence * frames,
            capturedAtUs: origin + sequence * 10_010,
            sampleRate,
            channels,
            pcm: Float32Array.from({ length: frames * channels }, (_, i) =>
              channels === 1 ? 0.5 : i % 2 === 0 ? 0.25 : -0.5,
            ),
          }),
          true,
        );
      }
      await until(
        () =>
          errors.length > 0 ||
          ["pcm", "opus"].every(
            (wire) =>
              output.filter((chunk) => chunk.generation === generation && chunk.wire === wire)
                .length >= 80,
          ),
      );
      assert.deepEqual(errors, []);
      const pcm = output.filter((chunk) => chunk.generation === generation && chunk.wire === "pcm");
      const opus = output.filter(
        (chunk) => chunk.generation === generation && chunk.wire === "opus",
      );
      assert.ok(pcm.length && opus.length);
      assert.ok(
        opus.every((chunk) => chunk.duration === 5_000),
        "Live Opus uses 5 ms frames",
      );
      // Each block's time, less what the resampler's filter holds.
      const heldUs = sampleRate === 48_000 ? 0 : (64 / sampleRate) * 1e6;
      assert.deepEqual(
        pcm.map((chunk) => chunk.at),
        pcm.map((_, block) => Math.round(origin + block * 10_010 - heldUs)),
        "capture time mapping survives source clock drift",
      );
      assert.ok(opus[0]!.at < origin, "Opus pre-skip maps before the first captured sample");
      const bytes = Buffer.concat(pcm.map((chunk) => chunk.data));
      // Skip converter startup and inspect native channel order. Mono plays on both sides at its own
      // level, as it does on a lone Device.
      assert.equal(bytes.readInt16LE(4096), channels === 1 ? 16384 : 8192);
      assert.equal(bytes.readInt16LE(4098), channels === 1 ? 16384 : -16384);
      generation++;
    }
    assert.equal(
      source.write({
        generation: "capture-1",
        sequence: 180,
        samplePosition: 180 * 480,
        capturedAtUs: 0,
        sampleRate: 44100,
        channels: 2,
        pcm: new Float32Array(960),
      }),
      false,
      "an unannounced input format change is rejected",
    );
  },
);

test("a relaxed capture sends the relaxed decoder's 60 ms Opus and 100 ms PCM chunks", async (t) => {
  const errors: string[] = [],
    output: { wire: string; duration: number }[] = [];
  const source = createScheduledCapture((error) => errors.push(error), true);
  t.after(() => source.close());
  source.subscribe((event) => {
    if (event.type === "chunk") output.push(event);
  });
  for (let sequence = 0; sequence < 100; sequence++)
    source.write({
      generation: "relaxed",
      sequence,
      samplePosition: sequence * 480,
      capturedAtUs: 1_000_000 + sequence * 10_000,
      sampleRate: 48000,
      channels: 2,
      pcm: new Float32Array(960).fill(0.25),
    });
  await until(
    () =>
      errors.length > 0 ||
      ["pcm", "opus"].every((wire) => output.filter((chunk) => chunk.wire === wire).length >= 5),
  );
  assert.deepEqual(errors, []);
  for (const [wire, duration] of [
    ["opus", 60_000],
    ["pcm", 100_000],
  ] as const)
    assert.ok(output.filter((chunk) => chunk.wire === wire).every((c) => c.duration === duration));
});

test("Live PCM leaves with its capture block", async (t) => {
  const chunks: { at: number; duration: number; data: Buffer }[] = [];
  const source = createScheduledCapture(() => {});
  t.after(() => source.close());
  source.subscribe((event) => {
    if (event.type === "chunk" && event.wire === "pcm") chunks.push(event);
  });
  let sequence = 0,
    samplePosition = 0,
    skipUs = 0;
  const write = (frames: number, sample = 0) => {
    source.write({
      generation: "live",
      sampleRate: 48000,
      channels: 2,
      sequence: sequence++,
      samplePosition,
      capturedAtUs: 1_000_000 + Math.round((samplePosition / 48) * 1000) + skipUs,
      pcm: Float32Array.from({ length: frames * 2 }, (_, i) => (i % 2 ? -1.5 : sample)),
    });
    samplePosition += frames;
  };
  const sent = async () => {
    await Promise.resolve();
    return chunks.splice(0);
  };
  write(128, 0.25);
  const [alone] = await sent();
  assert.equal(alone!.at, 1_000_000);
  assert.equal(alone!.data.length, 128 * 4);
  assert.equal(alone!.data.readInt16LE(0), 8192);
  assert.equal(alone!.data.readInt16LE(2), -32768, "samples past full scale clip");
  // A worker that fell behind reads several blocks at once: they leave in fewer chunks, 10 ms at most.
  for (const sample of [0.125, 0.25, 0.375, 0.5]) write(128, sample);
  const behind = await sent();
  assert.deepEqual(
    behind.map(({ at, data }) => [at, data.length / 4]),
    [
      [1_002_667, 3 * 128],
      [1_010_667, 128],
    ],
  );
  assert.deepEqual(
    [0, 128, 256].map((frame) => behind[0]!.data.readInt16LE(frame * 4)),
    [4096, 8192, 12288],
    "merged blocks keep their order",
  );
  // Nor does a block share the stamp of samples its own time doesn't follow: Core would drop it with them.
  write(128, 0.125);
  skipUs = 250_000;
  write(128, 0.25);
  write(128, 0.375);
  assert.deepEqual(
    (await sent()).map(({ at, data }) => [at, data.length / 4]),
    [
      [1_013_333, 128],
      [1_266_000, 2 * 128],
    ],
  );
  // No block is cut, however long: its tail could be stamped past the next block's jittered time.
  write(1024);
  assert.deepEqual(
    (await sent()).map(({ data }) => data.length / 4),
    [1024],
  );
  source.write({
    generation: "mono",
    sampleRate: 48000,
    channels: 1,
    sequence: 0,
    samplePosition: 0,
    capturedAtUs: 2_000_000,
    pcm: new Float32Array(128).fill(0.25),
  });
  const [mono] = await sent();
  assert.deepEqual(
    [mono!.data.readInt16LE(0), mono!.data.readInt16LE(2)],
    [8192, 8192],
    "mono plays at full level on both sides",
  );
});

for (const [when, sampleRate, atStart, twice] of [
  ["for a moment", 48_000, false, false],
  ["twice", 48_000, false, true],
  ["just as the source begins", 48_000, true, false],
  ["with a source at 96 kHz", 96_000, false, false],
] as const)
  test(
    `a Core that stood still ${when} goes on with the sound that is new, but not after five seconds`,
    { timeout: 30_000 },
    async (t) => {
      const errors: string[] = [],
        stamps: number[] = [];
      let read: number | undefined;
      const source = createScheduledCapture((error) => errors.push(error));
      source.subscribe((event) => {
        if (event.type === "chunk") stamps.push(event.at);
      });
      const server = createServer(),
        sockets = new WebSocketServer({ server });
      const standStill = (ms: number) =>
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      sockets.on("connection", (socket) => {
        acceptCaptureUpload(
          socket,
          (packet) => source.write(packet),
          (error) => errors.push(error),
        );
        // After Core took the start, before the first sound.
        if (atStart)
          socket.on("message", (data) => {
            if (String(data).startsWith('{"type":"start"')) standStill(3000);
          });
        // Again, before Core read all that waited.
        if (twice)
          socket.on("message", () => {
            if (read !== undefined && ++read === 20) standStill(1100);
          });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      // The capture is another process: it goes on while Core doesn't.
      const capture = new Worker(
        `const { url, sampleRate } = require("node:worker_threads").workerData;
      const socket = new WebSocket(url), frames = sampleRate / 100;
      const nowUs = () => Math.round(performance.now() * 1000);
      socket.onopen = () => socket.send(JSON.stringify({ type: "clock", clientUs: nowUs() }));
      socket.onmessage = ({ data }) => {
        const { type, clientUs, serverUs } = JSON.parse(data);
        if (type !== "clock") return;
        socket.send(JSON.stringify({ type: "start", generation: "held", offsetUs: serverUs - clientUs, rttUs: 0 }));
        const origin = nowUs();
        let sequence = 0;
        setInterval(() => {
          for (; origin + (sequence + 1) * 10_000 <= nowUs(); sequence++) {
            const frame = Buffer.alloc(40 + frames * 8);
            frame.writeUInt32LE(0x31414343, 0);
            frame.writeUInt8(2, 4);
            frame.writeUInt8(1, 5);
            frame.writeUInt16LE(40, 6);
            frame.writeUInt32LE(sampleRate, 8);
            frame.writeUInt32LE(sequence, 12);
            frame.writeBigUInt64LE(BigInt(sequence * frames), 16);
            frame.writeBigInt64LE(BigInt(origin + sequence * 10_000), 24);
            frame.writeUInt32LE(frames, 32);
            socket.send(frame);
          }
        }, 5);
      };`,
        {
          eval: true,
          workerData: {
            url: `ws://127.0.0.1:${(server.address() as { port: number }).port}`,
            sampleRate,
          },
        },
      );
      t.after(async () => {
        await capture.terminate();
        source.close();
        for (const socket of sockets.clients) socket.terminate();
        await new Promise<void>((resolve) => sockets.close(() => server.close(() => resolve())));
      });
      await until(() => errors.length > 0 || stamps.length > 50);
      assert.deepEqual(errors, []);
      standStill(3000);
      read = 0;
      // Sound goes on for the second in which its rate counts, and it's the newest.
      const from = serverNowUs();
      await until(
        () => errors.length > 0 || stamps.at(-1)! > from + (twice ? 2_400_000 : 1_200_000),
      );
      assert.deepEqual(errors, []);
      // A computer that slept doesn't send its microphone again by itself.
      standStill(5500);
      await until(() => errors.length > 0);
      assert.deepEqual(errors, ["The timestamped capture stopped sending audio."]);
    },
  );
