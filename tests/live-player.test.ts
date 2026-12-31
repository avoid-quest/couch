import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type {
  FromFeed,
  LiveFeed as Feed,
  ToFeed,
  WorkletMessage,
} from "../src/client/session/live-feed";
import type { OpusDecoder } from "../src/client/session/live-opus";
import { liveRingReader, type LiveRing } from "../src/client/session/live-ring";
import { createLiveTimeline, noStats, pageClock, type LiveStats } from "@avoid.quest/media/sync";
import { sendspinVolume } from "../src/shared/volume";

// The SDK's protocol layer, as far as the Live player reaches it.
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
  // The synced clock (server time, µs).
  nowUs = 0;
  syncDelayMs = 0;
  // Still connecting: nothing in these tests reaches Core.
  connect() {
    return new Promise<void>(() => {});
  }
  disconnect() {}
  // Binary messages the SDK decodes itself.
  decodes = 0;
  handleBinaryMessage(_data: ArrayBuffer) {
    this.decodes++;
  }
  // Where a test lets it run on with the page's clock: since when (ms).
  runsSince: number | undefined;
  runFrom(nowUs: number) {
    this.nowUs = nowUs;
    this.runsSince = performance.now();
  }
  getCurrentServerTimeUs() {
    return this.runsSince === undefined
      ? this.nowUs
      : this.nowUs + (performance.now() - this.runsSince) * 1000;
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
mock.module("@sendspin/sendspin-js", () => ({
  SendspinCore: class extends FixtureCore {
    constructor(config: FixtureCore["config"]) {
      super();
      this.config = config;
      cores.push(this);
    }
  },
}));
mock.module("../src/client/session/live-worklet.ts?worker&url", () => ({ default: "worklet.js" }));
// libopus, which a test may hold back or fail.
let opus: Promise<OpusDecoder> = new Promise(() => {});
mock.module("../src/client/session/live-opus", () => ({ loadOpusDecoder: () => opus }));
// Couch's Linux app, where a test runs in it.
let liveOutput: ((open: boolean) => Promise<boolean>) | undefined;
mock.module("../src/client/session/native-context", () => ({
  couchApp: {
    get liveOutput() {
      return liveOutput;
    },
  },
}));

// MessagePorts that deliver at once, so a test sees what reached the other end: a copy, but for what's handed over,
// which is gone on this one.
// Messages without content, held back while there's a list: a page's own, that it hears later.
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
class FixtureChannel {
  port1 = new FixturePort();
  port2 = new FixturePort();
  constructor() {
    this.port1.other = this.port2;
    this.port2.other = this.port1;
  }
}
// The feed's Worker, run in this thread: messages go both ways at once.
let workers: FixtureWorker[] = [];
// A Worker whose script won't load runs nothing.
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
      );
    else this.feed?.handle(message);
  }
}
// The worklet's side of its feed port: it reports with the epoch of the last reset it was sent.
class FixtureNode {
  epoch = 0;
  chunks = 0;
  frames: number[] = [];
  // How many frames of sound each of those has.
  lengths: number[] = [];
  feed: FixturePort | undefined;
  ring: LiveRing | undefined;
  port = {
    postMessage: ({ port, ring }: { port: FixturePort; ring?: LiveRing }) => {
      this.feed = port;
      this.ring = ring;
      port.onmessage = ({ data }) => {
        const message = data as WorkletMessage;
        if (message.type === "reset") {
          this.epoch = message.epoch;
          this.frames = [];
          this.lengths = [];
        } else {
          this.chunks++;
          this.frames.push(message.chunk.frame + message.offset);
          this.lengths.push(message.chunk.channels[0]!.length);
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
    this.feed!.postMessage({ epoch: this.epoch, stats });
  }
}
let nodes: FixtureNode[] = [];
// Each gain the page's player moves to.
let gains: number[] = [];
let contexts: FixtureContext[] = [];
let loaded = () => {};
let loadFailed = (_error: Error) => {};
class FixtureContext {
  state = "running";
  // What a test makes it: when it's read (ms), how far it renders ahead of what's heard and how far it says so (s).
  now = () => performance.now();
  rendersAhead = 0.05;
  told = 0.05;
  get currentTime() {
    return 1 + this.rendersAhead + this.now() / 1000;
  }
  sampleRate = 48_000;
  baseLatency = 1024 / 48_000;
  destination = {};
  audioWorklet = {
    addModule: () =>
      new Promise<void>((resolve, reject) => {
        loaded = resolve;
        loadFailed = reject;
      }),
  };
  // Chromium closes an output after 30 s of silence, unless something it plays goes to a node without an output.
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
  stateChanged = () => this.listeners.forEach((listener) => listener());
  addEventListener(_type: string, listener: () => void) {
    this.listeners.push(listener);
  }
  constructor() {
    contexts.push(this);
  }
  getOutputTimestamp() {
    return { contextTime: this.currentTime - this.told, performanceTime: this.now() };
  }
  resume() {}
  close() {
    this.state = "closed";
    return Promise.resolve();
  }
}
// What hears that the page is seen again.
const seers = new Set<() => void>();
const document = {
  hidden: false,
  visibilityState: "visible",
  addEventListener: (_type: string, listener: () => void) => seers.add(listener),
  removeEventListener: (_type: string, listener: () => void) => seers.delete(listener),
};
Object.assign(globalThis, {
  document,
  AudioContext: FixtureContext,
  AudioWorkletNode: FixtureNode,
  MessageChannel: FixtureChannel,
  Worker: FixtureWorker,
});
const { LiveFeed } = await import("../src/client/session/live-feed");
const { endReady, getReady, LivePlayer } = await import("../src/client/session/live-player");
const config = { playerId: "fixture", baseUrl: "http://localhost" };
const live = () => new LivePlayer({ ...config, minBufferMs: 0 }, true);
// The feed reports at once when the volume changes, as it does ten times a second.
const flush = (core: FixtureCore) => core.onVolumeUpdate();
// The page places its sound once it read its output for 60 ms.
const readsMs = 150;

// The page's clock and its timers, which only a test moves on: real ones come late on a busy computer.
let nowMs = 0;
let timers: { run: () => void; everyMs: number; dueMs: number }[] = [];
let spies: { mockRestore(): void }[] = [];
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
    spyOn(globalThis, "setInterval").mockImplementation(every as unknown as typeof setInterval),
    spyOn(globalThis, "clearInterval").mockImplementation(clear as typeof clearInterval),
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
  workers[0]!.onerror({ message: "Failed to fetch" });
  await expect(connecting).rejects.toThrow("Couch's player stopped.");
  expect(stopped).toHaveLength(1);
  player.destroy();
  unloadable = false;
});

test("a join takes the Worker that waits for it, a group doesn't, and one that fails or isn't needed ends", () => {
  getReady();
  getReady();
  expect(workers).toHaveLength(1);
  const [ready] = workers as [FixtureWorker];
  new LivePlayer(config, false).destroy();
  expect(ready.feed).toBeUndefined();
  live().destroy();
  expect(ready.feed).toBeDefined();
  // The next one starts its own, also after one that failed while it waited.
  getReady();
  const failed = workers.at(-1)!;
  failed.onerror({ message: "Out of memory" });
  expect(failed.isEnded).toBe(true);
  live().destroy();
  expect(failed.feed).toBeUndefined();
  expect(workers.at(-1)!.feed).toBeDefined();
  getReady();
  endReady();
  expect(workers.at(-1)!.isEnded).toBe(true);
  expect(ready.isEnded).toBe(false);
});

test("a Worker that waits loads the decoder, and tells the page where that fails", async () => {
  const { reportError } = globalThis,
    before = opus,
    told = mock(() => {}),
    failure = new Error("offline");
  await import("../src/client/session/live-feed-worker");
  globalThis.reportError = told;
  opus = Promise.reject(failure);
  self.onmessage!(new MessageEvent("message", { data: { type: "ready" } }));
  await Bun.sleep(0);
  expect(told.mock.calls).toEqual([[failure]]);
  globalThis.reportError = reportError;
  self.onmessage = null;
  opus = before;
});

test("an error in a running Worker doesn't stop its player", () => {
  const player = live();
  const stopped: Error[] = [];
  player.onStopped = (reason) => stopped.push(reason);
  const logged = console.error;
  console.error = () => {};
  workers[0]!.onerror({ message: "Uncaught TypeError" });
  console.error = logged;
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
    cores[0]!.onAudioData({
      serverTimeUs: 100_000,
      sampleRate: 48_000,
      samples: [new Float32Array(240), new Float32Array(240)],
    });
    expect(nodes[0]!.chunks).toBe(1);
  } finally {
    player.destroy();
  }
});

