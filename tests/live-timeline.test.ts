import { expect, spyOn, test } from "bun:test";

import {
  createLiveTimeline,
  addStats,
  contextFrame,
  noStats,
  pageClock,
} from "@avoid.quest/media/sync";

import { createLiveHider } from "../src/client/session/live-hider";
import {
  createLiveRing,
  liveRingReader,
  liveRingWriter,
  onLiveRing,
} from "../src/client/session/live-ring";
import { present } from "./values.fixture";

const rate = 48_000;
const chunkFrames = 240;
const quantum = 128;
const smoothed = 240;
type Sent = { index: number; frame: number; arrival: number; stampUs: number };
function play(sent: Sent[], frames: number) {
  const timeline = createLiveTimeline(rate),
    left = new Float64Array(frames),
    right = new Float64Array(frames),
    stats = noStats(),
    queue = sent.map((chunk, i) => ({
      ...chunk,
      arrival: Math.max(...sent.slice(0, i + 1).map(({ arrival }) => arrival)),
    }));
  for (let frame = 0; frame < frames; frame += quantum) {
    while (queue.length && present(queue[0]).arrival <= frame) {
      const { index, frame: due, stampUs } = present(queue.shift()),
        samples = Float32Array.from(
          { length: chunkFrames },
          (_, i) => index * chunkFrames + i
        );
      timeline.push({ frame: due, stampUs, channels: [samples] }, frame);
    }
    const output = [
      left.subarray(frame, frame + quantum),
      right.subarray(frame, frame + quantum),
    ];
    // oxlint-disable-next-line typescript/consistent-type-assertions -- The browser hands over Float32Arrays. These are finer, as their rounding would count as a jump here.
    timeline.render(frame, output as unknown as Float32Array[]);
    addStats(stats, timeline.takeStats());
  }
  return { left, right, stats };
}
const startFrame = 9_600;
const chunkUs = (chunkFrames / rate) * 1e6;
const steady = (
  count: number,
  later?: { from: number; us: number },
  frameOf = (stampUs: number) => startFrame + (stampUs / 1e6) * rate
) =>
  Array.from({ length: count }, (_, index) => {
    const stampUs =
        index * chunkUs + (later && index >= later.from ? later.us : 0),
      frame = frameOf(stampUs);
    return { index, stampUs, frame, arrival: frame - rate / 10 };
  });

test("each sample is heard at its own frame, on every channel", () => {
  const { left, right, stats } = play(
    steady(400),
    startFrame + 400 * chunkFrames
  );
  expect(left.subarray(0, startFrame).every((sample) => sample === 0)).toBe(
    true
  );
  for (let frame = startFrame + smoothed; frame < left.length; frame++)
    expect(left[frame]).toBe(frame - startFrame);
  expect(right).toEqual(left);
  expect(stats).toMatchObject({
    chunks: 400,
    lost: 0,
    skipped: 0,
    filled: 0,
    corrections: 0,
  });
  expect(stats.slack).toBeGreaterThanOrEqual(rate / 10 - quantum);
});

test("a chunk that comes late is lost and its passed samples skipped, and the timeline stays where it was", () => {
  const sent = steady(400);
  present(sent[50]).arrival = present(sent[50]).frame + 1;
  const { left, stats } = play(sent, startFrame + 400 * chunkFrames);
  const late = present(sent[50]).frame,
    passed = Math.ceil(late / quantum) * quantum - late;
  expect(stats).toMatchObject({
    chunks: 400,
    lost: 1,
    skipped: passed,
    filled: passed,
  });
  expect(stats.slack).toBe(-passed);
  for (let frame = late + passed + smoothed; frame < left.length; frame++)
    expect(left[frame]).toBe(frame - startFrame);
});

