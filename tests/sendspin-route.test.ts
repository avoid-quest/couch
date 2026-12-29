import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { LossSecond } from "../src/client/session/live-buffer";

const players: FixturePlayer[] = [];
// The synced clock (server time, µs) every fixture player reads.
let serverNowUs = 0;
class FixturePlayer {
  buffers: number[] = [];
  disconnected = false;
  isConnected = true;
  isPlaying = true;
  timeSyncInfo = { synced: true };
  syncInfo = { outputLatencyMs: 27, syncErrorMs: 0 };
  constructor(readonly options: Record<string, unknown>) {
    players.push(this);
  }
  async connect() {}
  async unlock() {}
  destroy() {
    this.disconnected = true;
  }
  setMinBufferMs(value: number) {
    this.buffers.push(value);
  }
  setNeedMs(value: number) {
    this.buffers.push(value);
  }
  getCurrentServerTimeUs() {
    return serverNowUs;
  }
}
// Couch's Live player, as far as the route reads it: its output reading, how late chunks arrived
// while it measured (live-player.test.ts), and each second's loss, which its worklet counts
// (live-timeline.test.ts).
class FixtureLivePlayer extends FixturePlayer {
  output: number | undefined = 27;
  onCorrected = () => {};
  // A player with no need declared measures first; Core places it as soon as it declares one.
  measuring = !this.options.minBufferMs;
  // How late the latest chunk of each second arrived (ms).
  arrival: () => number | undefined = () => 0.4;
  // The second each sample reads, as the player counted it.
  next: () => LossSecond | undefined = () => clean;
  outputMs() {
    return this.output;
  }
  declared() {
    this.measuring = false;
  }
  sampleArrival() {
    return this.arrival();
  }
  sampleLoss(counted: boolean) {
    const second = this.next();
    return counted ? second : undefined;
  }
}
// A Live listener measures for five seconds before its first sound.
const measuring = 5;
// 200 chunks a second, sent 95 ms ahead of their stamps, none lost.
const clean: LossSecond = { chunks: 200, lost: 0, sendAheadMs: 95 };
// The SDK's scheduler, as far as Couch reaches it: it makes each decoded chunk a buffer and, at its
// next batch, starts it (as a copy when it corrects it by a sample) or drops it if its start passed.
class FixtureScheduler {
  queue: { buffer: AudioBuffer; stampUs: number }[] = [];
  // A guarded cutover: the player starts nothing whose start falls before this (server time, µs).
  guardUs = 0;
  constructor(readonly context: BaseAudioContext) {}
  initAudioContext() {}
  getAudioContext() {
    return this.context;
  }
  getSyncDelayMs() {
    return 0;
  }
  clearBuffers() {
    this.queue = [];
  }
  handleDecodedChunk(chunk: { serverTimeUs: number }) {
    const buffer = this.context.createBuffer(2, 960, 48_000);
    buffer.getChannelData(0);
    this.queue.push({ buffer, stampUs: chunk.serverTimeUs });
  }
  processAudioQueue(outputUs: number) {
    for (const [index, { buffer, stampUs }] of this.queue.splice(0).entries()) {
      if (stampUs - outputUs < Math.max(serverNowUs, this.guardUs)) continue;
      let played = buffer;
      if (index % 2) {
        played = this.context.createBuffer(2, 961, 48_000);
        played.getChannelData(0).set(buffer.getChannelData(0));
      }
      Object.assign(new AudioBufferSourceNode(this.context), { buffer: played }).start(
        (stampUs - outputUs) / 1e6,
      );
    }
  }
  performGuardedCutover() {
    this.guardUs = serverNowUs + 300_000;
  }
}
// Web Audio, as far as the player and Couch use it. Couch wraps its prototypes once, so every test
// shares these.
class FixtureBuffer {
  constructor(readonly length: number) {}
  get duration() {
    return this.length / 48_000;
  }
  getChannelData() {
    return new Float32Array(1);
  }
}
class Context extends EventTarget {
  state = "running";
  sampleRate = 48_000;
  currentTime = 0;
  destination = {};
  // The silences that wait for this output to play them.
  silences: { onended?: () => void }[] = [];
  createBuffer(_channels: number, length: number) {
    return new FixtureBuffer(length);
  }
  createConstantSource() {
    const silence = { offset: { value: 1 }, connect() {}, start() {}, stop() {} };
    this.silences.push(silence);
    return silence;
  }
  // The context stops running and runs again, as on a phone call or a hidden page.
  suspendFor(run: () => void) {
    this.state = "suspended";
    this.dispatchEvent(new Event("statechange"));
    run();
    this.state = "running";
    this.dispatchEvent(new Event("statechange"));
  }
}
class FixtureSource {
  buffer?: FixtureBuffer;
  playbackRate = { value: 1 };
  constructor(readonly context: Context) {}
  start(_when?: number) {}
}
// A page that may run an AudioWorklet, as on Couch's https:// address. Tests on plain HTTP take it away.
class PageContext extends Context {}
const mayRunWorklets = (may: boolean) => {
  if (may) Object.assign(PageContext.prototype, { audioWorklet: {} });
  else Reflect.deleteProperty(PageContext.prototype, "audioWorklet");
};
const useWebAudio = () =>
  Object.assign(globalThis, {
    BaseAudioContext: Context,
    AudioBuffer: FixtureBuffer,
    AudioBufferSourceNode: FixtureSource,
  });