// Everything that waits for nothing but a promise has run.
const turn = () => new Promise((resolve) => setImmediate(resolve));
// Couch's Linux app, which answers whether an output may stay once a test says so.
const linuxApp = () => {
  const app = { said: [] as (boolean | number)[], answer: (_stays: boolean) => {} };
  liveOutput = (open) => {
    app.said.push(open, contexts.length);
    return new Promise((resolve) => (open ? (app.answer = resolve) : resolve(false)));
  };
  return Object.assign(app, { [Symbol.dispose]: () => (liveOutput = undefined) });
};

test.each([
  ["keeps the short output where it holds, also in silence", true, [["running", true]]],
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
  // An output closes once what it played has faded out.
  using _fades = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) =>
    run()) as unknown as typeof setTimeout);
  const player = live();
  try {
    const unlocked = player.unlock();
    await turn();
    loaded();
    // It plays before the app has answered.
    await unlocked;
    await turn();
    app.answer(stays);
    await turn();
    loaded();
    await turn();
    await player.unlock();
    // The app hears of it before the output opens, and once it has. Another tap opens nothing.
    expect(app.said).toEqual([false, 0, true, 1]);
    expect(contexts.map(({ state, staysOpen }) => [state, staysOpen])).toEqual(outputs);
  } finally {
    player.destroy();
  }
});

