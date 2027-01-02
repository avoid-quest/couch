import { afterEach, expect, mock, spyOn, test } from "bun:test";

import { connectBehind } from "../src/client/session/behind";
import { present, storageIn, standIn } from "./values.fixture";

type Options = Partial<
  ConstructorParameters<
    typeof import("@sendspin/sendspin-js").SendspinPlayer
  >[0]
>;
const players: FixturePlayer[] = [];
let serverNowUs = 0;
class FixturePlayer {
  buffers: number[] = [];
  disconnected = false;
  isConnected = true;
  isPlaying = true;
  timeSyncInfo = { synced: true };
  syncInfo = { outputLatencyMs: 27, syncErrorMs: 0 };
  storedLatencyUs = Number.parseFloat(
    stored.get("sendspin-output-latency-us") ?? ""
  );
  constructor(readonly options: Options) {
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
  setSyncDelay(value: number) {
    stored.set("sendspin-static-delay-ms-v2", String(value));
  }
  getCurrentServerTimeUs() {
    return serverNowUs;
  }
}
class FixtureLivePlayer extends FixturePlayer {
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
class FixtureBuffer {
  constructor(readonly length: number) {}
  get duration() {
    return this.length / 48_000;
  }
  getChannelData(_channel: number) {
    return new Float32Array(1);
  }
}
class Context extends EventTarget {
  state = "running";
  sampleRate = 48_000;
  baseLatency = 128 / 48_000;
  currentTime = 0;
  destination = {};
  silences: {
    offset: { value: number };
    onended?: () => void;
    connect: () => void;
    start: () => void;
    stop: () => void;
  }[] = [];
  createBuffer(_channels: number, length: number, _sampleRate: number) {
    return new FixtureBuffer(length);
  }
  createConstantSource() {
    const silence = {
      offset: { value: 1 },
      connect() {},
      start() {},
      stop() {},
    };
    this.silences.push(silence);
    return silence;
  }
  suspendFor(run: () => void) {
    this.state = "suspended";
    this.dispatchEvent(new Event("statechange"));
    run();
    this.state = "running";
    this.dispatchEvent(new Event("statechange"));
  }
}
let played: {
  when: number;
  offset: number;
  frames: number;
  speed: number;
  firstSpeed: number;
}[] = [];
const rateOf = (source: { speeds: number[] }) => ({
  cancelScheduledValues() {
    source.speeds = [];
  },
  setValueAtTime(speed: number) {
    this.value = speed;
  },
  get value() {
    return source.speeds.at(-1) ?? 1;
  },
  set value(speed: number) {
    source.speeds.push(Math.fround(speed));
  },
});
class FixtureSource {
  buffer?: FixtureBuffer;
  speeds: number[] = [];
  playbackRate = rateOf(this);
  constructor(readonly context: Context) {}
  start(when = 0, offset = 0) {
    const [firstSpeed = 1] = this.speeds;
    const { value: speed } = this.playbackRate;
    played.push({
      when,
      offset,
      frames: this.buffer?.length ?? 0,
      speed,
      firstSpeed,
    });
  }
}
class FixtureScheduler {
  queue: { buffer: FixtureBuffer; stampUs: number }[] = [];
  holds = false;
  sdk?: () => void;
  starts: { when: number; speed: number; frames: number }[] = [];
  unreportedOutputLatencySec = 0;
  constructor(readonly context: Context) {}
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
  processAudioQueue(outputUs = 27_000) {
    if (this.holds) return;
    if (this.sdk) return this.sdk();
    for (const { when, speed, frames } of this.starts.splice(0)) {
      const source = new FixtureSource(this.context);
      source.buffer = this.context.createBuffer(2, frames, 48_000);
      source.playbackRate.value = speed;
      source.start(when, 0);
    }
    for (const [index, { buffer, stampUs }] of this.queue.splice(0).entries()) {
      if (stampUs - outputUs < serverNowUs) continue;
      let given = buffer;
      if (index % 2) {
        given = this.context.createBuffer(2, 961, 48_000);
        given.getChannelData(0).set(buffer.getChannelData(0));
      }
      Object.assign(new FixtureSource(this.context), {
        buffer: given,
      }).start((stampUs - outputUs) / 1e6);
    }
  }
}
class PageContext extends Context {}
const mayRunWorklets = (may: boolean) => {
  if (may) Object.assign(PageContext.prototype, { audioWorklet: {} });
  else Reflect.deleteProperty(PageContext.prototype, "audioWorklet");
};
const giveWebAudio = () =>
  Object.assign(globalThis, {
    BaseAudioContext: Context,
    AudioBuffer: FixtureBuffer,
    AudioBufferSourceNode: FixtureSource,
  });
class FixtureCore {
  timeSyncInfo = { synced: false };
  handleBinaryMessage(_data: ArrayBuffer) {}
}
const onThisPhone = async (): Promise<
  typeof import("../src/client/session/sendspin")
> => {
  const again = "../src/client/session/sendspin?phone";
  // oxlint-disable-next-line typescript/no-unsafe-return -- The page is loaded anew, as on a phone, and an address like this has no type.
  return import(again);
};
const { AudioScheduler, SendspinCore } = await import("@sendspin/sendspin-js");
type Scheduling = ConstructorParameters<typeof AudioScheduler>[0];
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- The library is fetched once, at the first `listen()`; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("@sendspin/sendspin-js", () => ({
  SendspinPlayer: FixturePlayer,
  AudioScheduler: FixtureScheduler,
  SendspinCore: FixtureCore,
}));
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- Live's player is fetched once, at the first `listen()`; what lies behind it is covered by the integration tests with the real library, and by runs on real devices.
void mock.module("../src/client/session/live-player", () => ({
  LivePlayer: FixtureLivePlayer,
}));
let requested = (_requests: object[]) => {};
class FixtureObserver {
  constructor(told: (list: { getEntries: () => object[] }) => void) {
    requested = (requests) => told({ getEntries: () => requests });
  }
  observe() {}
}
Object.assign(globalThis, {
  fetch: () => Promise.resolve(new Response()),
  PerformanceObserver: FixtureObserver,
});
const stored = new Map<string, string>();
Object.assign(globalThis, { localStorage: storageIn(stored) });
let soundBehind = false;
connectBehind(({ sound }) => {
  soundBehind = sound;
});
const { listen } = await import("../src/client/session/sendspin");
const { forgetCoreAnswers } = await import("../src/client/api/client");
mayRunWorklets(true);
Object.assign(globalThis, { AudioContext: PageContext });
const credentials = { origin: "http://localhost", token: "fixture-token" };
const settle = () => Bun.sleep(1);
const live = () => {
  const player = players.at(-1);
  if (!(player instanceof FixtureLivePlayer))
    throw new Error("This is no Live.");
  return player;
};
const userAgent = navigator.userAgent;
let agent = userAgent;
Object.defineProperty(navigator, "userAgent", {
  configurable: true,
  get: () => agent,
});
const onAndroid = () => {
  agent =
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/158.0 Mobile";
};
const { platform } = navigator;
let system = platform;
Object.defineProperty(navigator, "platform", {
  configurable: true,
  get: () => system,
});
let maxTouchPoints = 0;
Object.defineProperty(navigator, "maxTouchPoints", {
  get: () => maxTouchPoints,
});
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
    for (const wanted of sounds) {
      listen(true, false, credentials, "Fixture", wanted);
      await settle();
      expect(present(players.at(-1)) instanceof FixtureLivePlayer).toBe(
        own || !!wanted
      );
      expect(present(players.at(-1)).options.minBufferMs).toBe(wanted && 0);
      listen(false, false, credentials, "Fixture");
      await settle();
    }
  };
  await plays(true);
  mayRunWorklets(false);
  await plays(false);
  mayRunWorklets(true);
  onAndroid();
  await plays(false);
  agent =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36";
  await plays(true);
  system = "Linux armv81";
  await plays(false);
  system = "iPhone";
  agent =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
  await plays(false);
  system = "MacIntel";
  agent =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15";
  await plays(true);
  maxTouchPoints = 5;
  await plays(false);
});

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
function strays(
  correctionThresholds: Scheduling["correctionThresholds"],
  frames: number
) {
  const from = 1_300_000;
  const scheduler = new AudioScheduler(
    standIn<Scheduling>({
      stateManager: standIn<Scheduling["stateManager"]>({
        isPlaying: true,
        isChunkLive: () => true,
        resetStreamAnchors() {},
      }),
      timeFilter: standIn<Scheduling["timeFilter"]>({
        is_synchronized: true,
        error: 0,
        drift: 0,
        computeClientTime: (us: number) => us,
      }),
      correctionThresholds,
    })
  );
  const speeds: number[] = [];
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
    audioContext: {
      state: "running",
      currentTime: 0,
      createBuffer,
      createBufferSource,
    },
    gainNode: {},
  });
  const queueAll = () => {
    for (let i = 0; i * frames < 96_000; i++)
      scheduler.handleDecodedChunk({
        generation: 1,
        serverTimeUs:
          Math.round(from + (i * frames * 1e6) / 48_000) + (i < 20 ? 0 : 5000),
        sampleRate: 48_000,
        samples: [new Float32Array(frames), new Float32Array(frames)],
      });
  };
  const now = spyOn(performance, "now").mockReturnValue(1000);
  try {
    queueAll();
    scheduler["processAudioQueue"]();
    scheduler.clearBuffers();
  } finally {
    now.mockRestore();
  }
  const window = Math.ceil(4800 / frames);
  return Math.max(
    ...speeds
      .slice(window)
      .map((_, i) =>
        Math.abs(
          speeds.slice(i, i + window).reduce((sum, speed) => sum + speed, 0) /
            window -
            1
        )
      )
  );
}
test("the SDK's player stays within the 0.5 % Sendspin lets a player stray from normal speed", async () => {
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  const { correctionThresholds } = present(players.at(-1)).options;
  for (const frames of [128, 2880])
    expect(strays(correctionThresholds, frames)).toBeLessThan(0.0031);
  listen(false, false, credentials, "Fixture");
  await settle();
  agent = userAgent;
  mayRunWorklets(false);
  listen(true, false, credentials, "Fixture");
  await settle();
  expect(present(players.at(-1)).options.correctionThresholds).toEqual(
    correctionThresholds
  );
});

