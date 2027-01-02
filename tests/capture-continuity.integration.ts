import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";

import { serverNowUs } from "@sonn-audio/node-sendspin";
import WebSocket, { WebSocketServer } from "ws";

import { acceptCaptureUpload } from "../src/server/capture-ingest";
import { createScheduledCapture } from "../src/server/scheduled-capture";
import { textIn, jsonIn, present, never, portOf } from "./values.fixture";

const until = async (check: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Capture output did not arrive");
    await sleep(10);
  }
};

for (const lost of [1, 50])
  void test(`a browser's capture gap of ${lost * 10} ms becomes silence without ending the source`, async (t) => {
    const errors: string[] = [],
      pcm: Buffer[] = [];
    const source = createScheduledCapture(
      () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
      (failure) => errors.push(failure)
    );
    t.after(() => source.close());
    source.subscribe((event) => {
      if (event.type === "chunk" && event.wire === "pcm") pcm.push(event.data);
    });
    for (let sequence = 0; sequence < 120 + lost; sequence++) {
      if (sequence >= 2 && sequence < 2 + lost) continue;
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
        true
      );
    }
    const end = 960 + lost * 480;
    await until(
      () => errors.length > 0 || Buffer.concat(pcm).length > end * 4 + 1
    );
    assert.deepEqual(errors, []);
    const bytes = Buffer.concat(pcm);
    assert.equal(bytes.readInt16LE(960 * 4), 0);
    assert.equal(bytes.readInt16LE((end - 1) * 4), 0);
    assert.equal(bytes.readInt16LE(end * 4), 8192);
  });

void test(
  "FFmpeg converts native mono/stereo rates to PCM and Opus and retires old capture generations",
  { timeout: 15_000 },
  async (t) => {
    const errors: string[] = [],
      output: {
        wire: string;
        at: number;
        duration: number;
        data: Buffer;
        generation: number;
      }[] = [];
    let generation = 0;
    const made = (wire: string) =>
      output.filter(
        (chunk) => chunk.generation === generation && chunk.wire === wire
      );
    const source = createScheduledCapture(
      () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
      (failure) => errors.push(failure)
    );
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
        assert.equal(
          source.write({
            generation: `capture-${generation}`,
            sequence,
            samplePosition: sequence * frames,
            capturedAtUs: origin + sequence * 10_010,
            sampleRate,
            channels,
            pcm: Float32Array.from({ length: frames * channels }, (_, i) =>
              channels === 1 ? 0.5 : i % 2 === 0 ? 0.25 : -0.5
            ),
          }),
          true
        );
      }
      await until(
        () =>
          errors.length > 0 ||
          (made("pcm").length >= 80 && made("opus").length >= 80)
      );
      assert.deepEqual(errors, []);
      const pcm = made("pcm");
      const opus = made("opus");
      assert.ok(pcm.length && opus.length);
      assert.ok(
        opus.every((chunk) => chunk.duration === 5_000),
        "Live Opus uses 5 ms frames"
      );
      assert.ok(
        opus.every((chunk) => chunk.data.length > 170),
        "each frame is over the MPEG-TS muxer's 170 bytes, so it leaves FFmpeg at once"
      );
      assert.equal(present(pcm[0]).at, origin);
      assert.ok(
        present(opus[0]).at < origin,
        "Opus pre-skip maps before the first captured sample"
      );
      const last = present(pcm.at(-1));
      const position = pcm
          .slice(0, -1)
          .reduce((sum, chunk) => sum + chunk.duration, 0),
        block = Math.floor(position / 10_000);
      assert.equal(
        last.at,
        origin + block * 10_010 + position - block * 10_000,
        "capture time mapping survives source clock drift"
      );
      const bytes = Buffer.concat(pcm.map((chunk) => chunk.data));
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
      "an unannounced input format change is rejected"
    );
  }
);

void test("a relaxed capture sends the relaxed decoder's 60 ms Opus and 100 ms PCM chunks", async (t) => {
  const errors: string[] = [],
    output: { wire: string; duration: number }[] = [];
  const source = createScheduledCapture(
    () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
    (failure) => errors.push(failure),
    undefined,
    true
  );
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
      ["pcm", "opus"].every(
        (wire) => output.filter((chunk) => chunk.wire === wire).length >= 5
      )
  );
  assert.deepEqual(errors, []);
  for (const [wire, duration] of [
    ["opus", 60_000],
    ["pcm", 100_000],
  ] as const)
    assert.ok(
      output
        .filter((chunk) => chunk.wire === wire)
        .every((c) => c.duration === duration)
    );
});