test("a room in the Linux app never asks for the short output", async () => {
  using app = linuxApp();
  const player = new LivePlayer(config, false);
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
  let ready = (_stays: boolean) => {};
  liveOutput = () => new Promise((resolve) => (ready = resolve));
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
  Object.defineProperty(navigator, "audioSession", { configurable: true, value: session });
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
  cores[0]!.onStreamClear();
  loaded();
  await unlocked;
  nodes[0]!.report({ ...noStats(), chunks: 200, lost: 3 });
  flush(cores[0]!);
  expect(player.sampleLoss(true)).toBe(3);
  player.destroy();
});

test("a Live listener plays the volume Core sends as loud as a lone Device, and silent when muted", async () => {
  const player = live();
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    const core = cores[0]!;
    for (const volume of [100, 80, 50, 30, 10]) {
      core.volume = sendspinVolume(volume);
      flush(core);
      expect(Math.abs(20 * Math.log10(gains.at(-1)! / (volume / 100)))).toBeLessThan(0.3);
    }
    core.muted = true;
    flush(core);
    expect(gains.at(-1)).toBe(0);
  } finally {
    player.destroy();
  }
});

// A Live chunk of 5 ms as Core sends it, stamped `atUs`.
const packet = (atUs: number) => {
  const data = new DataView(new ArrayBuffer(14));
  data.setUint8(0, 4);
  data.setBigInt64(1, BigInt(atUs));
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
    // Capture times jitter, and Core left out 5 ms after the third one.
    for (const atUs of [200_000, 205_400, 209_700, 220_000, 225_000])
      cores[0]!.onAudioData(sent(atUs));
    expect(nodes[0]!.frames).toEqual([0, 240, 480, expect.any(Number), expect.any(Number)]);
    const [, , third, fourth, fifth] = nodes[0]!.frames as [number, number, number, number, number];
    expect((fourth - third) / 48).toBeCloseTo(10.3, 1);
    expect(fifth - fourth).toBe(240);
    cores[0]!.onStreamClear();
    cores[0]!.onAudioData(sent(900_000));
    expect(nodes[0]!.frames.at(-1)).toBe(0);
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
    for (const chunk of chunks) cores[0]!.onAudioData(chunk);
    expect(nodes[0]!.frames).toEqual([0, 240]);
    expect(nodes[0]!.lengths).toEqual([240, 240]);
    expect(chunks.flatMap(({ samples }) => samples.map(({ length }) => length))).toEqual([
      0, 0, 0, 0,
    ]);
  } finally {
    player.destroy();
  }
});