const clockSteps = (scheduler: FixtureScheduler) => {
  const now = spyOn(performance, "now");
  try {
    for (let step = 0; step < 8; step++) {
      now.mockReturnValue(1000 + step);
      scheduler.context.currentTime = 2 + step / 1000;
      scheduler.processAudioQueue();
    }
  } finally {
    now.mockRestore();
  }
  scheduler.context.currentTime = 0;
};
test("the SDK's player starts each chunk on the frame after the last one, however often it changes its speed", async () => {
  giveWebAudio();
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  for (const frames of [2880, 4800, 240, 128]) {
    const scheduler = new FixtureScheduler(new Context()),
      speeds = [1, 1.003, 1.003, 1, 0.997, 0.997, 0.997, 1.003, 1, 1];
    let when = 0.0101;
    const asked = Array.from({ length: 400 }, (_, i) => {
      const chunk = {
        when,
        speed: present(speeds[Math.floor(i / 7) % speeds.length]),
        frames,
      };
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
      expect(Math.abs(from - present(asked[i]).when * 48_000)).toBeLessThan(1);
      expect(chunk.firstSpeed).toBe(chunk.speed);
      const next = played[i + 1];
      if (next)
        expect(Math.ceil(frames / chunk.speed)).toBe(
          Math.round(next.when * 48_000 - from)
        );
    }
  }
  const other = new FixtureSource(new Context());
  other.buffer = new FixtureBuffer(100);
  other.playbackRate.value = 1.5;
  other.start(0.00001);
  expect(played.at(-1)).toMatchObject({ when: 0.00001, speed: 1.5 });
});

test("a chunk of which a new Sync delay leaves less than a frame is left out, without a gap", async () => {
  giveWebAudio();
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  for (const rest of [0.000001, 0.19, 0.5, 0.99, 1.01, 1.4]) {
    const context = new Context(),
      batch = new FixtureScheduler(context);
    let laterUs = 0;
    const sdk = new AudioScheduler(
      standIn<Scheduling>({
        stateManager: standIn<Scheduling["stateManager"]>({
          isPlaying: true,
          isChunkLive: () => true,
          resetStreamAnchors() {},
        }),
        timeFilter: standIn<Scheduling["timeFilter"]>({
          is_synchronized: true,
          error: 0,
          drift: 0,
          computeClientTime: (us: number) => us + laterUs,
        }),
      })
    );
    Object.assign(sdk["clockSource"], {
      getTimingSnapshot: () => ({
        audioContextTimeSec: 0,
        audioContextRawTimeSec: 0,
        nowMs: 1000,
        nowUs: 1e6,
      }),
    });
    const createBufferSource = () =>
      Object.assign(new FixtureSource(context), { connect() {}, stop() {} });
    Object.assign(sdk, {
      audioContext: Object.assign(context, { createBufferSource }),
    });
    Object.assign(sdk, {
      gainNode: {},
      emitStatusLog() {},
      audioBufferQueue: Array.from({ length: 32 }, (_, i) => ({
        serverTime: 1_070_000 + i * 60_000,
        buffer: new FixtureBuffer(2880),
        generation: 1,
      })),
    });
    clockSteps(batch);
    batch.sdk = () => sdk["processAudioQueue"]();
    batch.processAudioQueue();
    laterUs = rest / 0.048;
    played = [];
    batch.sdk = () => sdk.setSyncDelay(60);
    batch.processAudioQueue();
    sdk.clearBuffers();
    expect(played.length).toBeGreaterThan(20);
    const first = present(played[0]),
      second = present(played[1]);
    const frames = Math.round((second.when - first.when) * 48_000);
    expect(frames).toBe(rest < 1 ? 0 : 1);
    if (rest < 1) expect(first.offset).toBe(0.06);
    else expect(first.speed).toBeCloseTo(rest, 3);
    expect(second.speed).toBeCloseTo(1, 3);
  }
});

const plays = (context: Context, clockMs: number) => {
  context.currentTime = clockMs / 1000;
  for (const { onended } of context.silences.splice(0)) onended?.();
};
const openScheduler = () => {
  const context = new Context(),
    scheduler = new FixtureScheduler(context);
  scheduler.handleDecodedChunk({ serverTimeUs: serverNowUs + 1_000_000 });
  return { context, scheduler };
};
test("the SDK's player starts relaxed sound only once its output's clock runs, by a fresh reading of it", async () => {
  giveWebAudio();
  onAndroid();
  listen(true, false, credentials, "Fixture");
  await settle();
  const started = spyOn(FixtureSource.prototype, "start"),
    now = spyOn(performance, "now");
  try {
    const { context, scheduler } = openScheduler();
    context.currentTime = 0.011;
    for (let at = 15; at < 1500; at += 15) {
      now.mockReturnValue(at);
      scheduler.processAudioQueue(0);
    }
    expect(context.silences).toHaveLength(1);
    for (let step = 0; step < 7; step++) {
      now.mockReturnValue(1500 + 20 * step);
      plays(context, 80 + 20 * step);
    }
    now.mockReturnValue(1655);
    plays(context, 220);
    expect(started).not.toHaveBeenCalled();
    now.mockReturnValue(1661);
    plays(context, 240);
    expect(started).toHaveBeenCalledTimes(1);
    expect(context.silences).toHaveLength(0);

    const slow = openScheduler();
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
  const load = async (computer: string, version: number) => {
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
    agent = `Mozilla/5.0 (${computer}; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
    await import(
      `${import.meta.dir}/../src/client/session/sendspin?${encodeURIComponent(agent)}`
    );
    const context = new AudioContext();
    context.getOutputTimestamp?.();
    return context.outputLatency;
  };
  try {
    for (const computer of [
      "X11; Linux x86_64",
      "Macintosh; Intel Mac OS X 10.15",
    ])
      expect(await load(computer, 163)).toBe(0.04);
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
  expect(present(players.at(-1)).options.clientName).toBe(
    `a${"🎵".repeat(15)}`
  );
});

test("on Automatic Couch's Live player offers PCM first only when Core has answered quickly", async () => {
  const startTime = 10_000,
    now = spyOn(performance, "now").mockReturnValue(startTime);
  const offers = async (...requests: Partial<PerformanceResourceTiming>[]) => {
    forgetCoreAnswers();
    const name = `${credentials.origin}/api/build`;
    requested(
      requests.map((request) => ({
        name,
        startTime,
        requestStart: 100,
        transferSize: 300,
        ...request,
      }))
    );
    listen(false, false, credentials, "Fixture");
    listen(true, false, credentials, "Fixture", { codec: "auto" });
    await settle();
    return present(players.at(-1)).options.codecs;
  };
  const near = { responseStart: 104 },
    far = { responseStart: 140 },
    pcm: Options["codecs"] = ["pcm", "opus"],
    opus: Options["codecs"] = ["opus", "pcm"];
  try {
    expect(await offers(near, far)).toEqual(pcm);
    expect(await offers({ responseStart: 112 }, far)).toEqual(opus);
    expect(await offers({ ...near, transferSize: 0 })).toEqual(opus);
    expect(await offers({ ...near, responseStatus: 503 })).toEqual(opus);
    expect(
      await offers({ ...near, name: `${credentials.origin}/index.js` })
    ).toEqual(opus);
    expect(await offers()).toEqual(opus);
    expect(await offers({ ...near, startTime: startTime - 1000 })).toEqual(
      opus
    );
    mayRunWorklets(false);
    expect(await offers(near)).toBeUndefined();
    mayRunWorklets(true);
    onAndroid();
    expect(await offers(near)).toBeUndefined();
  } finally {
    now.mockRestore();
    mayRunWorklets(true);
    agent = userAgent;
  }
});

test("clock-only watch reuses the player, and a codec change replaces it", async () => {
  listen(true, true, credentials, "Fixture", { codec: "pcm" });
  await settle();
  const player = present(players.at(-1));
  expect(player.options.codecs).toEqual(["pcm"]);
  listen(false, true, credentials, "Fixture", { codec: "pcm" });
  await settle();
  expect(players.at(-1)).toBe(player);
  expect(player.options.minBufferMs).toBe(0);
  expect(player.buffers).toEqual([]);
  listen(true, true, credentials, "Fixture", { codec: "opus" });
  await settle();
  expect(player.disconnected).toBe(true);
  expect(present(players.at(-1)).options.codecs).toEqual(["opus", "pcm"]);
});

const clocks: {
  setInterval: (run: () => void, afterMs?: number) => unknown;
} = globalThis;
let interval:
  | ReturnType<typeof spyOn<typeof clocks, "setInterval">>
  | undefined;
async function sampling(run: () => Promise<void>) {
  interval ??= spyOn(clocks, "setInterval").mockImplementation(() => 0);
  await run();
  const [tick] = present(interval.mock.calls.at(-1));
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
  expect(room.options.requiredLeadTimeMs).toBeUndefined();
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
  expect(present(players.at(-1)).options).toMatchObject({
    requiredLeadTimeMs: 227,
    minBufferMs: 227,
  });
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
  const next = await open();
  expect(next.room.options).toMatchObject({
    requiredLeadTimeMs: 1000,
    minBufferMs: 1000,
  });
  next.room.arrival = () => 3;
  stored.set("couch.sound-need", "30");
  next.tick(5);
  expect(next.room.buffers).toEqual([30]);
});

async function openPhone(wanted?: { codec: "pcm" }, play = listen) {
  giveWebAudio();
  onAndroid();
  const tick = await sampling(async () => {
    play(true, false, credentials, "Fixture", wanted);
    await settle();
  });
  const phone = present(players.at(-1)),
    context = Object.assign(new Context(), {
      baseLatency: 1024 / 48_000,
      outputLatency: 0.2067,
    }),
    scheduler = new FixtureScheduler(context),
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
const phoneNeed = (lateMs: number) =>
  Math.ceil(228 + 1000 * (1152 / 48_000) + 15 + lateMs);

const earlierMs = () => Number(stored.get("sendspin-static-delay-ms-v2") ?? 0);
const openWith = async (isPhone: boolean) => {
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
test("an Earlier counts for the output it was set on, and comes back with it", async () => {
  for (const { isPhone, wired, headphones, other } of [
    {
      isPhone: false,
      wired: [40, 40, 32, 24, 24, 24, 16, 24],
      headphones: [208, 200, 208],
      other: [120],
    },
    {
      isPhone: true,
      wired: [200, 208, 192, 208],
      headphones: [368, 352, 376],
      other: [40],
    },
  ]) {
    stored.clear();
    stored.set("sendspin-static-delay-ms-v2", "40");
    let { player, report } = await openWith(isPhone);
    const playsNow = (reports: number[]) => {
      for (let i = 0; i < 12; i++) report(present(reports[i % reports.length]));
      return earlierMs();
    };
    expect(playsNow([0])).toBe(40);
    expect(playsNow(wired)).toBe(40);
    expect(playsNow(headphones)).toBe(40);
    player.setSyncDelay(180);
    expect(playsNow(headphones)).toBe(180);
    expect(playsNow(wired)).toBe(40);
    expect(playsNow(other)).toBe(40);
    expect(playsNow(headphones)).toBe(180);
    await leave();
    ({ player, report } = await openWith(isPhone));
    expect(playsNow(wired)).toBe(40);
    player.setSyncDelay(0);
    expect(playsNow(wired)).toBe(0);
    report(present(headphones[0]));
    player.setSyncDelay(90);
    expect(playsNow(headphones)).toBe(90);
    expect(playsNow(wired)).toBe(0);
    player.setSyncDelay(130);
    await leave();
    ({ player, report } = await openWith(isPhone));
    expect(playsNow(wired)).toBe(130);
    expect(playsNow(headphones)).toBe(90);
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
  const playsNow = (ms: number) => {
    live().reported = ms;
    tick(6);
    return stored.get("sendspin-static-delay-ms-v2");
  };
  expect(playsNow(90)).toBe("70");
  expect(playsNow(40)).toBe("20");
  expect(playsNow(90)).toBe("20");
  live().setSyncDelay(30);
  expect(playsNow(90)).toBe("30");
  expect(playsNow(150)).toBe("70");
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
  for (const damaged of ["{", "{}", "[null]", "[[24],[120,70]]"]) {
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
    for (const wanted of [undefined, { codec: "pcm" } as const]) {
      stored.set("sendspin-output-latency-us", "228000");
      listen(true, false, credentials, "Fixture", wanted);
      await settle();
      expect(present(players.at(-1)).storedLatencyUs).toBeNaN();
      stored.set("sendspin-output-latency-us", "87000");
      await settle();
      expect(stored.get("sendspin-output-latency-us")).toBe("87000");
      await leave();
    }
});

test("a phone in a group declares its own output and lateness, not Sendspin's 250 ms", async () => {
  const { phone, context, second } = await openPhone();
  context.outputLatency = 0;
  for (let i = 0; i < 6; i++) second(5);
  expect(phone.buffers).toEqual([]);
  context.outputLatency = 0.2067;
  for (const lateMs of [30, 4, 30, 4, 4]) second(lateMs);
  expect(phone.buffers).toEqual([phoneNeed(30)]);
  expect(phone.leads).toEqual([phoneNeed(30)]);
});

test("a phone's need counts no packet of the room or the Live sound before it, or of a stream that ended", async () => {
  for (const wanted of [undefined, { codec: "pcm" } as const]) {
    const { scheduler, arrives } = await openPhone(wanted);
    scheduler.handleDecodedChunk(arrives(1700));
    await leave();
  }
  const { phone, scheduler, arrives, second } = await openPhone();
  for (const lateMs of [5, 5, 1700, 5]) second(lateMs);
  const stalled = arrives(1700);
  scheduler.clearBuffers();
  scheduler.handleDecodedChunk(stalled);
  for (const lateMs of [5, 5]) second(lateMs);
  expect(phone.buffers).toEqual([phoneNeed(5)]);
});

test("a codec change keeps the Media Session that Couch set when a player's destroy clears it", async () => {
  const mediaSession: { metadata: unknown; playbackState: string } = {
    metadata: null,
    playbackState: "none",
  };
  const destroying = spyOn(
    FixturePlayer.prototype,
    "destroy"
  ).mockImplementation(function (this: FixturePlayer) {
    this.disconnected = true;
    mediaSession.metadata = null;
    mediaSession.playbackState = "none";
  });
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: mediaSession,
  });
  try {
    listen(true, false, credentials, "Fixture", { codec: "pcm" });
    await settle();
    const first = present(players.at(-1));
    const metadata = { title: "Concert" };
    Object.assign(mediaSession, { metadata, playbackState: "playing" });
    listen(true, false, credentials, "Fixture", { codec: "opus" });
    await settle();
    expect(first.disconnected).toBe(true);
    expect(players.at(-1)).not.toBe(first);
    expect(mediaSession).toEqual({ metadata, playbackState: "playing" });
  } finally {
    destroying.mockRestore();
    Reflect.deleteProperty(navigator, "mediaSession");
  }
});

const leave = async () => {
  listen(false, false, credentials, "Fixture");
  await settle();
};

test("a Live listener is behind while it falls silent in most of the last 5 seconds", async () => {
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
  const page = await onThisPhone();
  for (const { need, joins } of [
    { joins: false },
    { need: 240, joins: false },
    { need: 240, joins: true },
  ]) {
    if (need) stored.set("couch.sound-need", String(need));
    const { phone, context, second } = await openPhone(
      undefined,
      (on, watch, core, name, wanted) =>
        page.listen(on, watch, core, name, wanted, joins)
    );
    try {
      expect(phone.options.requiredLeadTimeMs).toBe(
        joins ? need : (need ?? 250) + 300
      );
      expect(phone.options.minBufferMs).toBe(need);
      context.outputLatency = 0;
      second(5);
      expect(phone.leads).toEqual([]);
      context.outputLatency = 0.2067;
      for (let i = 0; i < 6; i++) second(5);
      expect(phone.leads).toEqual([
        ...(need && !joins ? [need] : []),
        phoneNeed(5),
      ]);
      expect(phone.buffers).toEqual([phoneNeed(5)]);
    } finally {
      page.listen(false, false, credentials, "Fixture");
      await settle();
    }
  }
});

test("a phone starts what was queued before the tap, and keeps looking at its clock", async () => {
  giveWebAudio();
  onAndroid();
  Object.assign(globalThis, { AudioContext: Context });
  const phone = await onThisPhone();
  phone.listen(true, false, credentials, "Fixture");
  await settle();
  const started = spyOn(FixtureSource.prototype, "start"),
    now = spyOn(performance, "now");
  const open = (state: string) => {
    const context = Object.assign(new Context(), { state }),
      scheduler = new FixtureScheduler(context);
    Object.assign(scheduler, {
      clockSource: { getEstimatedTime: (timeSec: number) => timeSec },
    });
    scheduler.handleDecodedChunk({ serverTimeUs: serverNowUs + 1_000_000 });
    return { context, scheduler };
  };
  try {
    const tapped = open("suspended");
    tapped.scheduler.holds = true;
    now.mockReturnValue(0);
    tapped.scheduler.processAudioQueue(0);
    tapped.scheduler.holds = false;
    tapped.context.state = "running";
    tapped.context.dispatchEvent(new Event("statechange"));
    tapped.scheduler.processAudioQueue(0);
    for (let at = 20; at <= 200; at += 20) {
      now.mockReturnValue(at);
      plays(tapped.context, at);
    }
    expect(started).toHaveBeenCalledTimes(1);
    expect(tapped.context.silences).toHaveLength(1);
    expect(tapped.scheduler.unreportedOutputLatencySec).toBe(0.029);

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

const spread = (leads: number[]) => Math.max(...leads) - Math.min(...leads);
test("a phone in a group goes by the highest reading of its output's clock, which is steady", async () => {
  giveWebAudio();
  onAndroid();
  Object.assign(globalThis, { AudioContext: Context });
  const phone = await onThisPhone();
  phone.listen(true, false, credentials, "Fixture");
  await settle();
  const context = new Context(),
    scheduler = new FixtureScheduler(context),
    clockSource = {
      getEstimatedTime: (timeSec: number, _nowMs: number) => timeSec,
    };
  Object.assign(scheduler, { clockSource });
  const now = spyOn(performance, "now");
  const runs = (fromMs: number, toMs: number, clockMs: number) => {
    const read: number[] = [],
      told: number[] = [];
    for (let at = fromMs, due = fromMs, taken = 0; at < toMs; at++) {
      const before = taken;
      for (; due <= at; taken++)
        due = fromMs + (taken + 1) * (1024 / 48) - (taken % 2 ? 0 : 9);
      context.currentTime = (clockMs + taken * (1024 / 48)) / 1000;
      now.mockReturnValue(at);
      if (taken > before)
        for (const { onended } of context.silences.splice(0)) onended?.();
      if ((at - fromMs) % 50) continue;
      scheduler.processAudioQueue();
      read.push(context.currentTime * 1000 - at);
      told.push(
        clockSource.getEstimatedTime(context.currentTime, at) * 1000 - at
      );
    }
    return {
      read: spread(read.slice(-40)),
      told: spread(told.slice(-40)),
      leads: told,
    };
  };
  try {
    const first = runs(0, 5000, 0);
    expect(first.read).toBeGreaterThan(15);
    expect(first.told).toBeLessThan(1);
    context.suspendFor(() => now.mockReturnValue(5600));
    const next = runs(5600, 8000, 5000);
    expect(next.told).toBeLessThan(1);
    expect(present(next.leads[0]) - present(first.leads.at(-1))).toBeWithin(
      -625,
      -595
    );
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
