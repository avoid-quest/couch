import "./vite-url.fixture";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import {
  createLiveTimeline,
  noStats,
  pageClock,
  type LiveStats,
} from "@avoid.quest/media/sync";

import type {
  FromFeed,
  LiveFeed as Feed,
  ToFeed,
  WorkletMessage,
} from "../src/client/session/live-feed";
import type { OpusDecoder } from "../src/client/session/live-opus";
import { liveRingReader, type LiveRing } from "../src/client/session/live-ring";
import { sendspinVolume } from "../src/shared/volume";
import { encodeOpus, noteAt } from "./opus.fixture";
import { present, never, replaced, standIn } from "./values.fixture";

class FixtureCore {
  config!: { onStateChange(state: unknown): void };
  onStreamClear = (_fromUs?: number) => {};
  onSyncDelayChange = () => {};
  onVolumeUpdate = () => {};
  onAudioData = (_chunk: unknown) => {};
  timeSyncInfo = { synced: true };
  volume = 100;
  muted = false;
  currentFormat = { codec: "pcm", sample_rate: 48_000 };
  nowUs = 0;
  syncDelayMs = 0;
  connect() {
    return never<void>();
  }
  disconnect() {}
  decodes = 0;
  handleBinaryMessage(_data: ArrayBuffer) {
    this.decodes++;
  }
  runsSince: number | undefined;
  runFrom(nowUs: number) {
    this.nowUs = nowUs;
    this.runsSince = nowMs;
  }
  getCurrentServerTimeUs() {
    return this.runsSince === undefined
      ? this.nowUs
      : this.nowUs + (nowMs - this.runsSince) * 1000;
  }
  getSyncDelayMs() {
    return this.syncDelayMs;
  }
  setSyncDelay(ms: number) {
    this.syncDelayMs = ms;
    this.onSyncDelayChange();
  }
}
let cores: FixtureCore[] = [];
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- LiveCore extends the library's class, so a test can't hand in another.
void mock.module("@sendspin/sendspin-js", () => ({
  SendspinCore: class extends FixtureCore {
    constructor(config: FixtureCore["config"]) {
      super();
      this.config = config;
      cores.push(this);
    }
  },
}));
let opus: Promise<OpusDecoder> = never();
let liveOutput: ((open: boolean) => Promise<boolean>) | undefined;
const couchApp = {
  get liveOutput() {
    return liveOutput;
  },
};