test("Live's Opus is decoded with libopus as it comes, and by the SDK where that can't load", async () => {
  let ready = (_decoder: OpusDecoder) => {};
  opus = new Promise((resolve) => (ready = resolve));
  const player = live();
  try {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    const core = cores[0]!;
    core.currentFormat.codec = "opus";
    // It isn't there yet: nobody hears anything so soon.
    core.handleBinaryMessage(packet(200_000));
    expect(nodes[0]!.chunks).toBe(0);
    const reset = mock(() => {});
    ready({ decode: () => [new Float32Array(240), new Float32Array(240)], reset });
    await opus;
    core.handleBinaryMessage(packet(205_000));
    core.handleBinaryMessage(packet(210_000));
    expect(nodes[0]!.frames).toEqual([0, 240]);
    expect(core.decodes).toBe(0);
    // The capture restarted: another encoder's packets follow.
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
    cores[1]!.currentFormat.codec = "opus";
    cores[1]!.handleBinaryMessage(packet(200_000));
    expect(cores[1]!.decodes).toBe(1);
  } finally {
    logged.mockRestore();
    other.destroy();
    opus = new Promise(() => {});
  }
});

// The buffers a page starts itself, by when.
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
    player = new LivePlayer({ ...config, minBufferMs: 0 }, true, false);
  try {
    // No worklet has to load.
    await player.unlock();
    const [context] = contexts as [FixtureContext],
      send = (count: number) => {
        for (let i = 0; i < count; i++) {
          passes(5);
          cores[0]!.onAudioData(sent(nowMs * 1000));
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
    // All the chunks that wait are planned at once: what's there, and what hides the next one.
    held = [];
    starts.length = 0;
    send(10);
    expect(held).toHaveLength(1);
    held.forEach((hear) => hear());
    held = undefined;
    expect(starts).toHaveLength(2);
    // Only a page with the shared ring hears that it's seen again.
    expect(seers.size).toBe(0);
    // A stream that starts anew is heard once it has been listened to, not with what's left of the old one.
    cores[0]!.onStreamClear();
    starts.length = 0;
    send(8);
    expect(starts).toEqual([]);
  } finally {
    player.destroy();
    end();
  }
});

