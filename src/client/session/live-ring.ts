/* oxlint-disable typescript/no-non-null-assertion -- It runs for all the sound that plays, and a check in place of each `!` would cost time there. */
import type { LiveTimeline } from "@avoid.quest/media/sync";

import type { WorkletMessage } from "./live-feed";

const blockFrames = 256;
const blocks = 1024;
const frames = blocks * blockFrames;
const channels = 2;
const fields = 5;

export type LiveRing = {
  state: Int32Array;
  heads: Float64Array;
  samples: Float32Array;
};

const shared = (values: number, bytes: number) =>
  new SharedArrayBuffer(values * bytes);
export const createLiveRing = (): LiveRing | undefined =>
  globalThis.crossOriginIsolated
    ? {
        state: new Int32Array(shared(4, Int32Array.BYTES_PER_ELEMENT)),
        heads: new Float64Array(
          shared(blocks * fields, Float64Array.BYTES_PER_ELEMENT)
        ),
        samples: new Float32Array(
          shared(frames * channels, Float32Array.BYTES_PER_ELEMENT)
        ),
      }
    : undefined;

const written = 0;
const taken = 1;
const playing = 2;
const told = 3;
const headOf = (count: number) => (count & (blocks - 1)) * fields;
const sampleOf = (count: number, channel: number, i: number) =>
  channel * frames + ((count * blockFrames + i) & (frames - 1));
const blocksOf = (length: number) => Math.ceil(length / blockFrames);

export function liveRingWriter({ state, heads, samples }: LiveRing) {
  let epoch = 0;
  const tell = () => {
    Atomics.add(state, told, 1);
    Atomics.notify(state, told);
  };
  return (message: WorkletMessage) => {
    if (message.type === "reset") {
      epoch = message.epoch;
      Atomics.store(state, playing, epoch);
      tell();
    }
    if (message.type !== "chunk") return true;
    const { frame, stampUs, channels: sound } = message.chunk,
      length = sound[0]?.length ?? 0,
      count = state[written]!;
    if (!length) return true;
    // oxlint-disable-next-line unicorn/prefer-math-trunc -- It wraps at 32 bits, as the numbers in the shared memory do.
    if (((count - Atomics.load(state, taken)) | 0) + blocksOf(length) > blocks)
      return false;
    heads.set([epoch, frame, stampUs, length, message.offset], headOf(count));
    for (let c = 0; c < channels; c++) {
      const from = sound[c] ?? sound[0]!;
      for (let i = 0; i < length; i++)
        samples[sampleOf(count, c, i)] = from[i]!;
    }
    Atomics.store(state, written, count + blocksOf(length));
    tell();
    return true;
  };
}

export function onLiveRing({ state }: LiveRing, take: () => void) {
  let hasEnded = false;
  void (async () => {
    while (!hasEnded) {
      const count = Atomics.load(state, told);
      try {
        take();
      } catch (error) {
        reportError(error);
      }
      const now = Atomics.load(state, told);
      // oxlint-disable-next-line no-await-in-loop -- It takes what is there, and then waits for more.
      await Atomics.waitAsync(state, told, now, now === count ? Infinity : 1)
        .value;
    }
  })();
  return () => {
    hasEnded = true;
    Atomics.notify(state, told);
  };
}

type Slot = {
  frame: number;
  stampUs: number;
  channels: Float32Array[];
  byLength: Map<number, Float32Array[]>;
};

export function liveRingReader(
  { state, heads, samples }: LiveRing,
  timeline: Pick<LiveTimeline, "length" | "push" | "reset">
) {
  const reader = { epoch: 0, offset: 0, take };
  const slots: Slot[] = [];
  let next = 0;
  const free = (length: number) => {
    if (timeline.length + 1 >= slots.length)
      slots.splice(next, 0, {
        frame: 0,
        stampUs: 0,
        channels: [],
        byLength: new Map(),
      });
    const slot = slots[next]!;
    next = (next + 1) % slots.length;
    let arrays = slot.byLength.get(length);
    if (!arrays) {
      arrays = Array.from({ length: channels }, () => new Float32Array(length));
      slot.byLength.set(length, arrays);
    }
    slot.channels = arrays;
    return slot;
  };
  const push = (count: number, length: number, frame: number) => {
    const head = headOf(count),
      slot = free(length);
    slot.frame = heads[head + 1]!;
    slot.stampUs = heads[head + 2]!;
    for (let c = 0; c < channels; c++) {
      const to = slot.channels[c]!;
      for (let i = 0; i < length; i++) to[i] = samples[sampleOf(count, c, i)]!;
    }
    reader.offset = heads[head + 4]!;
    timeline.push(slot, frame - reader.offset);
  };
  function take(frame: number) {
    const end = Atomics.load(state, written),
      current = Atomics.load(state, playing);
    if (current !== reader.epoch) {
      reader.epoch = current;
      timeline.reset();
    }
    let count = state[taken]!;
    while (count !== end) {
      const head = headOf(count),
        length = heads[head + 3]!;
      if (heads[head] === reader.epoch) push(count, length, frame);
      // oxlint-disable-next-line unicorn/prefer-math-trunc -- It wraps at 32 bits, as the numbers in the shared memory do.
      count = (count + blocksOf(length)) | 0;
    }
    Atomics.store(state, taken, count);
  }
  return reader;
}