test("a chunk that comes in time after the sound before it ran dry is lost too, not a chunk Core never sent", () => {
  const early = steady(200, { from: 40, us: chunkUs });
  present(early[50]).arrival = present(early[50]).frame - 120;
  const dry = play(early, startFrame + 210 * chunkFrames).stats;
  expect(dry).toMatchObject({ lost: 1, skipped: 0 });
  expect(dry.slack).toBeGreaterThanOrEqual(0);
  const gap = steady(200).filter((chunk) => chunk.index !== 50);
  const { stats } = play(gap, startFrame + 210 * chunkFrames);
  expect(stats).toMatchObject({ lost: 0, skipped: 0, corrections: 1 });
});

// oxlint-disable-next-line avoid/no-test-timeout-or-unreasoned-skip -- It calculates a minute of sound, and on a busy computer Bun's five seconds weren't enough for that (#1120).
test("a late step and a drifting clock are slewed within 0.3 %, never jumped", () => {
  const seconds = 60,
    count = (seconds * rate) / chunkFrames;
  const frameOf = (stampUs: number) =>
    startFrame + (stampUs / 1e6) * rate * (1 - 1e-4);
  const sent = steady(count, { from: 1000, us: 10_000 }, frameOf),
    due = (index: number) => present(sent[index]).frame;
  const { left, stats } = play(sent, Math.floor(due(count - 1)));
  expect(stats).toMatchObject({ lost: 0, skipped: 0, filled: 0 });
  let fastest = 1,
    slowest = 1;
  for (let frame = startFrame + smoothed + 1; frame < left.length; frame++) {
    const step = present(left[frame]) - present(left[frame - 1]);
    fastest = Math.max(fastest, step);
    slowest = Math.min(slowest, step);
  }
  expect(fastest).toBeLessThanOrEqual(1.006);
  expect(slowest).toBeGreaterThanOrEqual(0.994);
  const settled = Math.ceil(due(1000) + 5 * rate);
  for (let frame = settled; frame < left.length; frame += 4_800) {
    const index = Math.floor(present(left[frame]) / chunkFrames),
      offset = present(left[frame]) - index * chunkFrames,
      wanted = due(index) + offset;
    expect(Math.abs(wanted - frame)).toBeLessThanOrEqual(rate / 1000 + 1);
  }
}, 30_000);

test("a clock that moved by more than a slew can take back is placed again, without counting loss", () => {
  const sent = steady(300).map((chunk) =>
    chunk.index >= 100 ? { ...chunk, frame: chunk.frame + rate } : chunk
  );
  const { left, stats } = play(sent, present(sent[299]).frame + chunkFrames);
  expect(stats).toMatchObject({ lost: 0, skipped: 0 });
  const replaced = present(sent[100]).frame;
  expect(left[replaced - 1]).toBe(0);
  expect(left[replaced + smoothed]).toBe(100 * chunkFrames + smoothed);
});

test("the feed's Worker maps an instant to the frame the page's clock puts it at, however far apart their clocks read", () => {
  const apartMs = 1234.5678 - 5000,
    page = pageClock();
  for (const [pageMs, delayMs] of [
    [100, 2],
    [120, 0.3],
    [140, 1.1],
  ] as const)
    page.saw(pageMs, pageMs - apartMs + delayMs);
  const clock = { offset: 2.5, sampleRate: rate };
  expect(page.pageMs(5000 - apartMs)).toBeCloseTo(5000 - 0.3, 6);
  expect(contextFrame(clock, 5000)).toBeCloseTo((2.5 + 5) * rate, 6);
});

const sharedRing = () => {
  Object.defineProperty(globalThis, "crossOriginIsolated", {
    configurable: true,
    value: true,
  });
  const ring = present(createLiveRing());
  Reflect.deleteProperty(globalThis, "crossOriginIsolated");
  return ring;
};

test("Live that stood still for longer than the shared ring holds goes on with the newest sound", () => {
  const ring = sharedRing(),
    write = liveRingWriter(ring),
    hider = createLiveHider(),
    reader = liveRingReader(ring, hider),
    length = 240,
    output = [new Float32Array(length), new Float32Array(length)];
  let now = 0;
  const plays = (chunks: number, isTaken: boolean) => {
    for (let i = 0; i < chunks; i++) {
      const channels = [new Float32Array(length).fill(0.5)];
      write({
        type: "chunk",
        chunk: { frame: now, stampUs: 0, channels },
        offset: 0,
      });
      now += length;
      if (!isTaken) continue;
      reader.take(now);
      hider.render(now, output);
    }
  };
  plays(400, true);
  const usual = hider.delay(now);
  plays(2000, false);
  plays(1000, true);
  expect(hider.delay(now) - usual).toBeWithin(-96, 96);
  expect(present(output[0]).every((sample) => sample === 0.5)).toBe(true);
});