let held: (() => void)[] | undefined;
class FixturePort {
  other!: FixturePort;
  onmessage = (_event: { data: unknown }) => {};
  postMessage(message: unknown, transfer: Transferable[] = []) {
    const data = structuredClone(message, { transfer });
    if (data === null && held) held.push(() => this.other.onmessage({ data }));
    else this.other.onmessage({ data });
  }
  close() {}
}
type WorkletPort = Omit<FixturePort, "onmessage"> & {
  onmessage: (event: { data: WorkletMessage }) => void;
};
class FixtureChannel {
  port1 = new FixturePort();
  port2 = new FixturePort();
  constructor() {
    this.port1.other = this.port2;
    this.port2.other = this.port1;
  }
}
let workers: FixtureWorker[] = [];
let unloadable = false;
class FixtureWorker {
  onmessage = (_event: { data: FromFeed }) => {};
  onerror = (_event: { message: string }) => {};
  feed: Feed | undefined;
  ring: LiveRing | undefined;
  constructor() {
    workers.push(this);
  }
  isEnded = false;
  terminate() {
    this.isEnded = true;
  }
  postMessage(message: ToFeed) {
    if (unloadable) return;
    if (message.type === "port") this.ring = message.ring;
    if (message.type === "start")
      this.feed = new LiveFeed(
        message.config,
        message.stored,
        message.pageMs,
        message.isLive,
        (data) => this.onmessage({ data }),
        () => opus
      );
    else if (message.type !== "ready") this.feed?.handle(message);
  }
}
class FixtureNode {
  epoch = 0;
  chunks = 0;
  frames: number[] = [];
  lengths: number[] = [];
  feed: WorkletPort | undefined;
  ring: LiveRing | undefined;
  port = {
    postMessage: ({ port, ring }: { port: WorkletPort; ring?: LiveRing }) => {
      this.feed = port;
      this.ring = ring;
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The fixture's port has this one listener, as Couch sets it.
      port.onmessage = ({ data: message }) => {
        if (message.type === "reset") {
          this.epoch = message.epoch;
          this.frames = [];
          this.lengths = [];
        } else if (message.type === "chunk") {
          this.chunks++;
          this.frames.push(message.chunk.frame + message.offset);
          this.lengths.push(present(message.chunk.channels[0]).length);
        }
      };
    },
  };
  constructor() {
    nodes.push(this);
  }
  connect() {}
  disconnect() {}
  report(stats: LiveStats) {
    present(this.feed).postMessage({ epoch: this.epoch, stats });
  }
}
let nodes: FixtureNode[] = [];
let gains: number[] = [];
let contexts: FixtureContext[] = [];
let loaded = () => {};
let loadFailed = (_error: Error) => {};
class FixtureContext {
  state = "running";
  now = () => nowMs;
  rendersAhead = 0.05;
  told = 0.05;
  get currentTime() {
    return 1 + this.rendersAhead + this.now() / 1000;
  }
  sampleRate = 48_000;
  baseLatency = 1024 / 48_000;
  destination = {};
  audioWorklet = {
    addModule: (address: string) => {
      expect(address).toEndWith("/live-worklet.ts");
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      loaded = resolve;
      loadFailed = reject;
      return promise;
    },
  };
  staysOpen = false;
  createGain() {
    return {
      connect: (node: object) => (this.staysOpen ||= node === this.analyser),
      gain: { setTargetAtTime: (value: number) => gains.push(value) },
    };
  }
  private analyser = {};
  createAnalyser() {
    return this.analyser;
  }
  private listeners: (() => void)[] = [];
  stateChanged = () => {
    for (const listener of this.listeners) listener();
  };
  addEventListener(_type: string, listener: () => void) {
    this.listeners.push(listener);
  }
  constructor() {
    contexts.push(this);
  }
  getOutputTimestamp() {
    return {
      contextTime: this.currentTime - this.told,
      performanceTime: this.now(),
    };
  }
  resume() {}
  close() {
    this.state = "closed";
    return Promise.resolve();
  }
}
const seers = new Set<() => void>();
const document = {
  hidden: false,
  visibilityState: "visible",
  addEventListener: (_type: string, listener: () => void) =>
    seers.add(listener),
  removeEventListener: (_type: string, listener: () => void) =>
    seers.delete(listener),
};
Object.assign(globalThis, {
  document,
  AudioContext: FixtureContext,
  AudioWorkletNode: FixtureNode,
  MessageChannel: FixtureChannel,
  Worker: FixtureWorker,
  window: { couchApp },
});
const { createFeedWorker, LiveFeed } =
  await import("../src/client/session/live-feed");
const { endReady, getReady, LivePlayer } =
  await import("../src/client/session/live-player");
const live = () => new LivePlayer({ minBufferMs: 0 }, true);
const flush = (core: FixtureCore) => core.onVolumeUpdate();
const readsMs = 150;

let nowMs = 0;
let timers: { run: () => void; everyMs: number; dueMs: number }[] = [];
let spies: { mockRestore(): void }[] = [];
const clocks: {
  setInterval: (run: () => void, everyMs: number) => unknown;
  clearInterval: (timer?: number) => void;
  setTimeout: (run: () => void) => unknown;
} = globalThis;
const passes = (ms: number) => {
  const endMs = nowMs + ms;
  for (;;) {
    const [next] = timers.toSorted((a, b) => a.dueMs - b.dueMs);
    if (!next || next.dueMs > endMs) break;
    nowMs = next.dueMs;
    next.dueMs += next.everyMs;
    next.run();
  }
  nowMs = endMs;
};
beforeEach(() => {
  nowMs = 1000;
  timers = [];
  const every = (run: () => void, everyMs: number) => {
    const timer = { run, everyMs, dueMs: nowMs + everyMs };
    timers.push(timer);
    return timer;
  };
  const clear = (timer: unknown) => {
    timers = timers.filter((other) => other !== timer);
  };
  spies = [
    spyOn(performance, "now").mockImplementation(() => nowMs),
    spyOn(clocks, "setInterval").mockImplementation(every),
    spyOn(clocks, "clearInterval").mockImplementation(clear),
  ];
});

afterEach(() => {
  for (const spy of spies) spy.mockRestore();
  cores = [];
  nodes = [];
  workers = [];
  gains = [];
  contexts = [];
});