void test("Live PCM at 48 kHz leaves with its capture block, before the encoder has started", async (t) => {
  const chunks: { at: number; duration: number; data: Buffer }[] = [];
  const source = createScheduledCapture(
    () => never(),
    () => {}
  );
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
      capturedAtUs:
        1_000_000 + Math.round((samplePosition / 48) * 1000) + skipUs,
      pcm: Float32Array.from({ length: frames * 2 }, (_, i) =>
        i % 2 ? -1.5 : sample
      ),
    });
    samplePosition += frames;
  };
  const sent = async () => {
    await Promise.resolve();
    return chunks.splice(0);
  };
  write(128, 0.25);
  const [alone] = await sent();
  assert.equal(present(alone).at, 1_000_000);
  assert.equal(present(alone).data.length, 128 * 4);
  assert.equal(present(alone).data.readInt16LE(0), 8192);
  assert.equal(
    present(alone).data.readInt16LE(2),
    -32768,
    "samples past full scale clip"
  );
  for (const sample of [0.125, 0.25, 0.375, 0.5]) write(128, sample);
  const behind = await sent();
  assert.deepEqual(
    behind.map(({ at, data }) => [at, data.length / 4]),
    [
      [1_002_667, 3 * 128],
      [1_010_667, 128],
    ]
  );
  assert.deepEqual(
    [0, 128, 256].map((frame) =>
      present(behind[0]).data.readInt16LE(frame * 4)
    ),
    [4096, 8192, 12288],
    "merged blocks keep their order"
  );
  write(128, 0.125);
  skipUs = 250_000;
  write(128, 0.25);
  write(128, 0.375);
  const all = await sent();
  assert.deepEqual(
    all.map(({ at, data }) => [at, data.length / 4]),
    [
      [1_013_333, 128],
      [1_266_000, 2 * 128],
    ]
  );
  write(1024);
  const [later, ...none] = await sent();
  assert.equal(later && later.data.length / 4, 1024);
  assert.deepEqual(none, []);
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
    [present(mono).data.readInt16LE(0), present(mono).data.readInt16LE(2)],
    [8192, 8192],
    "mono plays at full level on both sides"
  );
});

for (const [sampleRate, relaxed] of [
  [48_000, false],
  [44_100, false],
  [48_000, true],
] as const)
  void test(
    `an encoder held up costs only the sound that is too old (${sampleRate} Hz${relaxed ? ", relaxed" : ""})`,
    { skip: process.platform === "win32", timeout: 20_000 },
    async (t) => {
      const errors: string[] = [],
        chunks: { wire: string; at: number; end: number; data: Buffer }[] = [],
        wires = sampleRate === 48_000 && !relaxed ? ["opus"] : ["opus", "pcm"],
        encoded = (wire: string) =>
          chunks.filter((chunk) => chunk.wire === wire);
      const frames = 4096,
        blockUs = (frames * 1e6) / sampleRate;
      let oldest = -Infinity;
      const reached = (block: number) =>
        wires.every(
          (wire) => (encoded(wire).at(-1)?.at ?? 0) > block * blockUs
        );
      let encoder: ChildProcess | undefined;
      const source = createScheduledCapture(
        () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
        (failure) => errors.push(failure),
        (child) => (encoder = child),
        relaxed
      );
      t.after(() => {
        encoder?.kill("SIGKILL");
        source.close();
      });
      source.subscribe(
        (event) => {
          if (event.type !== "chunk") return;
          chunks.push({ ...event, end: event.at + event.duration });
          if (oldest === 30 && reached(35)) oldest = 60;
        },
        () => serverNowUs() - (oldest + 0.25) * blockUs
      );
      let sequence = 0;
      const capture = (blocks: number) => {
        for (; sequence < blocks; sequence++) {
          const first = sequence * frames;
          source.write({
            generation: "held",
            sequence,
            samplePosition: first,
            capturedAtUs: Math.round(sequence * blockUs),
            sampleRate,
            channels: 2,
            pcm: Float32Array.from(
              { length: frames * 2 },
              (_, i) => (first + (i >> 1)) / sampleRate / 20
            ),
          });
        }
      };
      capture(12);
      await until(() => reached(8));
      present(encoder).kill("SIGSTOP");
      capture(79);
      oldest = 30;
      capture(80);
      present(encoder).kill("SIGCONT");
      await until(() => errors.length > 0 || oldest === 60);
      capture(100);
      await until(() => errors.length > 0 || reached(95));
      assert.deepEqual(errors, []);
      const cuts = (wire: string) =>
        encoded(wire).flatMap((after, i, all) =>
          i && after.at - present(all[i - 1]).end > 1000
            ? [{ before: present(all[i - 1]), after }]
            : []
        );
      if (wires.length === 1)
        assert.deepEqual(cuts("pcm"), [], "PCM needs no encoder");
      for (const wire of wires) {
        const [held, behind] = cuts(wire);
        assert.equal(
          cuts(wire).length,
          2,
          `${wire}: sound is missing in two places`
        );
        const starts = (
          { after }: { after: { at: number; end: number } },
          block: number
        ) => {
          const late = after.at - block * blockUs;
          return (
            late > -1000 &&
            late < 1000 + (wire === "opus" ? after.end - after.at : 0)
          );
        };
        assert.ok(
          present(held).before.end < 17 * blockUs,
          `${wire}: it held little when it was stopped`
        );
        assert.ok(
          starts(present(held), 30),
          `${wire}: what can still be heard is there`
        );
        assert.ok(
          starts(present(behind), 79),
          `${wire}: one that can't keep up goes on with the newest`
        );
      }
      if (wires.length === 1) return;
      for (const [i, opus] of cuts("opus").entries()) {
        const pcm = present(cuts("pcm")[i]);
        assert.ok(
          opus.before.end < pcm.before.end + 1000,
          "no Opus packet runs past the cut"
        );
        assert.ok(opus.after.at > pcm.after.at - 1000, "nor starts before it");
      }
      for (const { at, data } of encoded("pcm"))
        for (let frame = 96; frame < data.length / 4 - 96; frame += 48) {
          const capturedUs = (data.readInt16LE(frame * 4) / 32768) * 20e6;
          assert.ok(
            Math.abs(capturedUs - at - (frame / 48) * 1000) < 2000,
            `${frame / 48} ms into a chunk is sound of ${(capturedUs - at) / 1000} ms after its start`
          );
        }
    }
  );