const other = () => Bun.sleep(1);
test("a page whose chunks come faster than it takes them still gets to do other work, and takes them all", async () => {
  const ring = sharedRing(),
    write = liveRingWriter(ring);
  let takes = 0;
  const end = onLiveRing(ring, () => {
    if (++takes > 1000) return;
    write({
      type: "chunk",
      chunk: {
        frame: takes * 120,
        stampUs: 0,
        channels: [new Float32Array(120)],
      },
      offset: 0,
    });
  });
  await other();
  expect(takes).toBeLessThan(1000);
  while (takes < 5) await other();
  end();
});

test("a page that fails at one chunk takes the next, until it ends", async () => {
  const ring = sharedRing(),
    write = liveRingWriter(ring),
    failed = spyOn(globalThis, "reportError").mockImplementation(() => {});
  let takes = 0;
  const end = onLiveRing(ring, () => {
      if (++takes === 1) throw new Error("once");
    }),
    told = async () => {
      write({ type: "reset", epoch: takes });
      await Bun.sleep(5);
    };
  try {
    await told();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(takes).toBe(2);
    end();
    await told();
    expect(takes).toBe(2);
  } finally {
    failed.mockRestore();
  }
});

test("sound the worklet got seconds before follows a clock that moved since, in messages and in the shared ring", async () => {
  type Port = {
    onmessage?: (event: { data: unknown }) => void;
    postMessage(): void;
  };
  type Processor = {
    port: Port;
    process(inputs: [], outputs: Float32Array[][]): boolean;
  };
  let Worklet!: new () => Processor;
  const scope = {
    sampleRate: rate,
    currentFrame: 1000,
    AudioWorkletProcessor: class {
      port = {};
    },
    registerProcessor: (_name: string, processor: new () => Processor) =>
      (Worklet = processor),
  };
  Object.assign(globalThis, scope);
  try {
    await import("../src/client/session/live-worklet");
    for (const ring of [undefined, sharedRing()]) {
      scope.currentFrame = 1000;
      const worklet = new Worklet(),
        feed: Port = { postMessage() {} },
        write = ring && liveRingWriter(ring),
        output = [new Float32Array(quantum), new Float32Array(quantum)];
      present(worklet.port.onmessage)({ data: { port: feed, ring } });
      const send = (frame: number, offset: number) => {
        const channels = [
            Float32Array.from({ length: 2880 }, (_, i) => frame + i),
          ],
          chunk = { frame, stampUs: (frame / rate) * 1e6, channels };
        const message = { type: "chunk", chunk, offset } as const;
        if (write) write(message);
        else present(feed.onmessage)({ data: message });
      };
      const sounds = (frames: number) => {
        const end = scope.currentFrame + frames;
        for (; scope.currentFrame < end; scope.currentFrame += quantum) {
          Object.assign(globalThis, { currentFrame: scope.currentFrame });
          worklet.process([], [output]);
        }
      };
      for (let frame = 0; frame < 2 * rate; frame += 2880) send(frame, 1000);
      sounds(4800);
      expect(present(output[0])[0]).toBe(scope.currentFrame - quantum - 1000);
      send(2 * rate, 1480);
      const from = present(present(output[0])[0]);
      sounds(rate);
      expect(rate - (present(present(output[0])[0]) - from)).toBeWithin(
        130,
        160
      );
    }
  } finally {
    for (const name of Object.keys(scope))
      Reflect.deleteProperty(globalThis, name);
  }
});

