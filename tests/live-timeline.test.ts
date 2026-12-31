import { createLiveHider } from "../src/client/session/live-hider";
import {
  createLiveRing,
  liveRingReader,
  liveRingWriter,
  onLiveRing,
} from "../src/client/session/live-ring";
import { expect, spyOn, test } from "bun:test";
import {
  createLiveTimeline,
  addStats,
  contextFrame,
  noStats,
  pageClock,
} from "@avoid.quest/media/sync";

const rate = 48_000;
const chunkFrames = 240;
const quantum = 128;
// Where sound starts, stops or jumps the timeline smooths it for up to 5 ms: tests look at the sound after that.
const smoothed = 240;
// Each sample's value is its place in the stream, so the output shows which sample played when. The
// output keeps what the timeline computes exactly: a 32-bit float can't tell 1.003 from 1 there.
type Sent = { index: number; frame: number; arrival: number; stampUs: number };
// Core's stream: chunk `index` holds samples index × 240 on, stamped `stampUs`, is due at `frame` and
// reaches the worklet before the render quantum at `arrival` (messages run between quanta), and
// never before the one sent before it (one connection).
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
    while (queue.length && queue[0]!.arrival <= frame) {
      const { index, frame: due, stampUs } = queue.shift()!,
        samples = Float32Array.from({ length: chunkFrames }, (_, i) => index * chunkFrames + i);
      timeline.push({ frame: due, stampUs, channels: [samples] }, frame);
    }
    const output = [left.subarray(frame, frame + quantum), right.subarray(frame, frame + quantum)];
    timeline.render(frame, output as unknown as Float32Array[]);
    addStats(stats, timeline.takeStats());
  }
  return { left, right, stats };
}
const startFrame = 9_600;
const chunkUs = (chunkFrames / rate) * 1e6;
// A stream whose chunk i is stamped and due 5 ms after the one before, and arrives 100 ms ahead.
// `later`: from that chunk on, Core stamps this much later (µs), and the chunks are due that much later.
const steady = (
  count: number,
  later?: { from: number; us: number },
  frameOf = (stampUs: number) => startFrame + (stampUs / 1e6) * rate,
) =>
  Array.from({ length: count }, (_, index) => {
    const stampUs = index * chunkUs + (later && index >= later.from ? later.us : 0),
      frame = frameOf(stampUs);
    return { index, stampUs, frame, arrival: frame - rate / 10 };
  });

test("each sample is heard at its own frame, on every channel", () => {
  const { left, right, stats } = play(steady(400), startFrame + 400 * chunkFrames);
  expect(left.subarray(0, startFrame).every((sample) => sample === 0)).toBe(true);
  for (let frame = startFrame + smoothed; frame < left.length; frame++)
    expect(left[frame]).toBe(frame - startFrame);
  expect(right).toEqual(left);
  expect(stats).toMatchObject({ chunks: 400, lost: 0, skipped: 0, filled: 0, corrections: 0 });
  expect(stats.slack).toBeGreaterThanOrEqual(rate / 10 - quantum);
});

test("a chunk that comes late is lost and its passed samples skipped, and the timeline stays where it was", () => {
  const sent = steady(400);
  // Chunk 50 comes after it was due (at the next render quantum), once the one before it ran out.
  sent[50]!.arrival = sent[50]!.frame + 1;
  const { left, stats } = play(sent, startFrame + 400 * chunkFrames);
  const late = sent[50]!.frame,
    passed = Math.ceil(late / quantum) * quantum - late;
  expect(stats).toMatchObject({ chunks: 400, lost: 1, skipped: passed, filled: passed });
  // How late it came: what a step must add for it to come in time.
  expect(stats.slack).toBe(-passed);
  for (let frame = late + passed + smoothed; frame < left.length; frame++)
    expect(left[frame]).toBe(frame - startFrame);
});