void test(
  "an encoder that stands still for good ends the share",
  { skip: process.platform === "win32", timeout: 20_000 },
  async (t) => {
    const errors: string[] = [];
    let sequence = 0;
    const source = createScheduledCapture(
      () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
      (failure) => errors.push(failure),
      (child) => {
        child.kill("SIGSTOP");
        t.after(() => child.kill("SIGKILL"));
      }
    );
    const timer = setInterval(
      () =>
        source.write({
          generation: "stands",
          sequence,
          samplePosition: sequence * 480,
          capturedAtUs: sequence++ * 10_000,
          sampleRate: 48_000,
          channels: 2,
          pcm: new Float32Array(960),
        }),
      10
    );
    t.after(() => {
      clearInterval(timer);
      source.close();
    });
    const from = performance.now();
    while (!errors.length && performance.now() - from < 12_000) await sleep(50);
    assert.deepEqual(errors, [
      "The capture encoder cannot keep up with audio.",
    ]);
    assert.ok(performance.now() - from > 4000, "but not over a busy moment");
  }
);

void test("a share goes on while FFmpeg downloads, and Opus listeners hear it from then on", async (t) => {
  const errors: string[] = [],
    chunks: { wire: string; at: number; end: number }[] = [];
  const source = createScheduledCapture(
    async () => {
      await sleep(7000);
      return process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
    },
    (failure) => errors.push(failure)
  );
  source.subscribe(
    (event) => {
      if (event.type === "chunk")
        chunks.push({ ...event, end: event.at + event.duration });
    },
    () => 200_000
  );
  const from = serverNowUs();
  let sequence = 0;
  const timer = setInterval(() => {
    for (; from + sequence * 10_000 <= serverNowUs(); sequence++)
      source.write({
        generation: "early",
        sequence,
        samplePosition: sequence * 480,
        capturedAtUs: from + sequence * 10_000,
        sampleRate: 48_000,
        channels: 2,
        pcm: new Float32Array(960),
      });
  }, 10);
  t.after(() => {
    clearInterval(timer);
    source.close();
  });
  const wire = (name: string) => chunks.filter((chunk) => chunk.wire === name);
  await until(() => !!errors.length || wire("opus").length > 200, 15_000);
  assert.deepEqual(errors, []);
  assert.ok(
    present(wire("opus")[0]).at > from + 6_500_000,
    "sound too old to be heard isn't encoded"
  );
  const holes = (name: string) => {
    const all = wire(name),
      first = present(all[0]).at;
    return all.slice(1).flatMap(({ at }, i) => {
      const { end } = present(all[i]);
      return Math.abs(at - end) < 1000
        ? []
        : [{ fromUs: end - first, lengthUs: at - end }];
    });
  };
  assert.deepEqual(holes("pcm"), [], "PCM has no hole");
  const late = holes("opus");
  assert.deepEqual(
    late.filter(({ fromUs }) => fromUs >= 60_000),
    [],
    "Opus has no hole from 60 ms after its first chunk"
  );
  assert.ok(
    late.length <= 1 &&
      late.every(({ lengthUs }) => lengthUs > 0 && lengthUs < 2_000_000),
    `a slow start of FFmpeg cuts once, and less than two seconds: ${JSON.stringify(late)}`
  );
  assert.ok(
    Math.abs(present(wire("pcm")[0]).at - from) < 1000,
    "PCM needs no encoder"
  );
});