test("a Worker whose script doesn't load tells its owner, and connecting fails", async () => {
  unloadable = true;
  const player = live();
  const stopped: Error[] = [];
  player.onStopped = (reason) => stopped.push(reason);
  const connecting = player.connect();
  present(workers[0]).onerror({ message: "Failed to fetch" });
  await expect(connecting).rejects.toThrow("Couch's player stopped.");
  expect(stopped).toHaveLength(1);
  player.destroy();
  unloadable = false;
});

test("a join takes the Worker that waits for it, a group doesn't, and one that fails or isn't needed ends", () => {
  getReady();
  getReady();
  expect(workers).toHaveLength(1);
  const ready = present(workers[0]);
  new LivePlayer({}, false).destroy();
  expect(ready.feed).toBeUndefined();
  live().destroy();
  expect(ready.feed).toBeDefined();
  getReady();
  const failed = present(workers.at(-1));
  failed.onerror({ message: "Out of memory" });
  expect(failed.isEnded).toBe(true);
  live().destroy();
  expect(failed.feed).toBeUndefined();
  expect(present(workers.at(-1)).feed).toBeDefined();
  getReady();
  endReady();
  expect(present(workers.at(-1)).isEnded).toBe(true);
  expect(ready.isEnded).toBe(false);
});

test("a Worker that waits loads the decoder, and tells the page where that fails", async () => {
  const told = mock((_error: unknown) => {}),
    failure = new Error("offline");
  using _report = replaced(globalThis, "reportError", told);
  createFeedWorker(
    () => {},
    () => {},
    () => Promise.reject(failure)
  )({ type: "ready", pageMs: 0 });
  await Bun.sleep(0);
  expect(told.mock.calls).toEqual([[failure]]);
});

test("a Worker turns Opus into sound with Couch's own decoder", async () => {
  const [, second] = await encodeOpus(2, noteAt),
    { loadOpusDecoder } = await import("../src/client/session/live-opus"),
    heard: Float32Array[] = [],
    port = standIn<MessagePort>({
      postMessage: (message: WorkletMessage) => {
        if (message.type === "chunk")
          heard.push(present(message.chunk.channels[0]));
      },
      close: () => {},
    });
  const handle = createFeedWorker(
    () => {},
    () => {}
  );
  handle({ type: "start", config: {}, stored: [], isLive: true, pageMs: 0 });
  handle({ type: "port", port, pageMs: 0 });
  await loadOpusDecoder();
  const core = present(cores[0]);
  core.currentFormat.codec = "opus";
  core.handleBinaryMessage(packet(200_000, second));
  handle({ type: "destroy", pageMs: 0 });
  expect(core.decodes).toBe(0);
  expect(heard).toHaveLength(1);
  expect(Math.max(...present(heard[0]))).toBeGreaterThan(0.1);
});

test("an error in a running Worker doesn't stop its player", () => {
  const player = live();
  const stopped: Error[] = [];
  player.onStopped = (reason) => stopped.push(reason);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  present(workers[0]).onerror({ message: "Uncaught TypeError" });
  logged.mockRestore();
  expect(stopped).toEqual([]);
  player.destroy();
});

test("a tap after a failed worklet load starts sound on the same Live player", async () => {
  const player = live();
  try {
    const first = player.unlock();
    loadFailed(new Error("Couldn't load the worklet"));
    await expect(first).rejects.toThrow("Couldn't load the worklet");
    const retry = player.unlock();
    loaded();
    await retry;
    passes(readsMs);
    present(cores[0]).onAudioData({
      serverTimeUs: 100_000,
      sampleRate: 48_000,
      samples: [new Float32Array(240), new Float32Array(240)],
    });
    expect(present(nodes[0]).chunks).toBe(1);
  } finally {
    player.destroy();
  }
});

const turn = () => Bun.sleep(1);
const linuxApp = () => {
  const app = {
    said: new Array<boolean | number>(),
    answer: (_stays: boolean) => {},
  };
  liveOutput = (open) => {
    app.said.push(open, contexts.length);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    if (open) app.answer = resolve;
    else resolve(false);
    return promise;
  };
  return Object.assign(app, {
    [Symbol.dispose]: () => (liveOutput = undefined),
  });
};