test("a chunk that comes in time after the sound before it ran dry is lost too, not a chunk Core never sent", () => {
  // The listener plays 5 ms early (a step it is slewing to): the sound before chunk 50 runs out
  // before chunk 50 arrives, though chunk 50 is still ahead of its own frame.
  const early = steady(200, { from: 40, us: chunkUs });
  early[50]!.arrival = early[50]!.frame - 120;
  const dry = play(early, startFrame + 210 * chunkFrames).stats;
  expect(dry).toMatchObject({ lost: 1, skipped: 0 });
  // Nothing came late: no lateness to size a step by.
  expect(dry.slack).toBeGreaterThanOrEqual(0);
  // Core never sent chunk 50: the sound goes on with chunk 51 and slews back to its frames, as
  // through a step.
  const gap = steady(200).filter((chunk) => chunk.index !== 50);
  const { stats } = play(gap, startFrame + 210 * chunkFrames);
  expect(stats).toMatchObject({ lost: 0, skipped: 0, corrections: 1 });
});

test("a late step and a drifting clock are slewed within 0.3 %, never jumped", () => {
  const seconds = 60,
    count = (seconds * rate) / chunkFrames;
  // The device's clock runs 100 ppm slow against Core's; Core stamps 10 ms later from chunk 1000 on.
  const frameOf = (stampUs: number) => startFrame + (stampUs / 1e6) * rate * (1 - 1e-4);
  const sent = steady(count, { from: 1000, us: 10_000 }, frameOf),
    due = (index: number) => sent[index]!.frame;
  const { left, stats } = play(sent, Math.floor(due(count - 1)));
  expect(stats).toMatchObject({ lost: 0, skipped: 0, filled: 0 });
  let fastest = 1,
    slowest = 1;
  for (let frame = startFrame + smoothed + 1; frame < left.length; frame++) {
    const step = left[frame]! - left[frame - 1]!;
    fastest = Math.max(fastest, step);
    slowest = Math.min(slowest, step);
  }
  // Ending a correction moves the timeline by under 0.3 % of a sample once.
  expect(fastest).toBeLessThanOrEqual(1.006);
  expect(slowest).toBeGreaterThanOrEqual(0.994);
  // Within a millisecond of its frames once it has slewed the step (5 s after it).
  const settled = Math.ceil(due(1000) + 5 * rate);
  for (let frame = settled; frame < left.length; frame += 4_800) {
    const index = Math.floor(left[frame]! / chunkFrames),
      offset = left[frame]! - index * chunkFrames,
      wanted = due(index) + offset;
    expect(Math.abs(wanted - frame)).toBeLessThanOrEqual(rate / 1000 + 1);
  }
  // It needs half of Bun's five seconds on a free processor.
}, 30_000);

test("a clock that moved by more than a slew can take back is placed again, without counting loss", () => {
  // The device's output changed: the same stamps are due a second later from chunk 100 on.
  const sent = steady(300).map((chunk) =>
    chunk.index >= 100 ? { ...chunk, frame: chunk.frame + rate } : chunk,
  );
  const { left, stats } = play(sent, sent[299]!.frame + chunkFrames);
  expect(stats).toMatchObject({ lost: 0, skipped: 0 });
  const replaced = sent[100]!.frame;
  expect(left[replaced - 1]).toBe(0);
  expect(left[replaced + smoothed]).toBe(100 * chunkFrames + smoothed);
});

test("the feed's Worker maps an instant to the frame the page's clock puts it at, however far apart their clocks read", () => {
  // The Worker started 1234.5678 ms after the page; a sleep moved the wall clock 5 s in between, so
  // their time origins don't tell. Messages take 0.3 to 2 ms to arrive.
  const apartMs = 1234.5678 - 5000,
    page = pageClock();
  for (const [pageMs, delayMs] of [
    [100, 2],
    [120, 0.3],
    [140, 1.1],
  ] as const)
    page.saw(pageMs, pageMs - apartMs + delayMs);
  const clock = { offset: 2.5, sampleRate: rate };
  // An instant the Worker reads at 5000 − apart is 5000 on the page, to the quickest message's delay.
  expect(page.pageMs(5000 - apartMs)).toBeCloseTo(5000 - 0.3, 6);
  expect(contextFrame(clock, 5000)).toBeCloseTo((2.5 + 5) * rate, 6);
});