const standStill = (ms: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (const [when, sampleRate, atStart, twice] of [
  ["for a moment", 48_000, false, false],
  ["twice", 48_000, false, true],
  ["just as the source begins", 48_000, true, false],
  ["with a source at 96 kHz", 96_000, false, false],
] as const)
  void test(
    `a Core that stood still ${when} goes on with the sound that is new, but not after five seconds`,
    { timeout: 30_000 },
    async (t) => {
      const errors: string[] = [],
        stamps: number[] = [];
      let read: number | undefined;
      const source = createScheduledCapture(
        () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
        (failure) => errors.push(failure)
      );
      source.subscribe((event) => {
        if (event.type === "chunk") stamps.push(event.at);
      });
      const server = createServer(),
        sockets = new WebSocketServer({ server });
      sockets.on("connection", (socket) => {
        acceptCaptureUpload(
          socket,
          (packet) => source.write(packet),
          (failure) => errors.push(failure)
        );
        if (atStart)
          socket.on("message", (data) => {
            if (textIn(data).startsWith('{"type":"start"')) standStill(3000);
          });
        if (twice)
          socket.on("message", () => {
            if (read !== undefined && ++read === 20) standStill(1100);
          });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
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
            url: `ws://127.0.0.1:${portOf(server)}`,
            sampleRate,
          },
        }
      );
      t.after(async () => {
        await capture.terminate();
        source.close();
        for (const socket of sockets.clients) socket.terminate();
        const ready = Promise.withResolvers<void>();
        sockets.close(() => server.close(() => ready.resolve()));
        await ready.promise;
      });
      await until(() => errors.length > 0 || stamps.length > 50);
      assert.deepEqual(errors, []);
      standStill(3000);
      read = 0;
      const from = serverNowUs();
      await until(
        () =>
          errors.length > 0 ||
          (stamps.at(-1) ?? 0) > from + (twice ? 2_400_000 : 1_200_000)
      );
      assert.deepEqual(errors, []);
      standStill(5500);
      await until(() => errors.length > 0);
      assert.deepEqual(errors, [
        "The timestamped capture stopped sending audio.",
      ]);
    }
  );

void test("a capture that doesn't name its run is refused as it starts", async (t) => {
  const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(sockets, "listening");
  t.after(() => sockets.close());
  sockets.on("connection", (socket) =>
    acceptCaptureUpload(
      socket,
      () => true,
      () => {}
    )
  );
  const answerTo = async (generation: unknown) => {
    const capture = new WebSocket(`ws://127.0.0.1:${portOf(sockets)}`);
    await once(capture, "open");
    const answered = Promise.withResolvers<string>();
    capture.once("message", (data) => answered.resolve(textIn(data)));
    const start = { type: "start", generation, offsetUs: 0, rttUs: 10 };
    capture.send(JSON.stringify(start));
    capture.send(JSON.stringify({ type: "clock", clientUs: 1 }));
    const answer = jsonIn<{ type: string; error?: string }>(
      await answered.promise
    );
    capture.terminate();
    return [answer.type, answer.error];
  };
  assert.deepEqual(await answerTo("run-1"), ["clock", undefined]);
  for (const generation of [undefined, null, 5, ["run-1"], "", "a b"])
    assert.deepEqual(await answerTo(generation), [
      "error",
      "The capture clock could not be synchronized.",
    ]);
});