// The SDK's protocol layer, as far as Couch reaches it: each decrypted binary message.
class FixtureCore {
  timeSyncInfo = { synced: false };
  handleBinaryMessage(_data: ArrayBuffer) {}
}
// The SDK's own platform detection, which picks the player.
const { detectIsAndroid, detectIsIOS } = await import("@sendspin/sendspin-js");
mock.module("@sendspin/sendspin-js", () => ({
  detectIsAndroid,
  detectIsIOS,
  SendspinPlayer: FixturePlayer,
  AudioScheduler: FixtureScheduler,
  SendspinCore: FixtureCore,
}));
mock.module("../src/client/session/live-player", () => ({ LivePlayer: FixtureLivePlayer }));
mock.module("../src/client/api/client", () => ({ apiFetch: async () => {} }));
mock.module("../src/client/toasts", () => ({ failed: () => {} }));
mock.module("../src/client/session/tap-to-hear", () => ({ waitForTap: () => {} }));
// Whether this device last told Core its speaker is behind.
let soundBehind = false;
mock.module("../src/client/session/behind", () => ({
  reportBehind: ({ sound }: { sound?: boolean }) => {
    if (sound !== undefined) soundBehind = sound;
  },
}));
// This browser's storage, as Couch and the SDK share it.
const stored = new Map<string, string>();
mock.module("../src/client/session/device-id", () => ({
  storage: { getItem: (key: string) => stored.get(key) ?? null, setItem: stored.set.bind(stored) },
  deviceId: () => "opaque-device",
}));
const { listen } = await import("../src/client/session/sendspin");
mayRunWorklets(true);
Object.assign(globalThis, { AudioContext: PageContext });
const credentials = { origin: "http://localhost", token: "fixture-token" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const live = () => players.at(-1) as FixtureLivePlayer;
// This browser's user agent; a test on Android or iOS sets it.
const userAgent = navigator.userAgent;
let agent = userAgent;
Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => agent });
const onAndroid = () => {
  agent = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/158.0 Mobile";
};
// Chrome on Android asks for desktop pages: its user agent is a Linux computer's.
const { platform } = navigator;
let system = platform;
Object.defineProperty(navigator, "platform", { configurable: true, get: () => system });
afterEach(async () => {
  listen(false, false, credentials, "Fixture");
  await settle();
  stored.clear();
  agent = userAgent;
  system = platform;
  mayRunWorklets(true);
});