const openRing = () => {
  const ring = sharedRing(),
    timeline = createLiveTimeline(rate),
    write = liveRingWriter(ring);
  return {
    timeline,
    reader: liveRingReader(ring, timeline),
    reset: (epoch: number) => write({ type: "reset", epoch }),
    send: (
      frame: number,
      frames: number,
      offset = 0,
      channels?: Float32Array[]
    ) =>
      write({
        type: "chunk",
        offset,
        chunk: {
          frame,
          stampUs: (frame / rate) * 1e6,
          channels:
            channels ??
            [0, 0.5].map((side) =>
              Float32Array.from({ length: frames }, (_, i) => frame + i + side)
            ),
        },
      }),
    wrong: (frame: number, count: number) => {
      const output = [new Float32Array(count), new Float32Array(count)];
      timeline.render(frame, output);
      return Array.from({ length: count }, (_, i) => frame + i).filter(
        (at, i) =>
          at >= smoothed &&
          (present(output[0])[i] !== at || present(output[1])[i] !== at + 0.5)
      );
    },
  };
};

test("sound through the shared ring plays as it was sent, in arrays it uses again", () => {
  const { timeline, reader, send, wrong } = openRing(),
    arrays = new Set<unknown>(),
    push = timeline.push;
  spyOn(timeline, "push").mockImplementation((chunk, next) => {
    arrays.add(chunk.channels);
    push(chunk, next);
  });
  const lengths = [128, 128, 384, 256, 1000];
  let sent = 0,
    played = 0,
    settled = 0;
  const bad: number[] = [];
  for (let k = 0; k < 3000; k++) {
    const frames = present(lengths[k % lengths.length]);
    expect(send(sent, frames)).toBe(true);
    sent += frames;
    reader.take(played);
    if (k) {
      bad.push(...wrong(played, present(lengths[(k - 1) % lengths.length])));
      played += present(lengths[(k - 1) % lengths.length]);
    }
    if (k === 300) settled = arrays.size;
  }
  expect(bad).toEqual([]);
  expect(timeline.takeStats()).toMatchObject({ chunks: 3000, lost: 0 });
  expect(arrays.size).toBe(settled);
});

test("a full ring takes a reset at once, and a chunk whole or not at all", () => {
  const { timeline, reader, reset, send, wrong } = openRing();
  send(0, 128);
  reader.take(0);
  for (let k = 1; k < 1024; k++) send(k * 128, 128);
  expect(send(1024 * 128, 480)).toBe(false);
  expect(send(1024 * 128, 128)).toBe(true);
  expect(send(1025 * 128, 128)).toBe(false);
  expect(send(1025 * 128, 0)).toBe(true);
  expect(timeline.length).toBe(1);
  reset(7);
  reader.take(0);
  expect(reader.epoch).toBe(7);
  expect(timeline.length).toBe(0);
  expect(send(0, 480)).toBe(true);
  reader.take(0);
  expect(wrong(0, 480)).toEqual([]);
});

test("sound from the shared ring keeps the chunk it just left while it still reads between it and the next", () => {
  const length = 1925,
    sound = (chunk: number) => [
      Float32Array.from({ length }, (_, i) =>
        Math.sin(2 * Math.PI * (chunk * length + i) * 0.13)
      ),
    ];
  const { timeline, reader, send } = openRing(),
    direct = createLiveTimeline(rate);
  const heard = [timeline, direct].map((own) => {
    const out: number[] = [],
      give = (chunk: number, now: number) => {
        const [frame, channels] = [chunk * length, sound(chunk)];
        if (own === timeline) send(frame, length, 0, channels);
        else own.push({ frame, stampUs: (frame / rate) * 1e6, channels }, now);
      };
    give(0, 0);
    give(1, 0);
    for (let now = 0; now < 3000; now += quantum) {
      if (now === 15 * quantum) give(2, now);
      if (own === timeline) reader.take(now);
      const output = [new Float32Array(quantum), new Float32Array(quantum)];
      own.render(now ? now + 100 : 0, output);
      out.push(...present(output[0]));
    }
    return out;
  });
  expect(heard[0]).toEqual(present(heard[1]));
});
