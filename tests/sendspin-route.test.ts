import { afterEach, expect, mock, spyOn, test } from "bun:test";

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
  // What the SDK's latency tracker would start from: it reads that as it's made.
  storedLatencyUs = parseFloat(stored.get("sendspin-output-latency-us") ?? "");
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
  leads: number[] = [];
  setRequiredLeadTimeMs(value: number) {
    this.leads.push(value);
  }
  // Every player keeps this device's Earlier in the SDK's storage, whoever sets it.
  setSyncDelay(value: number) {
    stored.set("sendspin-static-delay-ms-v2", String(value));
  }
  getCurrentServerTimeUs() {
    return serverNowUs;
  }
}
// Couch's own player, as far as the route reads it: its output, how late a group's chunks arrived, and how often Live
// fell silent in a second.
class FixtureLivePlayer extends FixturePlayer {
  // How late the latest chunk of each second arrived (ms).
  arrival: () => number | undefined = () => 0.4;
  silences = 0;
  outputMs() {
    return 27;
  }
  reported = 0;
  reportedMs() {
    return this.reported;
  }
  sampleArrival() {
    return this.arrival();
  }
  sampleLoss(counted: boolean) {
    return counted ? this.silences : undefined;
  }
}
// The SDK's scheduler, as far as Couch reaches it: it makes each decoded chunk a buffer and, in a
// batch, starts it (as a copy when it corrects it by a sample) or drops it if its start passed.
class FixtureScheduler {
  queue: { buffer: AudioBuffer; stampUs: number }[] = [];
  // A test starts what it holds itself, or gives it the starts of a batch.
  holds = false;
  // Or lets the SDK's own scheduler do the batch.
  sdk?: () => void;
  starts: { when: number; speed: number; frames: number }[] = [];
  // The SDK's allowance for what an output doesn't tell, on iOS.
  unreportedOutputLatencySec = 0;
  constructor(readonly context: Omit<BaseAudioContext, "currentTime"> & { currentTime: number }) {}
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
  // outputUs: FixturePlayer's output latency.
  processAudioQueue(outputUs = 27_000) {
    if (this.holds) return;
    if (this.sdk) return this.sdk();
    for (const { when, speed, frames } of this.starts.splice(0)) {
      const source = new AudioBufferSourceNode(this.context);
      source.buffer = this.context.createBuffer(2, frames, 48_000);
      source.playbackRate.value = speed;
      source.start(when, 0);
    }
    for (const [index, { buffer, stampUs }] of this.queue.splice(0).entries()) {
      if (stampUs - outputUs < serverNowUs) continue;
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
  baseLatency = 128 / 48_000;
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
// What the browser was asked to play, once Couch has seen it. As Chrome does, a source keeps the first speed it was
// given for its first block, unless that was taken back.
let played: {
  when: number;
  offset: number;
  frames: number;
  speed: number;
  firstSpeed: number;
}[] = [];
class FixtureSource {
  buffer?: FixtureBuffer;
  private speeds: number[] = [];
  playbackRate = Object.defineProperty(
    {
      cancelScheduledValues: () => (this.speeds = []),
      setValueAtTime: (speed: number, _at: number) => this.speeds.push(Math.fround(speed)),
    } as unknown as AudioParam,
    "value",
    {
      get: () => this.speeds.at(-1) ?? 1,
      set: (speed) => {
        this.speeds.push(Math.fround(speed));
      },
    },
  );
  constructor(readonly context: Context) {}
  start(when = 0, offset = 0) {
    const [firstSpeed = 1] = this.speeds;
    const { value: speed } = this.playbackRate;
    played.push({ when, offset, frames: this.buffer?.length ?? 0, speed, firstSpeed });
  }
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
const { AudioScheduler, SendspinCore } = await import("@sendspin/sendspin-js");
mock.module("@sendspin/sendspin-js", () => ({
  SendspinPlayer: FixturePlayer,
  AudioScheduler: FixtureScheduler,
  SendspinCore: FixtureCore,
}));
mock.module("../src/client/session/live-player", () => ({ LivePlayer: FixtureLivePlayer }));
// What the browser tells of the page's requests.
let requested = (_requests: object[]) => {};
class FixtureObserver {
  constructor(told: (list: { getEntries: () => object[] }) => void) {
    requested = (requests) => told({ getEntries: () => requests });
  }
  observe() {}
}
Object.assign(globalThis, {
  fetch: async () => new Response(),
  PerformanceObserver: FixtureObserver,
});
mock.module("../src/client/toasts", () => ({ failed: () => {} }));
// What a tap does while the page waits for one.
let tap: (() => void) | null = null;
mock.module("../src/client/session/tap-to-hear", () => ({
  waitForTap: (hear: typeof tap) => (tap = hear),
}));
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
const { forgetCoreAnswers } = await import("../src/client/api/client");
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
let maxTouchPoints = 0;
Object.defineProperty(navigator, "maxTouchPoints", { get: () => maxTouchPoints });
afterEach(async () => {
  listen(false, false, credentials, "Fixture");
  await settle();
  interval?.mockRestore();
  interval = undefined;
  stored.clear();
  agent = userAgent;
  system = platform;
  maxTouchPoints = 0;
  mayRunWorklets(true);
  played = [];
});

test("Couch's player plays all sound, except a group's on phones and on a page that can't run a worklet", async () => {
  const sounds = [undefined, { codec: "pcm" } as const];
  const plays = async (own: boolean) => {
    for (const live of sounds) {
      listen(true, false, credentials, "Fixture", live);
      await settle();
      expect(players.at(-1)! instanceof FixtureLivePlayer).toBe(own || !!live);
      // Live finds its place itself. A need from a room in a group would move the whole group.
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
  system = "iPhone";
  agent =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
  await plays(false);
  // An iPad says it's a Mac, but has a touch screen.
  system = "MacIntel";
  agent =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15";
  await plays(true);
  maxTouchPoints = 5;
  await plays(false);
});

// The most the SDK's own player strays from normal speed over 0.1 s, once chunks are stamped 5 ms later.
function strays(correctionThresholds: unknown, frames: number) {
  const from = performance.now() * 1000 + 300_000;
  const scheduler = new AudioScheduler({
    stateManager: { isPlaying: true, isChunkLive: () => true, resetStreamAnchors() {} },
    timeFilter: {
      is_synchronized: true,
      error: 0,
      drift: 0,
      computeClientTime: (us: number) => us,
    },
    correctionThresholds,
  } as never);
  const speeds: number[] = [];
  const createBuffer = (channels: number, length: number, sampleRate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    const getChannelData = (channel: number) => data[channel];
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData,
    };
  };
  const createBufferSource = () => ({
    buffer: { length: 0 },
    playbackRate: { value: 1 },
    connect() {},
    stop() {},
    start() {
      speeds.push((frames * this.playbackRate.value) / this.buffer.length);
    },
  });
  Object.assign(scheduler, {
    audioContext: { state: "running", currentTime: 0, createBuffer, createBufferSource },
    gainNode: {},
  });
  for (let i = 0; i * frames < 96_000; i++)
    scheduler.handleDecodedChunk({
      generation: 1,
      serverTimeUs: Math.round(from + (i * frames * 1e6) / 48_000) + (i < 20 ? 0 : 5000),
      sampleRate: 48_000,
      samples: [new Float32Array(frames), new Float32Array(frames)],
    });
  scheduler["processAudioQueue"]();
  scheduler.clearBuffers();
  const window = Math.ceil(4800 / frames);
  return Math.max(
    ...speeds
      .slice(window)
      .map((_, i) =>
        Math.abs(speeds.slice(i, i + window).reduce((sum, speed) => sum + speed, 0) / window - 1),
      ),
  );
}
test("the SDK's player stays within the 0.5 % Sendspin lets a player stray from normal speed", async () => {
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  const { correctionThresholds } = players.at(-1)!.options;
  // Short chunks and long ones.
  for (const frames of [128, 2880])
    expect(strays(correctionThresholds, frames)).toBeLessThan(0.0031);
  // The same on Couch's plain HTTP address.
  listen(false, false, credentials, "Fixture");
  await settle();
  agent = userAgent;
  mayRunWorklets(false);
  listen(true, false, credentials, "Fixture");
  await settle();
  expect(players.at(-1)!.options.correctionThresholds).toEqual(correctionThresholds);
});

// Eight steps of the output's clock, after which relaxed sound starts.
const clockSteps = (scheduler: FixtureScheduler) => {
  for (let step = 0; step < 8; step++) {
    scheduler.context.currentTime = 1 + performance.now() / 1000;
    scheduler.processAudioQueue();
  }
  scheduler.context.currentTime = 0;
};
test("the SDK's player starts each chunk on the frame after the last one, however often it changes its speed", async () => {
  useWebAudio();
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  // A group's Opus and PCM, and shorter ones.
  for (const frames of [2880, 4800, 240, 128]) {
    const scheduler = new FixtureScheduler(new Context() as unknown as BaseAudioContext),
      speeds = [1, 1.003, 1.003, 1, 0.997, 0.997, 0.997, 1.003, 1, 1];
    // As scheduler.js chains them: from where the last one ends, between two frames.
    let when = 0.0101;
    const asked = Array.from({ length: 400 }, (_, i) => {
      const chunk = { when, speed: speeds[Math.floor(i / 7) % speeds.length]!, frames };
      when += frames / 48_000 / chunk.speed;
      return chunk;
    });
    clockSteps(scheduler);
    played = [];
    scheduler.starts = [...asked];
    scheduler.processAudioQueue();
    expect(played).toHaveLength(400);
    for (const [i, chunk] of played.entries()) {
      const from = chunk.when * 48_000;
      expect(Math.abs(from - Math.round(from))).toBeLessThan(1e-6);
      // Never further from the player's own place than a frame, and at one speed from its first block on.
      expect(Math.abs(from - asked[i]!.when * 48_000)).toBeLessThan(1);
      expect(chunk.firstSpeed).toBe(chunk.speed);
      // It ends with the frame before the next one's first: as many frames as its speed needs to get through it.
      const next = played[i + 1];
      if (next) expect(Math.ceil(frames / chunk.speed)).toBe(Math.round(next.when * 48_000 - from));
    }
  }
  // Nothing else that this page plays is touched.
  const other = new FixtureSource(new Context());
  other.buffer = new FixtureBuffer(100);
  other.playbackRate.value = 1.5;
  other.start(0.00001);
  expect(played.at(-1)).toMatchObject({ when: 0.00001, speed: 1.5 });
});

test("a chunk of which a new Sync delay leaves less than a frame is left out, without a gap", async () => {
  useWebAudio();
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  for (const rest of [0.000001, 0.19, 0.5, 0.99, 1.01, 1.4]) {
    const context = new Context(),
      batch = new FixtureScheduler(context as unknown as BaseAudioContext);
    // How much later than at first a stamp is due (µs), as clock sync goes on.
    let laterUs = 0;
    const sdk = new AudioScheduler({
      stateManager: { isPlaying: true, isChunkLive: () => true, resetStreamAnchors() {} },
      timeFilter: {
        is_synchronized: true,
        error: 0,
        drift: 0,
        computeClientTime: (us: number) => us + laterUs,
      },
    } as never);
    sdk["clockSource"].getTimingSnapshot = () => ({
      audioContextTimeSec: 0,
      audioContextRawTimeSec: 0,
      nowMs: 1000,
      nowUs: 1e6,
    });
    const createBufferSource = () =>
      Object.assign(new FixtureSource(context), { connect() {}, stop() {} });
    Object.assign(sdk, { audioContext: Object.assign(context, { createBufferSource }) });
    Object.assign(sdk, { gainNode: {}, emitStatusLog() {} });
    for (let i = 0; i < 32; i++) {
      const buffer = new FixtureBuffer(2880) as unknown as AudioBuffer;
      sdk["audioBufferQueue"].push({ serverTime: 1_070_000 + i * 60_000, buffer, generation: 1 });
    }
    clockSteps(batch);
    batch.sdk = () => sdk["processAudioQueue"]();
    batch.processAudioQueue();
    // One chunk's length sooner: of the first one it schedules again, what the clock moved is left.
    laterUs = rest / 0.048;
    played = [];
    batch.sdk = () => sdk.setSyncDelay(60);
    batch.processAudioQueue();
    sdk.clearBuffers();
    expect(played.length).toBeGreaterThan(20);
    const [first, second] = played as [(typeof played)[0], (typeof played)[0]];
    const frames = Math.round((second.when - first.when) * 48_000);
    // Browsers play nothing of such a rest, so the next chunk starts in its place.
    expect(frames).toBe(rest < 1 ? 0 : 1);
    if (rest < 1) expect(first.offset).toBe(0.06);
    else expect(first.speed).toBeCloseTo(rest, 3);
    expect(second.speed).toBeCloseTo(1, 3);
  }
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

test("on Automatic Couch's Live player offers PCM first only when Core has answered quickly", async () => {
  // What it offers after these requests to Core, since the page connected, as the browser tells them.
  const offers = async (...requests: Partial<PerformanceResourceTiming>[]) => {
    forgetCoreAnswers();
    const startTime = performance.now(),
      name = `${credentials.origin}/api/build`;
    requested(
      requests.map((request) => ({
        name,
        startTime,
        requestStart: 100,
        transferSize: 300,
        ...request,
      })),
    );
    listen(false, false, credentials, "Fixture");
    listen(true, false, credentials, "Fixture", { codec: "auto" });
    await settle();
    return players.at(-1)!.options.codecs;
  };
  const near = { responseStart: 104 },
    far = { responseStart: 140 },
    pcm = ["pcm", "opus"],
    opus = ["opus", "pcm"];
  try {
    expect(await offers(near, far)).toEqual(pcm);
    // Through a VPN 10 ms away.
    expect(await offers({ responseStart: 112 }, far)).toEqual(opus);
    // From the cache or canceled, refused, and a file: none says how far Core is.
    expect(await offers({ ...near, transferSize: 0 })).toEqual(opus);
    expect(await offers({ ...near, responseStatus: 503 })).toEqual(opus);
    expect(await offers({ ...near, name: `${credentials.origin}/index.js` })).toEqual(opus);
    expect(await offers()).toEqual(opus);
    // From before the page connected again: it went to where the page was.
    expect(await offers({ ...near, startTime: performance.now() - 1000 })).toEqual(opus);
    // Without a worklet it's the SDK's own order: Opus first.
    mayRunWorklets(false);
    expect(await offers(near)).toBeUndefined();
    mayRunWorklets(true);
    onAndroid();
    expect(await offers(near)).toBeUndefined();
  } finally {
    mayRunWorklets(true);
    agent = userAgent;
  }
});

test("clock-only watch reuses the player, and a codec change replaces it", async () => {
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

// Each tick of the player's sampling interval, without waiting for real time: the real interval never starts.
let interval: ReturnType<typeof spyOn<typeof globalThis, "setInterval">> | undefined;
async function sampling(run: () => Promise<void>) {
  interval ??= spyOn(globalThis, "setInterval").mockImplementation(
    (() => 0) as unknown as typeof setInterval,
  );
  await run();
  const tick = interval.mock.calls.at(-1)![0] as () => void;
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

// A phone that joins a group, or Live, and what reaches it: each packet as late as a test says (ms).
async function openPhone(live?: { codec: "pcm" }, play = listen) {
  useWebAudio();
  onAndroid();
  const tick = await sampling(async () => {
    play(true, false, credentials, "Fixture", live);
    await settle();
  });
  const phone = players.at(-1)!,
    context = Object.assign(new Context(), { baseLatency: 1024 / 48_000, outputLatency: 0.2067 }),
    scheduler = new FixtureScheduler(context as unknown as BaseAudioContext),
    core = new FixtureCore();
  scheduler.holds = true;
  phone.syncInfo.outputLatencyMs = 228;
  const arrives = (lateMs: number) => {
    serverNowUs += 1_000_000;
    const stampUs = serverNowUs + 2_000_000,
      header = new DataView(new ArrayBuffer(13));
    header.setUint8(0, 4);
    header.setBigInt64(1, BigInt(stampUs));
    header.setUint32(9, (2000 + lateMs) * 1000);
    core.handleBinaryMessage(header.buffer);
    return { serverTimeUs: stampUs };
  };
  const second = (lateMs: number) => {
    scheduler.handleDecodedChunk(arrives(lateMs));
    tick(1);
  };
  return { phone, context, scheduler, arrives, second };
}
// Its latency, a callback and a block its render clock runs ahead, the player's batch, and the lateness that came back.
const phoneNeed = (lateMs: number) => Math.ceil(228 + 1000 * (1152 / 48_000) + 15 + lateMs);

test("an Earlier counts for the output it was set on, and comes back with it", async () => {
  const earlier = () => Number(stored.get("sendspin-static-delay-ms-v2") ?? 0);
  // One device in a group: what its outputs report while they play (ms), one report a second.
  const open = async (isPhone: boolean) => {
    if (isPhone) {
      const { phone, context, second } = await openPhone();
      const report = (ms: number) => {
        context.outputLatency = ms / 1000;
        second(5);
      };
      return { player: phone, report };
    }
    const tick = await sampling(async () => {
      listen(true, false, credentials, "Fixture");
      await settle();
    });
    const player = live();
    const report = (ms: number) => {
      player.reported = ms;
      tick(1);
    };
    return { player, report };
  };
  for (const { isPhone, wired, headphones, other } of [
    // Their reports wander, as Chrome's on Linux and one phone's do.
    {
      isPhone: false,
      wired: [40, 40, 32, 24, 24, 24, 16, 24],
      headphones: [208, 200, 208],
      other: [120],
    },
    { isPhone: true, wired: [200, 208, 192, 208], headphones: [368, 352, 376], other: [40] },
  ]) {
    // Set before Couch kept one for each output.
    stored.clear();
    stored.set("sendspin-static-delay-ms-v2", "40");
    let { player, report } = await open(isPhone);
    const plays = (reports: number[]) => {
      for (let i = 0; i < 12; i++) report(reports[i % reports.length]!);
      return earlier();
    };
    // It isn't open yet.
    expect(plays([0])).toBe(40);
    expect(plays(wired)).toBe(40);
    // Nobody set one for these yet.
    expect(plays(headphones)).toBe(40);
    player.setSyncDelay(180);
    expect(plays(headphones)).toBe(180);
    expect(plays(wired)).toBe(40);
    expect(plays(other)).toBe(40);
    expect(plays(headphones)).toBe(180);
    // The next player knows them, too.
    await leave();
    ({ player, report } = await open(isPhone));
    expect(plays(wired)).toBe(40);
    player.setSyncDelay(0);
    expect(plays(wired)).toBe(0);
    // Set just as the output changes.
    report(headphones[0]!);
    player.setSyncDelay(90);
    expect(plays(headphones)).toBe(90);
    expect(plays(wired)).toBe(0);
    // Set just before the page goes.
    player.setSyncDelay(130);
    await leave();
    ({ player, report } = await open(isPhone));
    expect(plays(wired)).toBe(130);
    expect(plays(headphones)).toBe(90);
    await leave();
  }
});

test("a reading between two outputs keeps the one in use, and forgets neither", async () => {
  stored.set("couch.earliers", "[[48,20],[120,70]]");
  stored.set("sendspin-static-delay-ms-v2", "70");
  const tick = await sampling(async () => {
    listen(true, false, credentials, "Fixture");
    await settle();
  });
  const plays = (ms: number) => {
    live().reported = ms;
    tick(6);
    return stored.get("sendspin-static-delay-ms-v2");
  };
  expect(plays(90)).toBe("70");
  expect(plays(40)).toBe("20");
  expect(plays(90)).toBe("20");
  live().setSyncDelay(30);
  expect(plays(90)).toBe("30");
  expect(plays(150)).toBe("70");
});

test("an Earlier stays where the browser tells nothing of its output, in Live, and where another tab is heard", async () => {
  for (const [reported, format, isHeard] of [
    [0, undefined, true],
    [208, { codec: "pcm" } as const, true],
    [208, undefined, false],
  ] as const) {
    stored.set("couch.earliers", "[[208,180],[24,40]]");
    stored.set("sendspin-static-delay-ms-v2", "40");
    const tick = await sampling(async () => {
      listen(true, false, credentials, "Fixture", format);
      await settle();
      listen(isHeard, !isHeard, credentials, "Fixture", format);
      await settle();
    });
    live().reported = reported;
    tick(12);
    expect(stored.get("sendspin-static-delay-ms-v2")).toBe("40");
    expect(stored.get("couch.earliers")).toBe("[[208,180],[24,40]]");
    await leave();
  }
});

test("the SDK keeps a device's Earlier where Couch looks for it", () => {
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: stored.set.bind(stored),
  };
  new SendspinCore({ url: "ws://localhost", storage }).setSyncDelay(40);
  expect(stored.get("sendspin-static-delay-ms-v2")).toBe("40");
});

test("a room declares what it needs also when what it kept of its outputs is damaged", async () => {
  for (const damaged of ["{", "{}", "[null]"]) {
    stored.clear();
    stored.set("couch.earliers", damaged);
    stored.set("sendspin-static-delay-ms-v2", "70");
    const tick = await sampling(async () => {
      listen(true, false, credentials, "Fixture");
      await settle();
    });
    live().reported = 24;
    tick(6);
    expect(live().buffers).toHaveLength(1);
    expect(stored.get("sendspin-static-delay-ms-v2")).toBe("70");
    await leave();
  }
});

test("a player never starts from the output latency that the one before it stored", async () => {
  const phones = [
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/158.0 Mobile",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  ];
  for (agent of phones)
    for (const live of [undefined, { codec: "pcm" } as const]) {
      stored.set("sendspin-output-latency-us", "228000");
      listen(true, false, credentials, "Fixture", live);
      await settle();
      expect(players.at(-1)!.storedLatencyUs).toBeNaN();
      // What it measures itself it may store.
      stored.set("sendspin-output-latency-us", "87000");
      await settle();
      expect(stored.get("sendspin-output-latency-us")).toBe("87000");
      await leave();
    }
});

test("a phone in a group declares its own output and lateness, not Sendspin's 250 ms", async () => {
  const { phone, context, second } = await openPhone();
  // Its output hasn't told its latency yet.
  context.outputLatency = 0;
  for (let i = 0; i < 6; i++) second(5);
  expect(phone.buffers).toEqual([]);
  context.outputLatency = 0.2067;
  for (const lateMs of [30, 4, 30, 4, 4]) second(lateMs);
  expect(phone.buffers).toEqual([phoneNeed(30)]);
  expect(phone.leads).toEqual([phoneNeed(30)]);
});

test("a phone's need counts no packet of the room or the Live sound before it, or of a stream that ended", async () => {
  // The last one of each comes late, and no second counts it any more.
  for (const live of [undefined, { codec: "pcm" } as const]) {
    const { scheduler, arrives } = await openPhone(live);
    scheduler.handleDecodedChunk(arrives(1700));
    await leave();
  }
  const { phone, scheduler, arrives, second } = await openPhone();
  // One stall of its own doesn't count, and one that comes twice does.
  for (const lateMs of [5, 5, 1700, 5]) second(lateMs);
  // Another is still being decoded when its stream ends.
  const stalled = arrives(1700);
  scheduler.clearBuffers();
  scheduler.handleDecodedChunk(stalled);
  for (const lateMs of [5, 5]) second(lateMs);
  expect(phone.buffers).toEqual([phoneNeed(5)]);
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

const leave = async () => {
  listen(false, false, credentials, "Fixture");
  await settle();
};

test("a Live listener is behind while it falls silent in most of the last 5 seconds", async () => {
  // Also on a phone, whose Live sound Couch's player plays too.
  for (const isPhone of [false, true]) {
    if (isPhone) onAndroid();
    const tick = await sampling(async () => {
      listen(true, false, credentials, "Fixture", { codec: "pcm" });
      await settle();
    });
    const player = live();
    tick(10);
    player.silences = 3;
    tick(2);
    expect(soundBehind).toBe(false);
    tick(1);
    expect(soundBehind).toBe(true);
    player.silences = 0;
    tick(2);
    expect(soundBehind).toBe(true);
    tick(1);
    expect(soundBehind).toBe(false);
    await leave();
  }
});

test("a phone needs longer for a group's start on a new output, and not where the group plays already", async () => {
  onAndroid();
  Object.assign(globalThis, { AudioContext: Context });
  // The page's module runs once, so a phone loads its own.
  const page = (await import(
    `${import.meta.dir}/../src/client/session/sendspin?phone`
  )) as typeof import("../src/client/session/sendspin");
  for (const { need, joins } of [
    { joins: false },
    { need: 240, joins: false },
    { need: 240, joins: true },
  ]) {
    if (need) stored.set("couch.sound-need", String(need));
    const { phone, context, second } = await openPhone(undefined, (on, watch, core, name, live) =>
      page.listen(on, watch, core, name, live, joins),
    );
    try {
      expect(phone.options.requiredLeadTimeMs).toBe(joins ? need : (need ?? 250) + 300);
      expect(phone.options.minBufferMs).toBe(need);
      context.outputLatency = 0;
      second(5);
      expect(phone.leads).toEqual([]);
      context.outputLatency = 0.2067;
      for (let i = 0; i < 6; i++) second(5);
      expect(phone.leads).toEqual([...(need && !joins ? [need] : []), phoneNeed(5)]);
      expect(phone.buffers).toEqual([phoneNeed(5)]);
    } finally {
      page.listen(false, false, credentials, "Fixture");
      await settle();
    }
  }
});

test("a phone starts what was queued before the tap, and keeps looking at its clock", async () => {
  useWebAudio();
  onAndroid();
  Object.assign(globalThis, { AudioContext: Context });
  // The page's module runs once, so a phone loads its own.
  const phone = (await import(
    `${import.meta.dir}/../src/client/session/sendspin?phone`
  )) as typeof import("../src/client/session/sendspin");
  phone.listen(true, false, credentials, "Fixture");
  await settle();
  const started = spyOn(FixtureSource.prototype, "start"),
    now = spyOn(performance, "now");
  const open = (state: string) => {
    const context = Object.assign(new Context(), { state }),
      scheduler = new FixtureScheduler(context as unknown as BaseAudioContext);
    Object.assign(scheduler, { clockSource: { getEstimatedTime: (timeSec: number) => timeSec } });
    scheduler.handleDecodedChunk({ serverTimeUs: serverNowUs + 1_000_000 });
    return { context, scheduler };
  };
  try {
    const tapped = open("suspended");
    // As the SDK's player, it starts nothing while the context is suspended.
    tapped.scheduler.holds = true;
    now.mockReturnValue(0);
    tapped.scheduler.processAudioQueue(0);
    tapped.scheduler.holds = false;
    tapped.context.state = "running";
    tapped.context.dispatchEvent(new Event("statechange"));
    // No other packet comes: the player looks at its queue this once.
    tapped.scheduler.processAudioQueue(0);
    for (let at = 20; at <= 200; at += 20) {
      now.mockReturnValue(at);
      plays(tapped.context, at);
    }
    expect(started).toHaveBeenCalledTimes(1);
    expect(tapped.context.silences).toHaveLength(1);
    // Its output is heard later than it tells, from the first packet on.
    expect(tapped.scheduler.unreportedOutputLatencySec).toBe(0.029);

    // A packet comes just as the clock runs, before the look that waits for it.
    const { context, scheduler } = open("running");
    now.mockReturnValue(1000);
    scheduler.processAudioQueue(0);
    for (let at = 20; at <= 140; at += 20) {
      now.mockReturnValue(1000 + at);
      plays(context, at);
    }
    now.mockReturnValue(1160);
    context.currentTime = 0.16;
    scheduler.processAudioQueue(0);
    expect(started).toHaveBeenCalledTimes(2);
    plays(context, 160);
    expect(context.silences).toHaveLength(1);
  } finally {
    started.mockRestore();
    now.mockRestore();
    phone.listen(false, false, credentials, "Fixture");
    await settle();
  }
});

test("a phone in a group goes by the highest reading of its output's clock, which is steady", async () => {
  useWebAudio();
  onAndroid();
  Object.assign(globalThis, { AudioContext: Context });
  // The page's module runs once, so a phone loads its own.
  const phone = (await import(
    `${import.meta.dir}/../src/client/session/sendspin?phone`
  )) as typeof import("../src/client/session/sendspin");
  phone.listen(true, false, credentials, "Fixture");
  await settle();
  const context = new Context(),
    scheduler = new FixtureScheduler(context as unknown as BaseAudioContext),
    clockSource = { getEstimatedTime: (timeSec: number, _nowMs: number) => timeSec };
  Object.assign(scheduler, { clockSource });
  const now = spyOn(performance, "now");
  // As the lab's phone does: 1,024 frames at a time, two in quick succession and then none for 30 ms or more. The page's
  // own timers don't run: nobody sees it.
  const runs = (fromMs: number, toMs: number, clockMs: number) => {
    const read: number[] = [],
      told: number[] = [];
    for (let at = fromMs, due = fromMs, taken = 0; at < toMs; at++) {
      const before = taken;
      for (; due <= at; taken++) due = fromMs + (taken + 1) * (1024 / 48) - (taken % 2 ? 0 : 9);
      context.currentTime = (clockMs + taken * (1024 / 48)) / 1000;
      now.mockReturnValue(at);
      if (taken > before) for (const { onended } of context.silences.splice(0)) onended?.();
      if ((at - fromMs) % 50) continue;
      scheduler.processAudioQueue();
      read.push(context.currentTime * 1000 - at);
      told.push(clockSource.getEstimatedTime(context.currentTime, at) * 1000 - at);
    }
    const spread = (leads: number[]) => Math.max(...leads) - Math.min(...leads);
    return { read: spread(read.slice(-40)), told: spread(told.slice(-40)), leads: told };
  };
  try {
    const first = runs(0, 5000, 0);
    expect(first.read).toBeGreaterThan(15);
    expect(first.told).toBeLessThan(1);
    // Its clock stands while it's stopped, and goes on from there: what it read before doesn't count.
    context.suspendFor(() => now.mockReturnValue(5600));
    const next = runs(5600, 8000, 5000);
    expect(next.told).toBeLessThan(1);
    expect(next.leads[0]! - first.leads.at(-1)!).toBeWithin(-625, -595);
    // One that closed isn't looked at any more.
    context.silences = [];
    context.state = "closed";
    context.dispatchEvent(new Event("statechange"));
    expect(context.silences).toEqual([]);
  } finally {
    now.mockRestore();
    phone.listen(false, false, credentials, "Fixture");
    await settle();
  }
});

test("a phone never plays a group on an output that Chrome hands on, and leaves no other open", async () => {
  onAndroid();
  // As Chrome does: an output that closed goes to the next context that starts and asks for the same. It keeps one of
  // each kind, the oldest.
  const closed: Record<string, number[]> = {},
    opened: Output[] = [];
  let outputs = 0,
    mayPlay = true;
  class Output extends Context {
    override state = "suspended";
    output?: number;
    constructor(readonly options?: AudioContextOptions) {
      super();
      opened.push(this);
      void this.resume();
    }
    get free() {
      return (closed[JSON.stringify(this.options)] ??= []);
    }
    become(state: string) {
      this.state = state;
      queueMicrotask(() => this.dispatchEvent(new Event("statechange")));
    }
    async resume() {
      if (this.state === "closed") throw new Error("It's closed.");
      if (!mayPlay || this.state === "running") return;
      this.output = this.free.pop() ?? ++outputs;
      this.become("running");
    }
    async close() {
      if (this.state === "closed") throw new Error("It's closed.");
      if (this.state === "running" && !this.free.length) this.free.push(this.output!);
      this.become("closed");
    }
  }
  const open = () => opened.filter(({ state }) => state !== "closed"),
    runTo = async (clockMs: number) => {
      for (const context of open().reverse()) plays(context, clockMs);
      await settle();
    };
  Object.assign(globalThis, { AudioContext: Output });
  // The page's module runs once, so this phone loads its own.
  const phone = (await import(
    `${import.meta.dir}/../src/client/session/sendspin?handed`
  )) as typeof import("../src/client/session/sendspin");
  // As the SDK's player: it opens its output as it's unlocked, and can't be heard before the browser lets it.
  const outputOf = new WeakMap<FixturePlayer, Output>();
  const unlock = spyOn(FixturePlayer.prototype, "unlock").mockImplementation(async function (
      this: FixturePlayer,
    ) {
      if (!outputOf.has(this))
        outputOf.set(this, new AudioContext({ sampleRate: 48_000 }) as unknown as Output);
      await outputOf.get(this)!.resume();
      if (!mayPlay) await new Promise(() => {});
    }),
    destroy = spyOn(FixturePlayer.prototype, "destroy").mockImplementation(function (
      this: FixturePlayer,
    ) {
      void outputOf.get(this)?.close();
    });
  const join = async (live?: { codec: "pcm" }) => {
      phone.listen(true, false, credentials, "Fixture", live);
      await settle();
      return outputOf.get(players.at(-1)!)!;
    },
    leave = async () => {
      phone.listen(false, false, credentials, "Fixture");
      await settle();
    };
  const { fetch } = globalThis;
  try {
    const heard: number[] = [];
    for (let start = 0; start < 4; start++) {
      const output = await join();
      // The other stays while this one's clock is read.
      await runTo(300);
      expect(open()).toHaveLength(2);
      await runTo(600);
      expect(open()).toEqual([output]);
      heard.push(output.output!);
      await leave();
      expect(open()).toEqual([]);
    }
    expect(new Set(heard).size).toBe(4);

    // Left as it opens.
    await join();
    await leave();
    expect(open()).toEqual([]);

    // Left and joined again while Core's answer to the first is still on its way: that player ends after the next began.
    let answer = () => {};
    const late = new Promise<Response>((done) => (answer = () => done(new Response())));
    Object.assign(globalThis, { fetch: () => late });
    phone.listen(true, false, credentials, "Fixture");
    Object.assign(globalThis, { fetch });
    await leave();
    await join();
    answer();
    await settle();
    expect(open()).toHaveLength(2);
    await leave();

    // A page that waits for a tap opens none until then, and keeps none if nobody taps.
    mayPlay = false;
    await join();
    await leave();
    expect(open()).toEqual([]);
    const waiting = await join();
    expect(open().map(({ output }) => output)).toEqual([undefined, undefined]);
    // The page asks for a tap once it has waited 0.5 s for its sound.
    while (!tap) await settle();
    mayPlay = true;
    const last = waiting.free.at(-1);
    tap!();
    await settle();
    await runTo(600);
    expect(open()).toEqual([waiting]);
    expect(waiting.output).not.toBe(last);

    // Live, and a context that asks for an output of its own, as the player of a device alone does.
    const before = opened.length;
    void new AudioContext({ latencyHint: 1024 / 48_000 }).close();
    expect(opened).toHaveLength(before + 1);
    await leave();
    const live = await join({ codec: "pcm" });
    expect(open()).toEqual([live]);
    expect(opened).toHaveLength(before + 2);
  } finally {
    Object.assign(globalThis, { fetch });
    await leave();
    unlock.mockRestore();
    destroy.mockRestore();
    Object.assign(globalThis, { AudioContext: PageContext });
  }
});