test.each([
  [
    "keeps the short output where it holds, also in silence",
    true,
    [["running", true]],
  ],
  [
    "opens another output where the short one doesn't hold",
    false,
    [
      ["closed", false],
      ["running", false],
    ],
  ],
])("Live in the Linux app %s", async (_, stays, outputs) => {
  using app = linuxApp();
  using _fades = spyOn(clocks, "setTimeout").mockImplementation((run) => run());
  const player = live();
  try {
    const unlocked = player.unlock();
    await turn();
    loaded();
    await unlocked;
    await turn();
    app.answer(stays);
    await turn();
    loaded();
    await turn();
    await player.unlock();
    expect(app.said).toEqual([false, 0, true, 1]);
    expect(contexts.map(({ state, staysOpen }) => [state, staysOpen])).toEqual(
      outputs
    );
  } finally {
    player.destroy();
  }
});

test("a room in the Linux app never asks for the short output", async () => {
  using app = linuxApp();
  const player = new LivePlayer({}, false);
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    expect(app.said).toEqual([]);
    expect(contexts.map(({ staysOpen }) => staysOpen)).toEqual([false]);
  } finally {
    player.destroy();
  }
});

test("Live that is left and joined again at once opens its output after the app saw the last one", async () => {
  using app = linuxApp();
  const [left, joined] = [live(), live()];
  try {
    void left.unlock();
    await turn();
    loaded();
    await turn();
    left.destroy();
    const unlocked = joined.unlock();
    await turn();
    expect(app.said).toEqual([false, 0, true, 1]);
    app.answer(true);
    await turn();
    loaded();
    await unlocked;
    await turn();
    expect(app.said).toEqual([false, 0, true, 1, false, 1, true, 2]);
    app.answer(true);
  } finally {
    joined.destroy();
  }
});

test("a Live player that ends while the Linux app prepares its output opens none", async () => {
  const output = Promise.withResolvers<boolean>(),
    ready = output.resolve;
  liveOutput = () => output.promise;
  const player = live(),
    unlocked = player.unlock();
  try {
    await turn();
    player.destroy();
    ready(true);
    await unlocked;
    expect(contexts).toHaveLength(0);
  } finally {
    liveOutput = undefined;
  }
});

test("the page says that it plays only while its Live player has a context", async () => {
  const session = { type: "auto" };
  Object.defineProperty(navigator, "audioSession", {
    configurable: true,
    value: session,
  });
  const player = live();
  try {
    const failing = player.unlock();
    expect(session.type).toBe("playback");
    loadFailed(new Error("Couldn't load the worklet"));
    await expect(failing).rejects.toThrow("Couldn't load the worklet");
    expect(session.type).toBe("auto");
    const retry = player.unlock();
    loaded();
    await retry;
    expect(session.type).toBe("playback");
  } finally {
    player.destroy();
    Reflect.deleteProperty(navigator, "audioSession");
  }
  expect(session.type).toBe("auto");
});

test("a stream cleared while the worklet loads still counts the loss the worklet reports", async () => {
  const player = live();
  const unlocked = player.unlock();
  present(cores[0]).onStreamClear();
  loaded();
  await unlocked;
  present(nodes[0]).report({ ...noStats(), chunks: 200, lost: 3 });
  flush(present(cores[0]));
  expect(player.sampleLoss(true)).toBe(3);
  player.destroy();
});

test("a Live listener plays the volume Core sends as loud as a lone Device, and silent when muted", async () => {
  const player = live();
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    const core = present(cores[0]);
    for (const volume of [100, 80, 50, 30, 10]) {
      core.volume = sendspinVolume(volume);
      flush(core);
      expect(
        Math.abs(20 * Math.log10(present(gains.at(-1)) / (volume / 100)))
      ).toBeLessThan(0.3);
    }
    core.muted = true;
    flush(core);
    expect(gains.at(-1)).toBe(0);
  } finally {
    player.destroy();
  }
});

const packet = (atUs: number, sound = new Uint8Array(1)) => {
  const data = new DataView(new ArrayBuffer(13 + sound.length));
  data.setUint8(0, 4);
  data.setBigInt64(1, BigInt(atUs));
  new Uint8Array(data.buffer, 13).set(sound);
  return data.buffer;
};
const sent = (atUs: number) => ({
  serverTimeUs: atUs,
  sampleRate: 48_000,
  samples: [new Float32Array(240), new Float32Array(240)],
});

