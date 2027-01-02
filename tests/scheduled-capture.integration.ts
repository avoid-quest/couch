import assert from "node:assert/strict";
import { test } from "node:test";

import { createLiveLead } from "../src/server/live-lead";
import { createScheduledAudio } from "../src/server/scheduled-audio";
import { createScheduledCapture } from "../src/server/scheduled-capture";
import { createSendspin } from "../src/server/sendspin";
import type { PlayerState } from "../src/shared/protocol";
import { present, never } from "./values.fixture";
const sleep = (ms: number) => {
  const { promise, resolve } = Promise.withResolvers();
  setTimeout(resolve, ms);
  return promise;
};
const until = async (check: () => boolean, message: string, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(message);
    await sleep(10);
  }
};

void test("repeated resume cannot leave a picture timeline running after Stop", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const states: PlayerState[] = [];
  const core = createScheduledAudio({
    name: "Resume fixture",
    admit: () => false,
    changed() {},
  });
  const group = core.group("pictures", (state) => states.push(state));
  t.after(async () => {
    group.close();
    await core.close();
  });
  group.send({
    type: "load",
    playbackId: "pictures",
    source: "",
    duration: 60,
  });
  group.send({ type: "pause", playbackId: "pictures", paused: true });
  group.send({ type: "pause", playbackId: "pictures", paused: false });
  group.send({ type: "pause", playbackId: "pictures", paused: false });
  group.send({ type: "stop" });
  const stopped = states.length;
  t.mock.timers.tick(100);
  assert.equal(states.length, stopped, "Stop retires every timeline callback");
  assert.equal(present(states.at(-1)).status, "idle");
});

void test(
  "picture-only media has a controllable timeline without opening an audio decoder",
  { timeout: 5000 },
  async (t) => {
    let lookups = 0;
    const states: PlayerState[] = [];
    const core = createSendspin({
      name: "Picture fixture",
      admit: () => false,
      changed() {},
      ffmpeg: () =>
        Promise.try(() => {
          lookups++;
          throw new Error("No audio decoder expected");
        }),
    });
    const group = core.group("pictures", (state) => states.push(state));
    t.after(async () => {
      group.close();
      await core.close();
    });
    group.members([]);
    group.screens([]);
    group.send({
      type: "load",
      playbackId: "pictures",
      source: "http://127.0.0.1:1/video-only.webm",
      duration: 60,
    });
    await until(
      () => states.at(-1)?.status === "playing",
      "picture timeline never started"
    );
    assert.equal(lookups, 0);
    group.send({ type: "seek", playbackId: "pictures", position: 12 });
    group.send({ type: "pause", playbackId: "pictures", paused: true });
    await until(
      () => states.at(-1)?.status === "paused",
      "picture pause failed"
    );
    assert.ok(present(states.at(-1)).position >= 12);
    group.send({ type: "speed", playbackId: "pictures", speed: 1.5 });
    await until(() => states.at(-1)?.speed === 1.5, "picture speed failed");
    assert.equal(lookups, 0);
    group.send({ type: "pause", playbackId: "pictures", paused: false });
    group.members([{ deviceId: "new-sound", level: 100 }]);
    await until(
      () => lookups === 1,
      "adding sound did not transition to decoder"
    );
  }
);

void test(
  "a picture-only VOD without a listed duration ends at the length its screen reports",
  { timeout: 5000 },
  async (t) => {
    const states: PlayerState[] = [];
    const core = createSendspin({
      name: "Picture fixture",
      admit: () => false,
      changed() {},
      ffmpeg: () => Promise.reject(new Error("No audio decoder expected")),
    });
    const group = core.group("pictures", (state) => states.push(state));
    t.after(async () => {
      group.close();
      await core.close();
    });
    group.members([]);
    group.send({
      type: "load",
      playbackId: "pictures",
      source: "http://127.0.0.1:1/video-only.mp4",
    });
    await until(
      () => states.at(-1)?.status === "playing",
      "picture timeline never started"
    );
    assert.equal(present(states.at(-1)).duration, null);
    group.duration("other", 0.2);
    group.duration("pictures", 0.2);
    await until(
      () => states.at(-1)?.status === "ended",
      "the timeline never ended"
    );
    assert.equal(present(states.at(-1)).duration, 0.2);
  }
);