// A room in a group: Core sends its sound far ahead, in chunks of 60 ms, and never again.
async function room() {
  const player = new LivePlayer(config, false),
    core = cores.at(-1)!;
  const unlock = async () => {
    const unlocked = player.unlock();
    loaded();
    await unlocked;
    return nodes.at(-1)!;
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
// Where a chunk stamped `ms` belongs, on a context whose clock runs a second ahead of the page's.
const frameOf = (core: FixtureCore, ms: number) =>
  (1 + (core.runsSince! + ms - core.nowUs / 1000) / 1000) * 48_000;

test("a room plays what came before its output ran, or before a tap allowed sound", async () => {
  const { player, core, unlock, send } = await room();
  try {
    send(0, 30_000);
    // The tap comes ten seconds later.
    core.runFrom(10_000_000);
    const node = await unlock();
    passes(readsMs);
    // What has passed is gone, the next four seconds are with the worklet, each chunk at its time.
    const first = Math.round((node.frames[0]! - frameOf(core, 0)) / 2880);
    expect(first).toBeGreaterThanOrEqual(166);
    expect(node.frames.length).toBeWithin(66, 76);
    for (const [i, frame] of node.frames.entries())
      expect(Math.abs(frame - frameOf(core, (first + i) * 60))).toBeLessThan(48);
    // The rest follows as its time comes.
    core.runFrom(12_000_000);
    passes(readsMs);
    expect(node.chunks).toBeWithin(99, 107);
  } finally {
    player.destroy();
  }
});

test("a room plays by its first readings, and slides to those of half a second without getting it all again", async () => {
  const { player, core, unlock, send } = await room();
  try {
    core.runFrom(0);
    const node = await unlock(),
      context = contexts.at(-1)!;
    // Its output reports 10 ms less at first than it settles on.
    context.told = 0.04;
    send(0, 30_000);
    passes(readsMs);
    const { epoch } = node,
      early = node.chunks;
    // How far the last chunk it got lies from where its stamp belongs (ms).
    const off = () => {
      const ms = (node.frames.at(-1)! - frameOf(core, 0)) / 48;
      return ms - Math.round(ms / 60) * 60;
    };
    expect(early).toBeGreaterThan(60);
    expect(off()).toBeCloseTo(10, 0);
    expect(player.outputMs()).toBeUndefined();
    context.told = 0.05;
    passes(600);
    expect(node.epoch).toBe(epoch);
    expect(node.chunks - early).toBeWithin(8, 16);
    // What it now tells the worklet moved by those 10 ms, and it knows what to declare.
    expect(off()).toBeCloseTo(0, 0);
    expect(player.outputMs()).toBeWithin(49, 53);
  } finally {
    player.destroy();
  }
});

test("a room whose next item is another one keeps the current one to its end", async () => {
  const { player, core, unlock, send } = await room();
  try {
    core.runFrom(0);
    const node = await unlock();
    passes(readsMs);
    send(600, 1140);
    const before = [...node.frames];
    expect(before).toHaveLength(9);
    // What comes next would have played from 900 ms on.
    core.onStreamClear(900_000);
    expect(node.frames).toEqual(before.slice(0, 5));
    send(900, 960);
    expect(node.frames).toEqual(before.slice(0, 6));
  } finally {
    player.destroy();
  }
});

test("a room that isn't allowed to play for ten minutes holds no more than Core sent ahead", async () => {
  const { player, core, send } = await room();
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
      most = Math.max(most, workers[0]!.feed!["kept"].length);
    }
    expect(most).toBeWithin(500, 503);
    // How late the latest of them came since it last told: each came 30 s before its time, by a send_ahead of 0.
    expect(player.sampleArrival()).toBe(-30_000);
    expect(player.sampleArrival()).toBeUndefined();
  } finally {
    player.destroy();
  }
});

test("a new Sync delay, another output and a context that stopped move all the sound a room holds", async () => {
  const { player, core, unlock, send } = await room();
  try {
    core.runFrom(0);
    const node = await unlock();
    send(0, 30_000);
    passes(readsMs);
    // How far each chunk the worklet holds lies from where its stamp belongs (ms): the same for all of them.
    const off = () => {
      const first = Math.round((node.frames[0]! - frameOf(core, 0)) / 2880),
        all = node.frames.map((frame, i) => (frame - frameOf(core, (first + i) * 60)) / 48);
      expect(Math.max(...all) - Math.min(...all)).toBeLessThan(1);
      return { ms: Math.round(all[0]!) + 0, chunks: all.length };
    };
    expect(off().ms).toBe(0);
    player.setSyncDelay(12);
    expect(off().ms).toBe(-12);
    expect(off().chunks).toBeGreaterThan(60);
    // All of it: what went to the worklet before is still here, too.
    expect(new Set(node.lengths)).toEqual(new Set([2880]));
    // It plays on a slower output: its clock stands 150 ms further back.
    const feed = workers[0]!.feed!,
      held = node.frames[0]!;
    feed.handle({
      type: "clock",
      clock: { ...feed["clock"]!, offset: feed["clock"]!.offset - 0.15 },
      pageMs: performance.now(),
    });
    // The first one it holds may have passed meanwhile.
    expect((((held - node.frames[0]!) / 48 + 6000) % 60) - 30).toBeCloseTo(0, 0);
    // Its context stops and runs again, with nothing new from Core.
    contexts[0]!.stateChanged();
    expect(node.frames).toEqual([]);
    passes(readsMs);
    expect(node.frames.length).toBeGreaterThan(60);
  } finally {
    player.destroy();
  }
});