test("Live's chunks go to the worklet at once, one after the other, and only what Core left out is a gap", async () => {
  const player = live();
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    for (const atUs of [200_000, 205_400, 209_700, 220_000, 225_000])
      present(cores[0]).onAudioData(sent(atUs));
    const { frames } = present(nodes[0]);
    expect(frames).toHaveLength(5);
    expect(frames.slice(0, 3)).toEqual([0, 240, 480]);
    const [third = Number.NaN, fourth = Number.NaN, fifth = Number.NaN] =
      frames.slice(2);
    expect((fourth - third) / 48).toBeCloseTo(10.3, 1);
    expect(fifth - fourth).toBe(240);
    present(cores[0]).onStreamClear();
    present(cores[0]).onAudioData(sent(900_000));
    expect(present(nodes[0]).frames.at(-1)).toBe(0);
  } finally {
    player.destroy();
  }
});

test("Live's sound is handed over to the player, so that no copy of it stays behind", async () => {
  const player = live();
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    const chunks = [200_000, 205_000].map(sent);
    for (const chunk of chunks) present(cores[0]).onAudioData(chunk);
    expect(present(nodes[0]).frames).toEqual([0, 240]);
    expect(present(nodes[0]).lengths).toEqual([240, 240]);
    expect(
      chunks.flatMap(({ samples }) => samples.map(({ length }) => length))
    ).toEqual([0, 0, 0, 0]);
  } finally {
    player.destroy();
  }
});

test("Live's Opus is decoded with libopus as it comes, and by the SDK where that can't load", async () => {
  const loading = Promise.withResolvers<OpusDecoder>(),
    ready = loading.resolve;
  opus = loading.promise;
  const player = live();
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    const core = present(cores[0]);
    core.currentFormat.codec = "opus";
    core.handleBinaryMessage(packet(200_000));
    expect(present(nodes[0]).chunks).toBe(0);
    const reset = mock(() => {});
    ready({
      decode: () => [new Float32Array(240), new Float32Array(240)],
      reset,
    });
    await opus;
    core.handleBinaryMessage(packet(205_000));
    core.handleBinaryMessage(packet(210_000));
    expect(present(nodes[0]).frames).toEqual([0, 240]);
    expect(core.decodes).toBe(0);
    core.onStreamClear();
    expect(reset).toHaveBeenCalledTimes(1);
  } finally {
    player.destroy();
  }
  opus = Promise.reject(new Error("Couldn't load libopus"));
  const logged = spyOn(console, "error").mockImplementation(() => {}),
    other = live();
  try {
    await opus.catch(() => {});
    await Promise.resolve();
    present(cores[1]).currentFormat.codec = "opus";
    present(cores[1]).handleBinaryMessage(packet(200_000));
    expect(present(cores[1]).decodes).toBe(1);
  } finally {
    logged.mockRestore();
    other.destroy();
    opus = never();
  }
});

const startsOnPage = () => {
  const starts: number[] = [];
  class Source {
    connect() {}
    start(when: number) {
      starts.push(when);
    }
    stop() {}
  }
  Object.assign(FixtureContext.prototype, {
    createBuffer: (_channels: number, length: number) => ({
      copyToChannel() {},
      getChannelData: () => new Float32Array(length),
    }),
  });
  Object.assign(globalThis, { AudioBufferSourceNode: Source });
  const end = () => {
    Reflect.deleteProperty(globalThis, "AudioBufferSourceNode");
    Reflect.deleteProperty(FixtureContext.prototype, "createBuffer");
  };
  return { starts, end };
};

test("where no worklet plays well the page starts Live's sound itself, and none before a tap allows it", async () => {
  const { starts, end } = startsOnPage(),
    player = new LivePlayer({ minBufferMs: 0 }, true, false);
  try {
    await player.unlock();
    const context = present(contexts[0]),
      send = (count: number) => {
        for (let i = 0; i < count; i++) {
          passes(5);
          present(cores[0]).onAudioData(sent(nowMs * 1000));
        }
      };
    context.state = "suspended";
    send(60);
    expect(starts).toEqual([]);
    context.state = "running";
    context.stateChanged();
    send(60);
    expect(nodes).toEqual([]);
    expect(starts.length).toBeGreaterThan(20);
    for (const when of starts) expect(when).toBeGreaterThan(1.3);
    held = [];
    starts.length = 0;
    send(10);
    expect(held).toHaveLength(1);
    for (const hear of held) hear();
    held = undefined;
    expect(starts).toHaveLength(2);
    expect(seers.size).toBe(0);
    present(cores[0]).onStreamClear();
    starts.length = 0;
    send(8);
    expect(starts).toEqual([]);
  } finally {
    player.destroy();
    end();
  }
});