void test("an input whose blocks get longer and shorter again leaves listeners where they were", (t) => {
  const lead = createLiveLead(),
    source = createScheduledCapture(
      () => never(),
      () => {}
    );
  t.after(() => source.close());
  source.subscribe((event) => {
    if (event.type === "reset") lead.restart(event.longerUs);
  });
  const begin = (generation: number, block: number) =>
    source.write({
      generation: `blocks-${generation}`,
      sequence: 0,
      samplePosition: 0,
      capturedAtUs: 0,
      sampleRate: 48_000,
      channels: 2,
      pcm: new Float32Array(block * 2),
    });
  const measure = (ms: number) => {
    for (let tenth = 0; tenth <= 10; tenth++)
      lead.arrived("pcm", tenth * 1e5, tenth * 1e5 + ms * 1000);
  };
  begin(0, 120);
  measure(4);
  assert.equal(lead.leadMs("phone", "pcm", 5), 9);
  for (let round = 0; round < 3; round++) {
    begin(round * 2 + 1, 1024);
    assert.equal(
      lead.leadMs("phone", "pcm", 5),
      28,
      "a longer block arrives that much later"
    );
    begin(round * 2 + 2, 120);
    assert.equal(lead.leadMs("phone", "pcm", 5), 9);
  }
  begin(7, 1024);
  measure(24);
  begin(8, 120);
  assert.equal(lead.leadMs("phone", "pcm", 0), 24);
  measure(6);
  assert.equal(lead.leadMs("laptop", "pcm", 0), 6);
});

void test(
  "Live Opus leaves the encoder frame by frame through silence, so Core's input side doesn't rise",
  { timeout: 20_000 },
  async (t) => {
    const errors: string[] = [];
    const source = createScheduledCapture(
      () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
      (failure) => errors.push(failure)
    );
    t.after(() => source.close());
    let encodedUs = -Infinity;
    source.subscribe((event) => {
      if (event.type === "chunk" && event.wire === "opus")
        encodedUs = event.at + event.duration;
    });
    const rate = 48_000,
      block = 120,
      startUs = (performance.timeOrigin + performance.now()) * 1000 - 1e6;
    let position = 0;
    const capture = (seconds: number, level: number) => {
      for (
        const end = position + seconds * rate;
        position < end;
        position += block
      )
        source.write({
          generation: "silence",
          sequence: position / block,
          samplePosition: position,
          capturedAtUs: Math.round(startUs + (position / rate) * 1e6),
          sampleRate: rate,
          channels: 2,
          pcm: new Float32Array(block * 2).map(
            () => (Math.random() * 2 - 1) * level
          ),
        });
    };
    const heldMs = () => (startUs + (position / rate) * 1e6 - encodedUs) / 1000;
    capture(1, 0.1);
    for (let i = 0; i < 25; i++) {
      await until(() => heldMs() < 10, "the encoder held sound back").catch(
        (reason: unknown) => {
          throw new Error(
            `The encoder held back ${heldMs()} ms after ${i * 20} ms of silence`,
            { cause: reason }
          );
        }
      );
      capture(0.02, 0);
    }
    assert.deepEqual(errors, []);
  }
);

void test(
  "a chunk of Live keeps only its own memory while it waits for everyone to play it",
  { timeout: 20_000 },
  async (t) => {
    for (const sampleRate of [48_000, 44_100]) {
      const source = createScheduledCapture(
        () => Promise.resolve(process.env.COUCH_TEST_FFMPEG ?? "ffmpeg"),
        () => {}
      );
      t.after(() => source.close());
      const beside: Record<"opus" | "pcm", number[]> = { opus: [], pcm: [] };
      source.subscribe((event) => {
        if (event.type === "chunk")
          beside[event.wire].push(
            event.data.buffer.byteLength - event.data.length
          );
      });
      const block = 120,
        startUs = (performance.timeOrigin + performance.now()) * 1000 - 1e5;
      for (let sequence = 0; sequence < 40; sequence++)
        source.write({
          generation: "memory",
          sequence,
          samplePosition: sequence * block,
          capturedAtUs: Math.round(
            startUs + (sequence * block * 1e6) / sampleRate
          ),
          sampleRate,
          channels: 2,
          pcm: new Float32Array(block * 2).fill(0.1),
        });
      await until(
        () => beside.opus.length > 5 && beside.pcm.length > 5,
        "no sound came out"
      );
      assert.deepEqual(new Set([...beside.opus, ...beside.pcm]), new Set([0]));
    }
  }
);