test("Couch's player plays all sound, except on phones and on a page that can't run a worklet", async () => {
  const sounds = [undefined, { codec: "pcm" } as const];
  const plays = async (own: boolean) => {
    for (const live of sounds) {
      listen(true, false, credentials, "Fixture", live);
      await settle();
      expect(players.at(-1)! instanceof FixtureLivePlayer).toBe(own);
      // Only a Live listener declares a need: one from a room in a group would move the whole group.
      expect(players.at(-1)!.options.minBufferMs).toBe(live && 0);
      listen(false, false, credentials, "Fixture");
      await settle();
    }
  };
  await plays(true);
  // Couch's plain HTTP address, for TVs that refuse its certificate.
  mayRunWorklets(false);
  await plays(false);
  mayRunWorklets(true);
  // On Android a context with a worklet adds delay its output timestamps miss.
  onAndroid();
  await plays(false);
  agent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36";
  await plays(true);
  system = "Linux armv81";
  await plays(false);
  // On iOS sound plays through a media element whose delay only the SDK's player allows for.
  agent =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
  await plays(false);
});

// The output plays the silence it was given: its clock is there, and Couch looks again.
const plays = (context: Context, clockMs: number) => {
  context.currentTime = clockMs / 1000;
  for (const { onended } of context.silences.splice(0)) onended?.();
};
test("the SDK's player starts relaxed sound only once its output's clock runs, by a fresh reading of it", async () => {
  useWebAudio();
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  const started = spyOn(FixtureSource.prototype, "start"),
    now = spyOn(performance, "now");
  const open = () => {
    const context = new Context(),
      scheduler = new FixtureScheduler(context as unknown as BaseAudioContext);
    scheduler.handleDecodedChunk({ serverTimeUs: serverNowUs + 1_000_000 });
    return { context, scheduler };
  };
  try {
    const { context, scheduler } = open();
    // The context says that it runs, but its output is still opening: the clock took one buffer and stands. However
    // long that lasts, no sound could be heard.
    context.currentTime = 0.011;
    for (let at = 15; at < 1500; at += 15) {
      now.mockReturnValue(at);
      scheduler.processAudioQueue(0);
    }
    expect(context.silences).toHaveLength(1);
    // The output runs: the clock leaps and goes on in steps of 20 ms.
    for (let step = 0; step < 7; step++) {
      now.mockReturnValue(1500 + 20 * step);
      plays(context, 80 + 20 * step);
    }
    // Read 15 ms after its last step.
    now.mockReturnValue(1655);
    plays(context, 220);
    expect(started).not.toHaveBeenCalled();
    now.mockReturnValue(1661);
    plays(context, 240);
    expect(started).toHaveBeenCalledTimes(1);
    expect(context.silences).toHaveLength(0);

    // Its clock moves in steps so long that eight of them would take longer than Core is ahead.
    const slow = open();
    for (const at of [0, 100, 200, 300, 400]) {
      now.mockReturnValue(2000 + at);
      if (at) plays(slow.context, at);
      else slow.scheduler.processAudioQueue(0);
      expect(started).toHaveBeenCalledTimes(1);
    }
    now.mockReturnValue(2510);
    plays(slow.context, 510);
    expect(started).toHaveBeenCalledTimes(2);
  } finally {
    started.mockRestore();
    now.mockRestore();
  }
});