function room() {
  const player = new LivePlayer({}, false),
    core = present(cores.at(-1));
  const unlock = async () => {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    return present(nodes.at(-1));
  };
  const send = (fromMs: number, toMs: number) => {
    for (let ms = fromMs; ms < toMs; ms += 60)
      core.onAudioData({
        serverTimeUs: ms * 1000,
        sampleRate: 48_000,
        samples: [new Float32Array(2880), new Float32Array(2880)],
      });
  };
  return { player, core, unlock, send };
}
const frameOf = (core: FixtureCore, ms: number) =>
  (1 + (present(core.runsSince) + ms - core.nowUs / 1000) / 1000) * 48_000;

test("a room plays what came before its output ran, or before a tap allowed sound", async () => {
  const { player, core, unlock, send } = room();
  try {
    send(0, 30_000);
    core.runFrom(10_000_000);
    const node = await unlock();
    passes(readsMs);
    const first = Math.round(
      (present(node.frames[0]) - frameOf(core, 0)) / 2880
    );
    expect(first).toBeGreaterThanOrEqual(166);
    expect(node.frames.length).toBeWithin(66, 76);
    for (const [i, frame] of node.frames.entries())
      expect(Math.abs(frame - frameOf(core, (first + i) * 60))).toBeLessThan(
        48
      );
    core.runFrom(12_000_000);
    passes(readsMs);
    expect(node.chunks).toBeWithin(99, 107);
  } finally {
    player.destroy();
  }
});

test("a room plays by its first readings, and slides to those of half a second without getting it all again", async () => {
  const { player, core, unlock, send } = room();
  try {
    core.runFrom(0);
    const node = await unlock(),
      context = present(contexts.at(-1));
    context.told = 0.04;
    send(0, 30_000);
    passes(readsMs);
    const { epoch } = node,
      early = node.chunks;
    const off = () => {
      const ms = (present(node.frames.at(-1)) - frameOf(core, 0)) / 48;
      return ms - Math.round(ms / 60) * 60;
    };
    expect(early).toBeGreaterThan(60);
    expect(off()).toBeCloseTo(10, 0);
    expect(player.outputMs()).toBeUndefined();
    context.told = 0.05;
    passes(600);
    expect(node.epoch).toBe(epoch);
    expect(node.chunks - early).toBeWithin(8, 16);
    expect(off()).toBeCloseTo(0, 0);
    expect(player.outputMs()).toBeWithin(49, 53);
  } finally {
    player.destroy();
  }
});

test("a room whose next item is another one keeps the current one to its end", async () => {
  const { player, core, unlock, send } = room();
  try {
    core.runFrom(0);
    const node = await unlock();
    passes(readsMs);
    send(600, 1140);
    const before = [...node.frames];
    expect(before).toHaveLength(9);
    core.onStreamClear(900_000);
    expect(node.frames).toEqual(before.slice(0, 5));
    send(900, 960);
    expect(node.frames).toEqual(before.slice(0, 6));
  } finally {
    player.destroy();
  }
});

test("a room that isn't allowed to play for ten minutes holds no more than Core sent ahead", () => {
  const { player, core, send } = room();
  try {
    let most = 0;
    for (let ms = 0; ms < 600_000; ms += 60) {
      core.nowUs = ms * 1000;
      const header = new DataView(new ArrayBuffer(13));
      header.setUint8(0, 4);
      header.setBigInt64(1, BigInt((ms + 30_000) * 1000));
      core.handleBinaryMessage(header.buffer);
      send(ms + 30_000, ms + 30_060);
      if (ms % 6000 === 0) flush(core);
      most = Math.max(most, present(present(workers[0]).feed)["kept"].length);
    }
    expect(most).toBeWithin(500, 503);
    expect(player.sampleArrival()).toBe(-30_000);
    expect(player.sampleArrival()).toBeUndefined();
  } finally {
    player.destroy();
  }
});