// Only pages that may share memory get a ring.
const sharedRing = () => {
  Object.defineProperty(globalThis, "crossOriginIsolated", { configurable: true, value: true });
  const ring = createLiveRing()!;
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
      write({ type: "chunk", chunk: { frame: now, stampUs: 0, channels }, offset: 0 });
      now += length;
      if (!isTaken) continue;
      reader.take(now);
      hider.render(now, output);
    }
  };
  plays(400, true);
  const usual = hider.delay(now);
  // 10 s, twice what it holds.
  plays(2000, false);
  // As after any stop it plays a little faster until it's back.
  plays(1000, true);
  expect(hider.delay(now) - usual).toBeWithin(-96, 96);
  expect(output[0]!.every((sample) => sample === 0.5)).toBe(true);
});

test("a page whose chunks come faster than it takes them still gets to do other work, and takes them all", async () => {
  const ring = sharedRing(),
    write = liveRingWriter(ring);
  let takes = 0;
  const end = onLiveRing(ring, () => {
    if (++takes > 1000) return;
    write({
      type: "chunk",
      chunk: { frame: takes * 120, stampUs: 0, channels: [new Float32Array(120)] },
      offset: 0,
    });
  });
  const other = () => new Promise((resolve) => setTimeout(resolve, 1));
  await other();
  expect(takes).toBeLessThan(1000);
  // Nothing tells it of what came while it took the last.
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
      await new Promise((resolve) => setTimeout(resolve, 5));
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
  type Port = { onmessage?: (event: { data: unknown }) => void; postMessage(): void };
  type Processor = { port: Port; process(inputs: [], outputs: Float32Array[][]): boolean };
  let Worklet!: new () => Processor;
  // The audio thread's own globals.
  const scope = {
    sampleRate: rate,
    currentFrame: 1000,
    AudioWorkletProcessor: class {
      port = {};
    },
    registerProcessor: (_name: string, processor: new () => Processor) => (Worklet = processor),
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
      worklet.port.onmessage!({ data: { port: feed, ring } });
      // Each sample tells its frame, and `offset` how many the context is ahead of the synced clock.
      const send = (frame: number, offset: number) => {
        const channels = [Float32Array.from({ length: 2880 }, (_, i) => frame + i)],
          chunk = { frame, stampUs: (frame / rate) * 1e6, channels };
        const message = { type: "chunk", chunk, offset } as const;
        if (write) write(message);
        else feed.onmessage!({ data: message });
      };
      const play = (frames: number) => {
        const end = scope.currentFrame + frames;
        for (; scope.currentFrame < end; scope.currentFrame += quantum) {
          Object.assign(globalThis, { currentFrame: scope.currentFrame });
          worklet.process([], [output]);
        }
      };
      for (let frame = 0; frame < 2 * rate; frame += 2880) send(frame, 1000);
      play(4800);
      expect(output[0]![0]).toBe(scope.currentFrame - quantum - 1000);
      // The output lost a buffer: what's heard now is 480 frames behind. One new chunk tells it.
      send(2 * rate, 1480);
      const from = output[0]![0]!;
      play(rate);
      // It plays 0.3 % slower at once, not once the new chunk's turn comes.
      expect(rate - (output[0]![0]! - from)).toBeWithin(130, 160);
    }
  } finally {
    for (const name of Object.keys(scope)) Reflect.deleteProperty(globalThis, name);
  }
});