test("a song that starts in a moment is before its beginning until then", async () => {
  const { player, core } = await room();
  try {
    core.runFrom(5_000_000);
    const progress = { track_progress: -250, track_duration: 60_000, playback_speed: 1000 };
    core.config.onStateChange({ serverState: { metadata: { timestamp: 5_000_000, progress } } });
    expect(player.trackProgress!.positionMs).toBeCloseTo(-250);
    passes(210);
    expect(player.trackProgress!.positionMs).toBeCloseTo(-40);
    passes(140);
    expect(player.trackProgress!.positionMs).toBeCloseTo(100);
  } finally {
    player.destroy();
  }
});

test("a page that only shows a room's picture still tells its Worker its clock", async () => {
  const player = new LivePlayer(config, false);
  try {
    const feed = workers[0]!.feed!;
    // The Worker's script took half a second to load: its first message waited that long.
    feed["page"] = pageClock();
    feed["page"].saw(performance.now() - 500);
    flush(cores[0]!);
    expect(feed["page"].pageMs() - performance.now()).toBeWithin(-20, 1);
  } finally {
    player.destroy();
  }
});

// A player whose output a test makes report. `placed` is the latency it plays by (ms).
async function timed() {
  const player = new LivePlayer(config, false);
  const unlocked = player.unlock();
  loaded();
  await unlocked;
  const context = contexts.at(-1)!;
  return {
    player,
    context,
    node: nodes.at(-1)!,
    // Its output says that it's this late from now on, and it goes on for as long.
    says: (latencyMs: number, forMs: number) => {
      context.told = latencyMs / 1000;
      passes(forMs);
    },
    // The same where the page's own timers don't run, and only its Worker reports.
    reports: (everyMs: number) => {
      nowMs += everyMs;
      flush(cores.at(-1)!);
    },
    placed: () => {
      const offset = player["offset"];
      return offset && Math.round((1 + context.rendersAhead - offset) * 1000);
    },
    output: () => Math.round(player.outputMs()!),
    end: () => player.destroy(),
  };
}

test("a room keeps its place while its output's report wanders, and corrects it once it settled", async () => {
  const { says, placed, output, node, end } = await timed();
  try {
    says(50, 520);
    expect(placed()).toBe(50);
    const { epoch } = node;
    // A report that settles 2 ms away isn't worth moving for, whatever it said as the output started.
    says(68, 18_000);
    says(52, 60_000);
    expect(placed()).toBe(50);
    // One that's off for ten seconds isn't settled.
    says(80, 10_000);
    expect(placed()).toBe(50);
    expect(output()).toBe(50);
    // It glides there.
    says(55, 30_000);
    expect(output()).toBe(55);
    expect(placed()).toBe(55);
    expect(node.epoch).toBe(epoch);
  } finally {
    end();
  }
});

test.each([
  ["Linux", "X11; Linux x86_64", 61],
  ["a Mac", "Macintosh; Intel Mac OS X 10_15_7", 50],
  ["Android", "Linux; Android 10; K", 50],
])(
  "Chrome on %s: only a Linux computer tells half a buffer too little",
  async (_, system, heard) => {
    const { userAgent } = navigator;
    const from = (value: string) =>
      Object.defineProperty(navigator, "userAgent", { configurable: true, value });
    from(
      `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36`,
    );
    const { says, placed, end } = await timed();
    try {
      says(50, 520);
      expect(placed()).toBe(heard);
    } finally {
      end();
      from(userAgent);
    }
  },
);