test("a new Sync delay, another output and a context that stopped move all the sound a room holds", async () => {
  const { player, core, unlock, send } = room();
  try {
    core.runFrom(0);
    const node = await unlock();
    send(0, 30_000);
    passes(readsMs);
    const off = () => {
      const first = Math.round(
          (present(node.frames[0]) - frameOf(core, 0)) / 2880
        ),
        all = node.frames.map(
          (frame, i) => (frame - frameOf(core, (first + i) * 60)) / 48
        );
      expect(Math.max(...all) - Math.min(...all)).toBeLessThan(1);
      return { ms: Math.round(present(all[0])) + 0, chunks: all.length };
    };
    expect(off().ms).toBe(0);
    player.setSyncDelay(12);
    expect(off().ms).toBe(-12);
    expect(off().chunks).toBeGreaterThan(60);
    expect(new Set(node.lengths)).toEqual(new Set([2880]));
    const feed = present(present(workers[0]).feed),
      heldFrame = present(node.frames[0]);
    feed.handle({
      type: "clock",
      clock: {
        ...present(feed["clock"]),
        offset: present(feed["clock"]).offset - 0.15,
      },
      pageMs: nowMs,
    });
    expect(
      (((heldFrame - present(node.frames[0])) / 48 + 6000) % 60) - 30
    ).toBeCloseTo(0, 0);
    present(contexts[0]).stateChanged();
    expect(node.frames).toEqual([]);
    passes(readsMs);
    expect(node.frames.length).toBeGreaterThan(60);
  } finally {
    player.destroy();
  }
});

test("a song that starts in a moment is before its beginning until then", () => {
  const { player, core } = room();
  try {
    core.runFrom(5_000_000);
    const progress = {
      track_progress: -250,
      track_duration: 60_000,
      playback_speed: 1000,
    };
    core.config.onStateChange({
      serverState: { metadata: { timestamp: 5_000_000, progress } },
    });
    expect(present(player.trackProgress).positionMs).toBeCloseTo(-250);
    passes(210);
    expect(present(player.trackProgress).positionMs).toBeCloseTo(-40);
    passes(140);
    expect(present(player.trackProgress).positionMs).toBeCloseTo(100);
  } finally {
    player.destroy();
  }
});

test("a page that only shows a room's picture still tells its Worker its clock", () => {
  const player = new LivePlayer({}, false);
  try {
    const feed = present(present(workers[0]).feed);
    feed["page"] = pageClock();
    feed["page"].saw(nowMs - 500);
    flush(present(cores[0]));
    expect(feed["page"].pageMs() - nowMs).toBeWithin(-20, 1);
  } finally {
    player.destroy();
  }
});

async function timed() {
  const player = new LivePlayer({}, false);
  const unlocked = player.unlock();
  loaded();
  await unlocked;
  const context = present(contexts.at(-1));
  return {
    player,
    context,
    node: present(nodes.at(-1)),
    says: (latencyMs: number, forMs: number) => {
      context.told = latencyMs / 1000;
      passes(forMs);
    },
    reports: (everyMs: number) => {
      nowMs += everyMs;
      flush(present(cores.at(-1)));
    },
    placed: () => {
      const offset = player["offset"];
      return offset && Math.round((1 + context.rendersAhead - offset) * 1000);
    },
    output: () => Math.round(present(player.outputMs())),
    end: () => player.destroy(),
  };
}

test("a room keeps its place while its output's report wanders, and corrects it once it settled", async () => {
  const { says, placed, output, node, end } = await timed();
  try {
    says(50, 520);
    expect(placed()).toBe(50);
    const { epoch } = node;
    says(68, 18_000);
    says(52, 60_000);
    expect(placed()).toBe(50);
    says(80, 10_000);
    expect(placed()).toBe(50);
    expect(output()).toBe(50);
    says(55, 30_000);
    expect(output()).toBe(55);
    expect(placed()).toBe(55);
    expect(node.epoch).toBe(epoch);
  } finally {
    end();
  }
});

const from = (value: string) =>
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value,
  });
test.each([
  ["Linux", "X11; Linux x86_64", 61],
  ["a Mac", "Macintosh; Intel Mac OS X 10_15_7", 50],
  ["Android", "Linux; Android 10; K", 50],
])(
  "Chrome on %s: only a Linux computer tells half a buffer too little",
  async (_, system, heard) => {
    const { userAgent } = navigator;
    from(
      `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36`
    );
    const { says, placed, end } = await timed();
    try {
      says(50, 520);
      expect(placed()).toBe(heard);
    } finally {
      end();
      from(userAgent);
    }
  }
);