test("a Firefox that can freeze over it is never asked how late its sound is", async () => {
  let asked = 0;
  const load = async (system: string, version: number) => {
    class Asked {
      get outputLatency() {
        asked++;
        return 0.03;
      }
      getOutputTimestamp() {
        asked++;
      }
    }
    Object.assign(globalThis, { AudioContext: Asked });
    agent = `Mozilla/5.0 (${system}; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
    // The page's module runs once, so each browser loads its own.
    await import(`${import.meta.dir}/../src/client/session/sendspin?${encodeURIComponent(agent)}`);
    const context = new AudioContext();
    context.getOutputTimestamp?.();
    return context.outputLatency;
  };
  try {
    for (const system of ["X11; Linux x86_64", "Macintosh; Intel Mac OS X 10.15"])
      expect(await load(system, 163)).toBe(0.04);
    expect(asked).toBe(0);
    expect(await load("X11; Linux x86_64", 164)).toBe(0.03);
    expect(await load("Windows NT 10.0; Win64; x64", 163)).toBe(0.03);
  } finally {
    Object.assign(globalThis, { AudioContext: PageContext });
  }
});

test("a Device name longer than Sendspin allows is cut between characters", async () => {
  listen(true, false, credentials, `a${"🎵".repeat(29)}`);
  await settle();
  expect(players.at(-1)!.options.clientName).toBe(`a${"🎵".repeat(15)}`);
});

test("clock-only watch reuses the player and declares nothing before it has measured", async () => {
  listen(true, true, credentials, "Fixture", { codec: "pcm" });
  await settle();
  const player = players.at(-1)!;
  expect(player.options.codecs).toEqual(["pcm"]);
  listen(false, true, credentials, "Fixture", { codec: "pcm" });
  await settle();
  expect(players.at(-1)).toBe(player);
  expect(player.options.minBufferMs).toBe(0);
  expect(player.buffers).toEqual([]);
  listen(true, true, credentials, "Fixture", { codec: "opus" });
  await settle();
  expect(player.disconnected).toBe(true);
  expect(players.at(-1)!.options.codecs).toEqual(["opus", "pcm"]);
});

// Each tick of the player's one-second sampling interval, without waiting for real seconds. The real interval never
// starts: a test that runs past a second would otherwise take samples of its own between the ticks.
async function sampling(run: () => Promise<void>) {
  const interval = spyOn(globalThis, "setInterval").mockImplementation(
    (() => 0) as unknown as typeof setInterval,
  );
  let tick: () => void;
  try {
    await run();
    tick = interval.mock.calls.at(-1)![0] as () => void;
  } finally {
    interval.mockRestore();
  }
  return (ticks: number) => {
    for (let i = 0; i < ticks; i++) tick();
  };
}

test("a room declares what it measured from a packet to its sound, also the next time it plays", async () => {
  const tick = await sampling(async () => {
    listen(true, false, credentials, "Fixture");
    await settle();
  });
  const room = live();
  // Sendspin's own 250 ms, until it has measured.
  expect(room.options.requiredLeadTimeMs).toBeUndefined();
  // One stall doesn't count, and what comes twice does. 200 ms would be more than Live may ask for.
  const seconds = [48, 3, 200, 2, 12, 4, 3];
  room.arrival = () => seconds.shift() ?? 200;
  tick(4);
  expect(room.buffers).toEqual([]);
  tick(3);
  expect(room.buffers).toEqual([27 + 48]);
  tick(2);
  expect(room.buffers).toEqual([27 + 48, 27 + 200]);
  listen(false, false, credentials, "Fixture");
  await settle();
  listen(true, false, credentials, "Fixture");
  await settle();
  expect(players.at(-1)!.options).toMatchObject({ requiredLeadTimeMs: 227, minBufferMs: 227 });
});

test("a room's need follows its own arrivals, not another tab's or an old one's, and never passes Sendspin's 5 s", async () => {
  const open = async () => {
    const tick = await sampling(async () => {
      listen(true, false, credentials, "Fixture");
      await settle();
    });
    return { tick, room: live() };
  };
  const { tick, room } = await open();
  room.arrival = () => 5017;
  tick(5);
  expect(room.buffers).toEqual([5000]);
  listen(false, false, credentials, "Fixture");
  await settle();
  // The next one starts with no more than Core sends ahead at first, and measures anew.
  const next = await open();
  expect(next.room.options).toMatchObject({ requiredLeadTimeMs: 1000, minBufferMs: 1000 });
  next.room.arrival = () => 3;
  stored.set("couch.sound-need", "30");
  next.tick(5);
  expect(next.room.buffers).toEqual([30]);
});

test("a new Live source or a new Join starts its own need again", async () => {
  const settings = { codec: "pcm", sourceId: "first" } as const;
  const tick = await sampling(async () => {
    listen(true, false, credentials, "Fixture", settings);
    await settle();
  });
  const first = live();
  first.output = 201;
  tick(5);
  // The output reading alone: the player has no scheduling batch.
  expect(first.buffers).toEqual([201]);
  listen(true, false, credentials, "Fixture", { ...settings, sourceId: "second" });
  await settle();
  expect(first.disconnected).toBe(true);
  expect(players.at(-1)!.options.minBufferMs).toBe(0);
  listen(false, false, credentials, "Fixture");
  await settle();
  listen(true, false, credentials, "Fixture", settings);
  await settle();
  expect(players.at(-1)!.options.minBufferMs).toBe(0);
});

test("a codec change keeps the Media Session that Couch set when a player's destroy clears it", async () => {
  const mediaSession = { metadata: null as unknown, playbackState: "none" };
  const original = FixturePlayer.prototype.destroy;
  // The SDK's destroy() resets Media Session for its own page.
  FixturePlayer.prototype.destroy = function () {
    this.disconnected = true;
    mediaSession.metadata = null;
    mediaSession.playbackState = "none";
  };
  Object.defineProperty(navigator, "mediaSession", { configurable: true, value: mediaSession });
  try {
    listen(true, false, credentials, "Fixture", { codec: "pcm" });
    await settle();
    const first = players.at(-1)!;
    const metadata = { title: "Concert" };
    Object.assign(mediaSession, { metadata, playbackState: "playing" });
    listen(true, false, credentials, "Fixture", { codec: "opus" });
    await settle();
    expect(first.disconnected).toBe(true);
    expect(players.at(-1)).not.toBe(first);
    expect(mediaSession).toEqual({ metadata, playbackState: "playing" });
  } finally {
    FixturePlayer.prototype.destroy = original;
    delete (navigator as { mediaSession?: unknown }).mediaSession;
  }
});

// The SDK's player's first five seconds: Core sends it 50 chunks a second stamped a second past
// their capture, each reaching it `late(chunk)` ms after Core sent it. It measures them and plays
// none, then Core clears its stream to place it at the need it declared.
async function measure(
  tick: (ticks: number) => void,
  scheduler: FixtureScheduler,
  late: (chunk: number) => number = () => 0.4,
) {
  const core = new FixtureCore();
  for (let second = 0; second < measuring; second++) {
    for (let chunk = 0; chunk < 50; chunk++) {
      serverNowUs += 20_000;
      const stampUs = serverNowUs + 1_000_000,
        header = new DataView(new ArrayBuffer(13));
      header.setUint8(0, 4);
      header.setBigInt64(1, BigInt(stampUs));
      header.setUint32(9, Math.round((1000 + late(second * 50 + chunk)) * 1000));
      core.handleBinaryMessage(header.buffer);
      scheduler.handleDecodedChunk({ serverTimeUs: stampUs });
    }
    tick(1);
  }
  expect(scheduler.queue).toEqual([]);
  scheduler.clearBuffers();
}

const join = (origin = credentials.origin) =>
  sampling(async () => {
    listen(true, false, { ...credentials, origin }, "Fixture", { codec: "pcm" });
    await settle();
  });
const leave = async () => {
  listen(false, false, credentials, "Fixture");
  await settle();
};

test("a listener steps as late as the loss its player counted, never for a second it couldn't count", async () => {
  const tick = await join();
  const player = live();
  tick(measuring + 10);
  expect(player.buffers).toEqual([27]);
  // Seconds the context didn't run throughout, however much they lost.
  player.next = () => undefined;
  tick(10);
  expect(player.buffers).toEqual([27]);
  // Chunks reach the worklet 17 ms after they were due, in two spells two clean seconds apart: a
  // 20 ms step.
  const late = { ...clean, lost: 200, lateMs: 17 };
  player.next = () => late;
  tick(1);
  player.next = () => clean;
  tick(2);
  expect(player.buffers).toEqual([27]);
  player.next = () => late;
  tick(1);
  expect(player.buffers).toEqual([27, 47]);
  // Core sends its chunks a step further ahead: it applied the step. The same loss still runs in
  // every second after it: once three seconds show that, another 20 ms step.
  player.next = () => ({ ...late, sendAheadMs: 115 });
  tick(3);
  expect(player.buffers).toEqual([27, 47]);
  tick(1);
  expect(player.buffers).toEqual([27, 47, 67]);
  // Its next listen learns its own steps: it starts at its need, whatever an older Couch stored.
  await leave();
  stored.set("couch.live-steps:http://localhost", JSON.stringify({ steps: 2, spare: 0 }));
  (await join())(measuring);
  expect(live().buffers).toEqual([27]);
  // What the player corrects its output by, it declares at once.
  live().output = 30;
  live().onCorrected();
  expect(live().buffers).toEqual([27, 30]);
});

test("a Live listener is behind while it loses chunks in most of the last 5 seconds", async () => {
  const tick = await join();
  const player = live();
  tick(measuring + 10);
  player.next = () => ({ ...clean, lost: 3, lateMs: 17 });
  tick(2);
  expect(soundBehind).toBe(false);
  tick(1);
  expect(soundBehind).toBe(true);
  player.next = () => clean;
  tick(2);
  expect(soundBehind).toBe(true);
  tick(1);
  expect(soundBehind).toBe(false);
});

test("loss with no lateness, the sound running out early, steps 10 ms", async () => {
  const tick = await join();
  const player = live();
  tick(measuring + 10);
  player.next = () => ({ ...clean, lost: 1 });
  tick(1);
  player.next = () => clean;
  tick(1);
  expect(player.buffers).toEqual([27]);
  player.next = () => ({ ...clean, lost: 1 });
  tick(1);
  expect(player.buffers).toEqual([27, 37]);
});

// On Android, Live plays with the SDK's player, whose lost chunks Couch counts itself (live-loss.ts).
test("a listener steps for chunks it received and couldn't play, not for chunks Core never sent", async () => {
  useWebAudio();
  onAndroid();
  const tick = await sampling(async () => {
    listen(true, false, credentials, "Fixture", { codec: "pcm" });
    await settle();
  });
  const player = players.at(-1)!,
    context = new Context(),
    scheduler = new FixtureScheduler(context as unknown as BaseAudioContext),
    outputUs = player.syncInfo.outputLatencyMs * 1000;
  scheduler.initAudioContext();
  const core = new FixtureCore();
  await measure(tick, scheduler);
  // A second of 50 chunks, each arriving `aheadMs` before its stamp and sent `sendAheadMs` before
  // it; the player's batch runs after each (busy: only after the second's sample).
  const second = async (chunks: number, aheadMs: number, busy = false, sendAheadMs = 95) => {
    for (let chunk = 0; chunk < chunks; chunk++) {
      serverNowUs += 20_000;
      const header = new DataView(new ArrayBuffer(13));
      header.setUint8(0, 4);
      header.setBigInt64(1, BigInt(serverNowUs + aheadMs * 1000));
      header.setUint32(9, sendAheadMs * 1000);
      core.handleBinaryMessage(header.buffer);
      scheduler.handleDecodedChunk({ serverTimeUs: serverNowUs + aheadMs * 1000 });
      await settle();
      if (!busy) scheduler.processAudioQueue(outputUs);
    }
    serverNowUs += chunks ? 0 : 1_000_000;
    tick(1);
    if (busy) scheduler.processAudioQueue(outputUs);
  };
  for (let i = 0; i < 10; i++) await second(50, 100);
  // Its own need: output 27 + the player's batch 15, read twice the same.
  expect(player.buffers).toEqual([42]);
  // Core sends nothing (its input stalled, or what it had was already late).
  for (let i = 0; i < 10; i++) await second(0, 0);
  // A busy page holds chunks past the sample, but starts them before their starts pass: not lost.
  for (let i = 0; i < 10; i++) await second(50, 1100, true);
  expect(player.buffers).toEqual([42]);
  // A stream clear discards what the player held: not lost either.
  for (let i = 0; i < 10; i++) {
    for (let chunk = 0; chunk < 50; chunk++)
      scheduler.handleDecodedChunk({ serverTimeUs: (serverNowUs += 20_000) + 100_000 });
    scheduler.clearBuffers();
    tick(1);
  }
  expect(player.buffers).toEqual([42]);
  // Chunks whose starts fell while the context was suspended between two samples: not lost.
  for (let i = 0; i < 10; i++) {
    context.suspendFor(() => {
      for (let chunk = 0; chunk < 50; chunk++)
        scheduler.handleDecodedChunk({ serverTimeUs: (serverNowUs += 20_000) + 10_000 });
    });
    await second(0, 0);
  }
  expect(player.buffers).toEqual([42]);
  // Chunks arrive after their starts in two spells (the first counted over two samples), two clean
  // seconds apart. Each arrives 10 ms before its stamp, 17 ms after its start (output 27): a 20 ms
  // step, asked of Core 10 ms at a time.
  await second(50, 10);
  for (let i = 0; i < 3; i++) await second(50, 100);
  expect(player.buffers).toEqual([42]);
  await second(50, 10);
  expect(player.buffers).toEqual([42, 52]);
  // Core applies the first part, and the player slews to it: no second part until it's within 8 ms.
  player.syncInfo.syncErrorMs = -10;
  for (let i = 0; i < 2; i++) await second(50, 10, false, 105);
  expect(player.buffers).toEqual([42, 52]);
  player.syncInfo.syncErrorMs = -5;
  await second(50, 10, false, 105);
  expect(player.buffers).toEqual([42, 52, 62]);
  // Core sends its chunks the whole step further ahead and the player slewed to it. The same loss
  // still runs in every second after it: once three seconds show that, the next step's first part.
  for (let i = 0; i < 4; i++) await second(50, 10, false, 115);
  expect(player.buffers).toEqual([42, 52, 62]);
  await second(50, 10, false, 115);
  expect(player.buffers).toEqual([42, 52, 62, 72]);
  // Its next listen learns its own steps: it starts at its need, whatever an older Couch stored.
  await leave();
  stored.set("couch.live-steps:http://localhost", JSON.stringify({ steps: 2, spare: 0 }));
  const again = new FixtureScheduler(context as unknown as BaseAudioContext);
  await measure(await join(), again);
  expect(players.at(-1)!.buffers).toEqual([42]);
});

test("a listener steps when its player runs dry holding chunks, not for a gap Core left or a late arrival", async () => {
  useWebAudio();
  onAndroid();
  const tick = await sampling(async () => {
    listen(true, false, credentials, "Fixture", { codec: "pcm" });
    await settle();
  });
  const player = players.at(-1)!,
    context = new Context(),
    scheduler = new FixtureScheduler(context as unknown as BaseAudioContext);
  scheduler.initAudioContext();
  await measure(tick, scheduler);
  // The context's clock is the synced clock here. Each 20 ms chunk is received 100 ms before its
  // stamp, and the player starts it where the one before it ended.
  let stampUs = serverNowUs + 100_000,
    end = 0;
  const play = (startAt?: number) => {
    const { buffer } = scheduler.queue.shift()!;
    const source = Object.assign(new FixtureSource(context), { buffer });
    const when = startAt ?? (end || context.currentTime + 0.05);
    source.start(when);
    end = when + buffer.duration;
  };
  // One second, with at most one fault in it:
  // - dry: the batch runs 5 ms after the last chunk ended, though it held the next one;
  // - gap: Core sent nothing for one chunk, and the next starts after a silence;
  // - late: the next chunk is received only after the last one ended.
  const second = (fault?: "dry" | "gap" | "late") => {
    for (let chunk = 0; chunk < 50; chunk++) {
      const faulty = chunk === 25 ? fault : undefined;
      if (faulty === "gap") stampUs += 20_000;
      serverNowUs = stampUs - 100_000;
      context.currentTime = faulty === "late" ? end + 0.005 : serverNowUs / 1e6;
      scheduler.handleDecodedChunk({ serverTimeUs: stampUs });
      stampUs += 20_000;
      if (faulty === undefined) play();
      else {
        context.currentTime = end + 0.005;
        play(context.currentTime + 0.01);
      }
    }
    tick(1);
  };
  for (let i = 0; i < 10; i++) second();
  expect(player.buffers).toEqual([42]);
  for (const fault of ["gap", undefined, "late", undefined, "gap", undefined, "late"] as const)
    second(fault);
  for (let i = 0; i < 10; i++) second();
  expect(player.buffers).toEqual([42]);
  // Two dry-outs in ten seconds: loss that recurs.
  second("dry");
  second();
  expect(player.buffers).toEqual([42]);
  second("dry");
  expect(player.buffers).toEqual([42, 52]);
});

test("chunks a guarded cutover discards never count, even when a sample comes before the next start", async () => {
  useWebAudio();
  onAndroid();
  const tick = await join();
  const player = players.at(-1)!,
    context = new Context(),
    scheduler = new FixtureScheduler(context as unknown as BaseAudioContext),
    outputUs = player.syncInfo.outputLatencyMs * 1000;
  scheduler.initAudioContext();
  await measure(tick, scheduler);
  // Chunks received 100 ms before their stamps, so each starts 73 ms after it arrives. A cutover
  // ten chunks before the sample discards them all, the first one's start over 100 ms before the
  // sample; the player starts its next chunk only in the next second.
  const second = (cutoverAt?: number) => {
    for (let chunk = 0; chunk < 50; chunk++) {
      serverNowUs += 20_000;
      context.currentTime = serverNowUs / 1e6;
      scheduler.handleDecodedChunk({ serverTimeUs: serverNowUs + 100_000 });
      if (chunk === cutoverAt) scheduler.performGuardedCutover();
      scheduler.processAudioQueue(outputUs);
    }
    tick(1);
  };
  for (let i = 0; i < 10; i++) second();
  expect(player.buffers).toEqual([42]);
  // Two cutovers in ten seconds: two spells, were their discards lost.
  second(40);
  for (let i = 0; i < 4; i++) second();
  second(40);
  for (let i = 0; i < 60; i++) second();
  expect(player.buffers).toEqual([42]);
});

test("a clean wired listener starts at its bare need, and one stall while it measures doesn't move it", async () => {
  const tick = await join();
  const player = live();
  // Its LAN and decoding take under a millisecond; one second stalled 300 ms. Its worklet holds
  // nothing while it measures, so nothing counts as lost.
  const arrivals = [0.4, 0.3, 300, 0.2, 0.3];
  player.arrival = () => arrivals.shift();
  player.next = () => ({ ...clean, lost: 200, lateMs: 300 });
  tick(measuring - 1);
  expect(player.buffers).toEqual([]);
  tick(1);
  expect(player.buffers).toEqual([27]);
  player.next = () => clean;
  tick(60);
  expect(player.buffers).toEqual([27]);
});

test("a listener whose arrivals have a 60 ms tail starts at a placement covering it", async () => {
  useWebAudio();
  onAndroid();
  const tick = await join();
  const player = players.at(-1)!,
    context = new Context(),
    scheduler = new FixtureScheduler(context as unknown as BaseAudioContext),
    outputUs = player.syncInfo.outputLatencyMs * 1000;
  scheduler.initAudioContext();
  // Every tenth chunk reaches it 60 ms after Core sent it, the rest 2 ms.
  const late = (chunk: number) => (chunk % 10 ? 2 : 60);
  await measure(tick, scheduler, late);
  // Output 27 + the player's batch 15 + the 60 ms its chunks took at most in most seconds.
  expect(player.buffers).toEqual([102]);
  // Core places it there and its chunks keep arriving the same way: none is late, and it never
  // steps. At its bare need of 42, every tenth chunk would arrive 18 ms after its start.
  const core = new FixtureCore();
  for (let second = 0; second < 60; second++) {
    for (let chunk = 0; chunk < 50; chunk++) {
      serverNowUs += 20_000;
      const sendAheadMs = 102,
        stampUs = serverNowUs + sendAheadMs * 1000,
        header = new DataView(new ArrayBuffer(13));
      header.setUint8(0, 4);
      header.setBigInt64(1, BigInt(stampUs));
      header.setUint32(9, sendAheadMs * 1000);
      core.handleBinaryMessage(header.buffer);
      const lateMs = late(chunk);
      serverNowUs += lateMs * 1000;
      scheduler.handleDecodedChunk({ serverTimeUs: stampUs });
      scheduler.processAudioQueue(outputUs);
      serverNowUs -= lateMs * 1000;
    }
    tick(1);
  }
  expect(player.buffers).toEqual([102]);
});
