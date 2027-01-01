import type { LiveTimeline } from "@avoid.quest/media/sync";
import type { WorkletMessage } from "./live-feed";

// Chunks from the feed's Worker to the AudioWorklet, or to the page where that starts Live's sound itself, through
// memory both share. A message per chunk leaves garbage on the audio thread, and collecting it takes longer than a
// 128-frame callback has: a gap every half minute. A phone's page it holds up. Here nothing is thrown away: each chunk is
// copied into arrays that are used again. Only cross-origin isolated pages may share memory (server/frontend.ts);
// elsewhere, as in Safari, chunks stay messages.

// The ring is made of blocks. A chunk takes as many as its sound fills, one after another; most of Couch's
// are 120 (PCM) or 240 frames (Opus) long.
const blockFrames = 256;
// The worklet takes what arrived at each callback. This many is 2.5 s of a native input's PCM, more than a network
// stall that ends in one burst, and 5 s of most other sound, more than a group's room gets at once (live-feed.ts).
// What comes to a page that stands still for longer isn't kept: it first plays a few ms of the oldest there is.
const blocks = 1024;
const frames = blocks * blockFrames;
const channels = 2;
// What a chunk's first block tells: its stream's epoch, its frame, stamp and length, and the clock's offset.
const fields = 5;

export type LiveRing = {
  // How many blocks were written and how many were read, which only grow and wrap as 32-bit integers,
  // the epoch of the stream that plays now, and how often any of that was told.
  state: Int32Array;
  heads: Float64Array;
  // Every frame of one side, then of the other.
  samples: Float32Array;
};

const shared = (values: number, bytes: number) => new SharedArrayBuffer(values * bytes);
export const createLiveRing = (): LiveRing | undefined =>
  globalThis.crossOriginIsolated
    ? {
        state: new Int32Array(shared(4, Int32Array.BYTES_PER_ELEMENT)),
        heads: new Float64Array(shared(blocks * fields, Float64Array.BYTES_PER_ELEMENT)),
        samples: new Float32Array(shared(frames * channels, Float32Array.BYTES_PER_ELEMENT)),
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

// The feed's end: takes the messages its port would have sent. False when the ring has no room for the
// chunk, as the worklet stopped: it isn't sent.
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
    // No sound takes no block, and its head would replace another chunk's.
    if (!length) return true;
    if (((count - Atomics.load(state, taken)) | 0) + blocksOf(length) > blocks) return false;
    heads.set([epoch, frame, stampUs, length, message.offset], headOf(count));
    for (let c = 0; c < channels; c++) {
      const from = sound[c] ?? sound[0]!;
      for (let i = 0; i < length; i++) samples[sampleOf(count, c, i)] = from[i]!;
    }
    Atomics.store(state, written, count + blocksOf(length));
    tell();
    return true;
  };
}

// For a page, which no callback asks for sound: takes what was told, all at once, until it's ended.
export function onLiveRing({ state }: LiveRing, take: () => void) {
  let hasEnded = false;
  void (async () => {
    while (!hasEnded) {
      const count = Atomics.load(state, told);
      try {
        take();
      } catch (error) {
        // The next chunk may play.
        reportError(error);
      }
      // Told of more meanwhile, it waits for the next or 1 ms: else a page that takes longer than its chunks are apart would
      // do nothing but this, not even close.
      const now = Atomics.load(state, told);
      await Atomics.waitAsync(state, told, now, now === count ? Infinity : 1).value;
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
  // Its arrays for each length it held: chunks of one stream differ in length, and new arrays would be
  // garbage.
  byLength: Map<number, Float32Array[]>;
};

// The worklet's end: moves what arrived since its last callback into its timeline, which renders the context's
// `frame` next, and tells the epoch of the stream it plays and the clock's offset.
export function liveRingReader(
  { state, heads, samples }: LiveRing,
  timeline: Pick<LiveTimeline, "length" | "push" | "reset">,
) {
  // Fields, not a new object for each callback.
  const reader = { epoch: 0, offset: 0, take };
  // The timeline plays its chunks in order and holds the last ones pushed, and between two samples it still reads the
  // chunk before those: the slot after them is the one it let go of first.
  const slots: Slot[] = [];
  let next = 0;
  const free = (length: number) => {
    if (timeline.length + 1 >= slots.length)
      slots.splice(next, 0, { frame: 0, stampUs: 0, channels: [], byLength: new Map() });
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
    // The chunks first: the epoch read after them is theirs or a later one.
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
      // Not sound from before a reset.
      if (heads[head] === reader.epoch) push(count, length, frame);
      count = (count + blocksOf(length)) | 0;
    }
    Atomics.store(state, taken, count);
  }
  return reader;
}