// A shared ring from its two ends. Each sample tells its frame, half a unit higher on the right.
const openRing = () => {
  const ring = sharedRing(),
    timeline = createLiveTimeline(rate),
    write = liveRingWriter(ring);
  return {
    timeline,
    reader: liveRingReader(ring, timeline),
    reset: (epoch: number) => write({ type: "reset", epoch }),
    send: (frame: number, frames: number, offset = 0, channels?: Float32Array[]) =>
      write({
        type: "chunk",
        offset,
        chunk: {
          frame,
          stampUs: (frame / rate) * 1e6,
          channels:
            channels ??
            [0, 0.5].map((side) =>
              Float32Array.from({ length: frames }, (_, i) => frame + i + side),
            ),
        },
      }),
    // The frames of `count` from `frame` on that don't play as sent, once the first sound is smoothed.
    wrong: (frame: number, count: number) => {
      const output = [new Float32Array(count), new Float32Array(count)];
      timeline.render(frame, output);
      return Array.from({ length: count }, (_, i) => frame + i).filter(
        (at, i) => at >= smoothed && (output[0]![i] !== at || output[1]![i] !== at + 0.5),
      );
    },
  };
};

test("sound through the shared ring plays as it was sent, in arrays it uses again", () => {
  const { timeline, reader, send, wrong } = openRing(),
    arrays = new Set<unknown>(),
    push = timeline.push;
  timeline.push = (chunk, next) => {
    arrays.add(chunk.channels);
    push(chunk, next);
  };
  // A busy Core joins blocks, and a long chunk takes several of the ring's 1024 blocks: 3000 chunks go round it.
  const lengths = [128, 128, 384, 256, 1000];
  let sent = 0,
    played = 0,
    settled = 0;
  const bad: number[] = [];
  for (let k = 0; k < 3000; k++) {
    const frames = lengths[k % lengths.length]!;
    expect(send(sent, frames)).toBe(true);
    sent += frames;
    reader.take(played);
    // One chunk stays queued, as it does while sound plays.
    if (k) {
      bad.push(...wrong(played, lengths[(k - 1) % lengths.length]!));
      played += lengths[(k - 1) % lengths.length]!;
    }
    if (k === 300) settled = arrays.size;
  }
  expect(bad).toEqual([]);
  // Core's chunks, however many blocks each took.
  expect(timeline.takeStats()).toMatchObject({ chunks: 3000, lost: 0 });
  expect(arrays.size).toBe(settled);
});

test("a full ring takes a reset at once, and a chunk whole or not at all", () => {
  const { timeline, reader, reset, send, wrong } = openRing();
  send(0, 128);
  reader.take(0);
  // The worklet stopped with that chunk queued: 1023 of the ring's 1024 blocks fill up, and a chunk that needs two
  // has no room.
  for (let k = 1; k < 1024; k++) send(k * 128, 128);
  expect(send(1024 * 128, 480)).toBe(false);
  expect(send(1024 * 128, 128)).toBe(true);
  expect(send(1025 * 128, 128)).toBe(false);
  // No sound at all fits any ring.
  expect(send(1025 * 128, 0)).toBe(true);
  expect(timeline.length).toBe(1);
  reset(7);
  // It runs again: nothing from before the reset plays, and what's sent after it does.
  reader.take(0);
  expect(reader.epoch).toBe(7);
  expect(timeline.length).toBe(0);
  expect(send(0, 480)).toBe(true);
  reader.take(0);
  expect(wrong(0, 480)).toEqual([]);
});

test("sound from the shared ring keeps the chunk it just left while it still reads between it and the next", () => {
  // It plays 0.3 % faster from its second callback on, so its sixteenth begins between the first chunk's last sample
  // and the second one's first. That's when the third arrives, in an array it uses again.
  const length = 1925,
    sound = (chunk: number) => [
      Float32Array.from({ length }, (_, i) => Math.sin(2 * Math.PI * (chunk * length + i) * 0.13)),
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
      out.push(...output[0]!);
    }
    return out;
  });
  expect(heard[0]).toEqual(heard[1]!);
});