test("a room that moves to another output is placed there within a few seconds, not glided", async () => {
  const { says, placed, output, node, end } = await timed();
  try {
    says(50, 5000);
    const { epoch } = node;
    says(220, 3900);
    says(50, 3000);
    expect({ placed: placed(), epoch: node.epoch }).toEqual({
      placed: 50,
      epoch,
    });
    says(220, 6000);
    expect({ placed: placed(), epoch: node.epoch }).toEqual({
      placed: 220,
      epoch: epoch + 1,
    });
    expect(output()).toBe(220);
  } finally {
    end();
  }
});

test("a room that resumes on another output begins there, not where the old one stood", async () => {
  const { player, context, says, placed, output, end } = await timed();
  try {
    says(50, 45_000);
    context.stateChanged();
    says(-7000, 60);
    expect(placed()).toBeUndefined();
    says(70, 4 * 17);
    expect(placed()).toBeUndefined();
    says(70, 17);
    expect(placed()).toBe(70);
    expect(player.outputMs()).toBeUndefined();
    says(72, 2500);
    expect(placed()).toBe(72);
    expect(output()).toBe(72);
  } finally {
    end();
  }
});

test.each([100, 1001])(
  "a page whose own timers barely run reads its output as its feed reports, every %d ms",
  async (everyMs) => {
    const { player, reports, placed, end } = await timed();
    try {
      for (let report = 0; report < 7; report++) reports(everyMs);
      expect(player.outputMs()).toBeCloseTo(50);
      expect(placed()).toBe(50);
    } finally {
      end();
    }
  }
);

const sharing = async (run: () => Promise<void>) => {
  Object.defineProperty(globalThis, "crossOriginIsolated", {
    configurable: true,
    value: true,
  });
  try {
    await run();
  } finally {
    Reflect.deleteProperty(globalThis, "crossOriginIsolated");
  }
};

test("a page that starts Live's sound itself finds it in the shared ring, with no message for a chunk", () =>
  sharing(async () => {
    const { starts, end } = startsOnPage(),
      player = new LivePlayer({ minBufferMs: 0 }, true, false);
    try {
      await player.unlock();
      const context = present(contexts[0]),
        state = (at: number) =>
          present(present(present(workers.at(-1)).ring).state[at]),
        comes = () => {
          passes(5);
          present(cores[0]).onAudioData(sent(nowMs * 1000));
        },
        send = async (count: number) => {
          for (let i = 0; i < count; i++) comes();
          while (state(1) !== state(0)) await turn();
        };
      held = [];
      context.state = "suspended";
      await send(60);
      expect(starts).toEqual([]);
      context.state = "running";
      context.stateChanged();
      for (let i = 0; i < 60; i++) await send(1);
      expect(starts.length).toBeGreaterThan(20);
      starts.length = 0;
      await send(10);
      expect(starts).toHaveLength(2);
      document.visibilityState = "hidden";
      for (const hear of seers) hear();
      expect(starts).toHaveLength(2);
      document.visibilityState = "visible";
      for (const hear of seers) hear();
      expect(starts).toHaveLength(3);
      player.sampleLoss(true);
      await send(2000);
      starts.length = 0;
      for (let i = 0; i < 40; i++) await send(1);
      expect(starts.length).toBeGreaterThan(5);
      flush(present(cores[0]));
      expect(player.sampleLoss(true)).toBeGreaterThan(0);
      expect(held).toEqual([]);
      present(cores[0]).onStreamClear();
      starts.length = 0;
      await send(8);
      expect(starts).toEqual([]);
      context.state = "closed";
      context.stateChanged();
      comes();
      for (let i = 0; i < 5; i++) await turn();
      expect(state(1)).not.toBe(state(0));
      expect(seers.size).toBe(0);
    } finally {
      held = undefined;
      player.destroy();
      end();
    }
  }));

test("a room gets all its sound again though the shared ring still holds what it got before", () =>
  sharing(async () => {
    const { player, core, unlock, send } = room();
    try {
      core.runFrom(0);
      const { ring } = await unlock(),
        timeline = createLiveTimeline(48_000, 1000),
        reader = liveRingReader(present(ring), timeline);
      send(0, 30_000);
      passes(readsMs);
      core.syncDelayMs = 12;
      core.onSyncDelayChange();
      reader.take(0);
      expect(timeline.length).toBeWithin(10, 30);
      passes(200);
      reader.take(0);
      expect(timeline.length).toBeWithin(66, 74);
    } finally {
      player.destroy();
    }
  }));