test("a room that moves to another output is placed there within a few seconds, not glided", async () => {
  const { says, placed, output, node, end } = await timed();
  try {
    says(50, 5000);
    const { epoch } = node;
    // Four seconds of it may be a report that swings.
    says(220, 3900);
    says(50, 3000);
    expect({ placed: placed(), epoch: node.epoch }).toEqual({ placed: 50, epoch });
    says(220, 6000);
    expect({ placed: placed(), epoch: node.epoch }).toEqual({ placed: 220, epoch: epoch + 1 });
    expect(output()).toBe(220);
  } finally {
    end();
  }
});

test("a room that resumes on another output begins there, not where the old one stood", async () => {
  const { player, context, says, placed, output, end } = await timed();
  try {
    // Long enough for the old output's reports to have settled.
    says(50, 45_000);
    context.stateChanged();
    // A stamp from before the output ran is seconds ahead of what's rendered.
    says(-7000, 60);
    expect(placed()).toBeUndefined();
    // It plays once it read for 60 ms, and corrects that once, to what it read over half a second.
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
  },
);

// A page that may share memory: its chunks go through the ring.
const sharing = async (run: () => Promise<void>) => {
  Object.defineProperty(globalThis, "crossOriginIsolated", { configurable: true, value: true });
  try {
    await run();
  } finally {
    Reflect.deleteProperty(globalThis, "crossOriginIsolated");
  }
};

test("a page that starts Live's sound itself finds it in the shared ring, with no message for a chunk", () =>
  sharing(async () => {
    const { starts, end } = startsOnPage(),
      player = new LivePlayer({ ...config, minBufferMs: 0 }, true, false);
    try {
      await player.unlock();
      const [context] = contexts as [FixtureContext],
        [written, taken] = [0, 1].map((at) => () => workers.at(-1)!.ring!.state[at]!) as [
          () => number,
          () => number,
        ],
        comes = () => {
          passes(5);
          cores[0]!.onAudioData(sent(nowMs * 1000));
        },
        soon = () => new Promise((resolve) => setTimeout(resolve, 1)),
        // Until the page has taken it all, however busy the computer is.
        send = async (count: number) => {
          for (let i = 0; i < count; i++) comes();
          while (taken() !== written()) await soon();
        };
      held = [];
      context.state = "suspended";
      await send(60);
      expect(starts).toEqual([]);
      context.state = "running";
      context.stateChanged();
      for (let i = 0; i < 60; i++) await send(1);
      expect(starts.length).toBeGreaterThan(20);
      // All that waits is planned at once: what's there, and what hides the next one.
      starts.length = 0;
      await send(10);
      expect(starts).toHaveLength(2);
      // Seen again, it plans further ahead at once: it may be held up just after. Not as it's hidden.
      document.visibilityState = "hidden";
      seers.forEach((hear) => hear());
      expect(starts).toHaveLength(2);
      document.visibilityState = "visible";
      seers.forEach((hear) => hear());
      expect(starts).toHaveLength(3);
      // Nor does it stay silent once the ring was full: 10 s, twice what it holds. It tells that it was.
      player.sampleLoss(true);
      await send(2000);
      starts.length = 0;
      for (let i = 0; i < 40; i++) await send(1);
      expect(starts.length).toBeGreaterThan(5);
      flush(cores[0]!);
      expect(player.sampleLoss(true)).toBeGreaterThan(0);
      expect(held).toEqual([]);
      cores[0]!.onStreamClear();
      starts.length = 0;
      await send(8);
      expect(starts).toEqual([]);
      // Nobody takes anything once its context has closed.
      context.state = "closed";
      context.stateChanged();
      comes();
      for (let i = 0; i < 5; i++) await soon();
      expect(taken()).not.toBe(written());
      expect(seers.size).toBe(0);
    } finally {
      held = undefined;
      player.destroy();
      end();
    }
  }));

test("a room gets all its sound again though the shared ring still holds what it got before", () =>
  sharing(async () => {
    const { player, core, unlock, send } = await room();
    try {
      core.runFrom(0);
      const { ring } = await unlock(),
        timeline = createLiveTimeline(48_000, 1000),
        reader = liveRingReader(ring!, timeline);
      send(0, 30_000);
      passes(readsMs);
      // Before the worklet's next callback a new Sync delay has it start again: there's room for some of it.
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
