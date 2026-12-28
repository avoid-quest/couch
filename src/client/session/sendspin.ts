import type { LiveAudioSettings } from "../../shared/audio-settings";
import type * as Sendspin from "@sendspin/sendspin-js";
import {
  detectIsAndroid,
  detectIsIOS,
  type SendspinPlayer,
  type Codec,
  type SendspinPlayerConfig,
} from "@sendspin/sendspin-js";
import { apiFetch, coreAnswerMs } from "../api/client";
import { setSoundClock } from "./sound-clock";
import { waitForTap } from "./tap-to-hear";
import type { Credentials } from "./session";
import { storage } from "./device-id";
import { failed } from "../toasts";
import { reportBehind } from "./behind";
import {
  followArrivals,
  followLoss,
  limitMs,
  measureEveryMs,
  noLoss,
  recurringLateMs,
} from "./live-buffer";
import { calmMs, median, steadyMs, windowSeconds } from "../../shared/live-need";
import type { LivePlayer } from "./live-player";
import {
  countingLiveLoss,
  countLiveLoss,
  declaredLive,
  liveMeasuring,
  liveOutputMs,
  measureLiveArrivals,
  reportsOutputLatency,
  sampleLiveArrivals,
  sampleLiveLoss,
  liveJumpMs,
} from "./live-loss";
import { measureRoomArrivals, roomOutputMs, sampleRoomArrival } from "./room-arrivals";

// Synced sound (#644 ticket 10): while Core asks, this tab plays its Device's sound over Sendspin, with
// Couch's stable Device ID. Couch's own player on the SDK's connection, clock and decoding plays it
// (live-player.ts), or the SDK's player where Couch's can't play well (sdkPlays).
// A tab that shows a synced picture connects too, only for the clock it follows (ticket 11).
type Player = SendspinPlayer | LivePlayer;
const isOwn = (player: Player): player is LivePlayer => "sampleLoss" in player;
// The one choice between the two players, the same for all sound this page plays. On Android, Chrome plays a
// context with an AudioWorklet through a FIFO whose underruns add delay its output timestamps miss; the SDK's
// player has no worklet. On iOS sound plays through a media element whose delay no browser reports; the SDK's
// player adds its own allowance for it. A page on Couch's plain HTTP address has no AudioWorklet
// (docs/live-audio.md).
const sdkPlays = () => isAndroid() || detectIsIOS() || !("audioWorklet" in AudioContext.prototype);
// Where it asks for desktop pages, as on large tablets by itself, Chrome on Android says that it runs on a Linux
// computer. Its platform still tells (Chromium's navigator_base.cc).
const isAndroid = () => detectIsAndroid() || navigator.platform === "Linux armv81";
// The SDK's player corrects small errors by adding or dropping a sample in a chunk, a click each time, and 0.8 % with a
// native input's 128-frame PCM blocks, where Sendspin lets a player stray 0.5 % from normal speed. Here it plays 0.3 %
// slower or faster instead, as Couch's own player does.
const correction = { sync: { samplesBelowMs: 0, rate1AboveMs: 1 } };
// A Core that has answered this quickly is on this network. An answer through a VPN or a router's tunnel, whose link
// may be too slow for PCM, takes at least its round trip. A busy near Core can take longer too, which costs little.
const nearMs = 10;
// The codecs a Live listener offers, preferred first. On Automatic Couch's own player prefers PCM from a near Core:
// it plays about 6 ms sooner than Opus. The SDK's player keeps the SDK's order, Opus first.
const liveCodecs = (codec: LiveAudioSettings["codec"]): Codec[] | undefined => {
  if (codec !== "auto") return codec === "pcm" ? ["pcm"] : ["opus", "pcm"];
  if (sdkPlays()) return undefined;
  return coreAnswerMs() < nearMs ? ["pcm", "opus"] : ["opus", "pcm"];
};
let player: Promise<Player> | null = null;
let connected: Player | null = null;
let group: string | undefined;
let hearing = false;
let configuration: string | undefined;
// The SDK's destroy() clears Media Session, which useMediaSession owns and won't rewrite
// while its inputs are unchanged (a codec change replaces the player mid-Live): keep what it set.
const dispose = (stopped: Player) => {
  const session = navigator.mediaSession,
    kept = session && { metadata: session.metadata, playbackState: session.playbackState };
  stopped.destroy();
  if (session) Object.assign(session, kept);
};
// On Android, relaxed sound keeps the SDK's estimated clock, its fallback without getOutputTimestamp(), as
// the SDK keeps Cast receivers: their output timestamps make the speed hunt (sendspin-js #85). Live keeps them.
const AndroidAudioContext =
  typeof AudioContext !== "undefined" && isAndroid() ? AudioContext : undefined;
const outputTimestamp =
  AndroidAudioContext &&
  Object.getOwnPropertyDescriptor(AndroidAudioContext.prototype, "getOutputTimestamp");
const useOutputTimestamps = (use: boolean) => {
  if (!AndroidAudioContext || !outputTimestamp) return;
  const descriptor = use ? outputTimestamp : { ...outputTimestamp, value: undefined };
  Object.defineProperty(AndroidAudioContext.prototype, "getOutputTimestamp", descriptor);
};
// Asked how late its sound is while it plays, Firefox before 164 on Linux and Mac can freeze for good, with
// every other tab that plays sound (https://bugzilla.mozilla.org/show_bug.cgi?id=2087988). It answers what the
// SDK assumes of a browser that doesn't say, 40 ms. Without getOutputTimestamp() the SDK estimates its clock.
const firefox = /(?:Linux|Macintosh).*Firefox\/(\d+)/.exec(globalThis.navigator?.userAgent ?? "");
if (typeof AudioContext !== "undefined" && firefox && Number(firefox[1]) < 164)
  Object.defineProperties(AudioContext.prototype, {
    outputLatency: { configurable: true, value: 0.04 },
    getOutputTimestamp: { configurable: true, value: undefined },
  });
// On Android, relaxed sound also asks for a "playback" context, which the SDK's player can't ask for
// itself: it plays on Android's power saving output. Any other hint, a number too, opens the low latency one, which
// has 8 ms in hand, and now and then a phone wakes Chrome's sound up to 25 ms late, however little the page does.
// Each time is a gap, and leaves the phone that much behind. Live, and any other sound, keeps the default.
let latencyHint: AudioContextLatencyCategory | undefined;
if (AndroidAudioContext)
  globalThis.AudioContext = class extends AndroidAudioContext {
    constructor(options?: AudioContextOptions) {
      super(
        latencyHint && options?.latencyHint === undefined ? { ...options, latencyHint } : options,
      );
    }
  };
const playRelaxed = (relaxed: boolean) => {
  latencyHint = relaxed ? "playback" : undefined;
};
// The power saving output is heard this much later than Android tells Chrome, and Chrome the page. Measured on one phone,
// against another device in its group. The SDK's player makes such an allowance for iOS (unreportedOutputLatencySec).
// Firefox takes no hint, so it plays on the other output.
const untoldMs = /Firefox/.test(globalThis.navigator?.userAgent ?? "") ? 0 : 29;
// On Android, relaxed sound also starts chunks at most 1.5 s ahead, the SDK's horizon on Cast receivers
// (sendspin-js #83, #89), instead of up to 20 s. Chrome renders every started chunk on each pass, even one
// that plays later: 500 of them cost a phone enough to miss a buffer now and then, a 20 ms gap. The rest
// waits decoded in the player's queue, as far ahead as Core sends it.
const androidHorizonSec = 1.5;
let horizonCapped = false;
const capAndroidHorizon = (sendspin: typeof Sendspin) => {
  // A private method: wrapped only where the SDK still has it. A test's stand-in library may have only the player.
  const scheduling = sendspin.AudioScheduler?.prototype as unknown as
    | { getTargetScheduledHorizonSec?: () => number }
    | undefined;
  const horizon = scheduling?.getTargetScheduledHorizonSec;
  if (!AndroidAudioContext || horizonCapped || !scheduling || !horizon) return;
  horizonCapped = true;
  scheduling.getTargetScheduledHorizonSec = function () {
    const sec = horizon.call(this);
    return latencyHint ? Math.min(sec, androidHorizonSec) : sec;
  };
};
// A context says that it runs before its output does: until then its clock stands or leaps and it tells no output
// latency, so the player would time its first sound up to 0.16 s wrong and play it so for seconds. Relaxed sound
// waits in the player's queue, where Core sends it 0.8 s ahead, until the clock has run for a few steps and was
// read just after one: it moves in steps of 10 to 21 ms, and the player goes by that one reading. Where the steps
// are longer, it goes by what it has seen in 0.3 s.
const steadySteps = 8;
const freshSec = 0.002;
const mostSteadyMs = 300;
const clocks = new WeakMap<
  AudioContext,
  { since: number; time: number; leads: number[]; runs: boolean; isAwaited: boolean }
>();
const clockOf = (context: AudioContext) => {
  const clock = clocks.get(context) ?? {
    since: Infinity,
    time: 0,
    leads: [],
    runs: false,
    isAwaited: false,
  };
  clocks.set(context, clock);
  return clock;
};
const clockRuns = (context: AudioContext) => {
  const clock = clockOf(context),
    now = performance.now();
  if (clock.runs || context.currentTime <= clock.time) return clock.runs;
  clock.time = context.currentTime;
  const lead = clock.time - now / 1000;
  clock.leads = [...clock.leads, lead].slice(-steadySteps);
  // Chromium takes its first step before its output is open.
  if (clock.leads.length === 2) clock.since = now;
  const isSteady =
    clock.leads.length === steadySteps && lead >= Math.max(...clock.leads) - freshSec;
  clock.runs = isSteady || now - clock.since > mostSteadyMs;
  return clock.runs;
};
// Looks again once the output has played 20 ms of silence. A hidden tab's timers come only once a second, this in time.
const afterNextStep = (context: AudioContext, look: () => void) => {
  const clock = clockOf(context);
  if (clock.isAwaited) return;
  clock.isAwaited = true;
  const silence = context.createConstantSource();
  silence.offset.value = 0;
  silence.connect(context.destination);
  silence.onended = () => {
    clock.isAwaited = false;
    look();
  };
  silence.start();
  silence.stop(context.currentTime + 0.02);
};
// A phone's output takes 1,024 frames at a time at uneven gaps, so its clock reads up to 30 ms late, by how long ago that
// was. The player follows what it reads, 20 times a second, and two phones stray up to 10 ms from each other. The highest
// reading is the clock: over two seconds of a look after each step of the output it's steady to a millisecond. Not a
// timer's look: a browser runs those once a second in a page nobody sees, such as a phone's in a pocket.
const looksMs = 2000;
const steadied = new WeakSet<AudioContext>();
const steadyClock = (scheduler: unknown, context: AudioContext) => {
  // Private, as above: set only where the SDK still has it.
  const { clockSource } = scheduler as {
    clockSource?: { getEstimatedTime?: (timeSec: number, nowMs: number) => number };
  };
  if (!clockSource?.getEstimatedTime || steadied.has(context)) return;
  steadied.add(context);
  let looks: { at: number; lead: number }[] = [];
  const look = () => {
    const at = performance.now();
    looks.push({ at, lead: context.currentTime - at / 1000 });
    while (at - looks[0]!.at >= looksMs) looks.shift();
  };
  const follow = () => {
    if (context.state !== "running") return;
    look();
    afterNextStep(context, follow);
  };
  // Once it stopped, its clock stands elsewhere.
  context.addEventListener("statechange", () => {
    looks = [];
    follow();
  });
  follow();
  clockSource.getEstimatedTime = (_timeSec, nowMs) => {
    look();
    return nowMs / 1000 + Math.max(...looks.map(({ lead }) => lead));
  };
};
// Whether the player is starting its chunks right now.
let startsChunks = false;
let batchWrapped = false;
const waitForClock = (sendspin: typeof Sendspin) => {
  const scheduling = sendspin.AudioScheduler?.prototype;
  if (batchWrapped || !scheduling) return;
  batchWrapped = true;
  const batch = scheduling.processAudioQueue;
  scheduling.processAudioQueue = function (...args) {
    const context = this.getAudioContext();
    if (AndroidAudioContext && latencyHint)
      Object.assign(this, { unreportedOutputLatencySec: untoldMs / 1000 });
    if (latencyHint && context?.state === "running" && !clockRuns(context))
      return afterNextStep(context, () => this.processAudioQueue(...args));
    // afterNextStep keeps one caller: first the queue that waits for the clock to run, then the looks at it. A look
    // before that would keep the queue's sound from ever starting, and one while it still waits would be the last.
    if (
      AndroidAudioContext &&
      latencyHint &&
      context?.state === "running" &&
      !clockOf(context).isAwaited
    )
      steadyClock(this, context);
    startsChunks = true;
    try {
      batch.apply(this, args);
    } finally {
      startsChunks = false;
    }
  };
};
// The player starts each chunk where the last one ended, between two frames, and one it speeds up or slows down ends
// between two as well. The frame where they meet is then played by neither in full, or by both: a click. So each chunk
// plays whole frames, from the one after the last chunk's to the nearest to its own end, at the speed that fits it in.
const chunkEnds = new WeakMap<BaseAudioContext, number>();
let startWrapped = false;
const fillWholeFrames = () => {
  if (startWrapped || typeof AudioBufferSourceNode === "undefined") return;
  startWrapped = true;
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args) {
    const [when, offset = 0] = args,
      { buffer, context, playbackRate } = this;
    if (!startsChunks || !buffer || when === undefined) return start.apply(this, args);
    const rate = context.sampleRate,
      frames = (buffer.duration - offset) * rate,
      starts = when * rate,
      last = chunkEnds.get(context);
    const from = last !== undefined && Math.abs(starts - last) < 1 ? last : Math.round(starts),
      isWhole = playbackRate.value === 1 && !offset,
      to = isWhole ? from + buffer.length : Math.round(starts + frames / playbackRate.value);
    // A cutover can leave less than a frame of a chunk, which browsers don't play: the next one takes its place.
    if (frames < 1 || to <= from) {
      chunkEnds.set(context, from);
      return start.call(this, from / rate, buffer.duration);
    }
    chunkEnds.set(context, to);
    if (!isWhole) {
      // Chrome plays a chunk's first block at the speed the player set, unless that is taken back. And a speed that
      // 32 bits round down leaves a part of a frame at the end, which plays over the next chunk: hence the millionth.
      playbackRate.cancelScheduledValues(0);
      playbackRate.setValueAtTime((frames / (to - from)) * (1 + 1e-6), 0);
    }
    return start.call(this, from / rate, offset);
  };
};
// Sendspin allows a client's name 64 bytes of UTF-8 and Core hangs up on a longer one, but a Device name of 60
// characters can take 180. A character cut in half is left out.
const sendspinName = (name: string) =>
  new TextDecoder().decode(new TextEncoder().encode(name).subarray(0, 64), { stream: true });
let liveSettings: LiveAudioSettings | undefined;
let bufferScope: string | undefined;
let declaredBufferMs: number | undefined;
let latencyReadings: number[] = [];
let lastLatency: number | undefined;
// How late the latest packet of each second arrived, and of each tenth before Live's first sound.
let arrivals: number[] = [];
// What a Live listener's need is made of (live-buffer.ts), and whether each of its last seconds lost chunks.
let outputMs: number | undefined;
let networkMs: number | undefined;
let loss = noLoss;
let lossy: boolean[] = [];
let bufferTimer: ReturnType<typeof setInterval> | undefined;
// The player whose sound this tab unlocked. Until then its context is suspended and reports only
// its base latency, too little a need, so readings come from a running context. Its first
// declaration places it, so that one has to be right.
let sounding: Player | undefined;
const lossySeconds = 5;
// Once a second, and more often while a Live listener measures before its first sound.
const updateBuffer = (created: Player) => {
  if (connected !== created || !liveSettings) return;
  const worklet = isOwn(created);
  const playing =
    hearing &&
    sounding === created &&
    created.isConnected &&
    created.isPlaying &&
    created.timeSyncInfo.synced;
  // A suspended context handles nothing: what it received isn't late, and it plays nothing. Nor does a player that
  // measures, or waits for Core to place it.
  const counted = playing && !(worklet ? created.measuring : liveMeasuring());
  const arrived = worklet ? created.sampleArrivals() : sampleLiveArrivals();
  const lost = worklet ? created.sampleLoss(counted) : sampleLiveLoss(created, counted);
  if (declaredBufferMs === undefined) {
    if (!arrived) arrivals = [];
    else if (playing) arrivals = [...arrivals, ...arrived];
  } else if (lost !== undefined) {
    if (arrived?.length) arrivals = [...arrivals, Math.max(...arrived)].slice(-windowSeconds);
    loss = followLoss(loss, lost > 0);
    lossy = [...lossy, lost > 0].slice(-lossySeconds);
  }
  // Losing chunks in most of the last few seconds: it's behind.
  reportBehind({ sound: lossy.filter(Boolean).length > lossySeconds / 2 });
  if (outputMs === undefined && playing) {
    // The first declaration waits for a reading the context has settled on: one that includes its
    // output latency, or the same reading twice (a browser that reports none). LivePlayer reads its own.
    const latency = worklet ? created.outputMs() : liveOutputMs(created);
    if (worklet || reportsOutputLatency() || latency === lastLatency) outputMs = latency;
    lastLatency = latency;
  }
  if (outputMs === undefined) return;
  networkMs = followArrivals(networkMs, arrivals);
  declareNeed(created);
};
// As soon as any part of it has moved: the output's by more than every listener has to spare.
const declareNeed = (created: Player) => {
  if (connected !== created || outputMs === undefined || networkMs === undefined) return;
  const worklet = isOwn(created),
    readMs = worklet ? created.outputMs() : liveOutputMs(created);
  if (readMs !== undefined && Math.abs(readMs - outputMs) > calmMs) outputMs = readMs;
  const needMs = outputMs + networkMs + loss.addedMs + (worklet ? 0 : liveJumpMs()),
    next = Math.min(limitMs, Math.ceil(needMs));
  if (next === declaredBufferMs) return;
  if (declaredBufferMs === undefined) {
    if (worklet) created.declared();
    else declaredLive();
    arrivals = [];
    sampleEvery(created, 1000);
  }
  declaredBufferMs = next;
  created.setMinBufferMs(next);
};
const sampleEvery = (created: Player, everyMs: number) => {
  clearInterval(bufferTimer);
  bufferTimer = setInterval(() => updateBuffer(created), everyMs);
};
// What a room in a group needs from a packet to its sound: its output, and how late packets reach it, decoded, in
// its last minute. Core starts the group, and a room that joins it, that far ahead. The next player starts with it, or
// with what Core sends ahead at first (scheduled-audio.ts leadUs) where that's less, and measures anew. A page that
// never measured leaves Sendspin's own 250 ms.
const needKey = "couch.sound-need";
const mostAtFirstMs = 1000;
let roomNeedMs: number | undefined;
// On a phone's new output, sound waits until the clock can be read (waitForClock): a group needs that much more to start
// with it. One that plays already doesn't wait for it, and the phone is heard as soon as its output lets it.
const opensMs = AndroidAudioContext ? mostSteadyMs : 0;
let opens = false;
const declareRoomNeed = (room: Player) => {
  if (sounding !== room) return;
  const own = isOwn(room),
    arrival = own ? room.sampleArrival() : sampleRoomArrival(),
    outputMs = own ? room.outputMs() : roomOutputMs(room);
  if (arrival === undefined || outputMs === undefined) return;
  if (opens && !own && roomNeedMs) room.setRequiredLeadTimeMs(roomNeedMs);
  opens = false;
  arrivals = [...arrivals, arrival].slice(-windowSeconds);
  latencyReadings = [...latencyReadings, outputMs].slice(-windowSeconds);
  const lateMs = recurringLateMs(arrivals);
  if (lateMs === undefined) return;
  const next = Math.min(limitMs, Math.ceil(median(latencyReadings)! + lateMs));
  if (Math.abs(next - (roomNeedMs ?? Infinity)) <= steadyMs) return;
  roomNeedMs = next;
  storage.setItem(needKey, String(next));
  if (own) return room.setNeedMs(next);
  room.setRequiredLeadTimeMs(next);
  room.setMinBufferMs(next);
};
export function listen(
  on: boolean,
  watch: boolean,
  credentials: Credentials | null,
  name: string,
  live?: LiveAudioSettings & { sourceId?: string },
  joins = false,
) {
  const scope =
    live && (on || watch)
      ? JSON.stringify([credentials?.origin, credentials?.token, live.sourceId])
      : undefined;
  const sdkLive = Boolean(live) && sdkPlays();
  if (scope !== bufferScope) {
    bufferScope = scope;
    lastLatency = undefined;
    arrivals = [];
    loss = noLoss;
    lossy = [];
    outputMs = networkMs = declaredBufferMs = undefined;
  }
  liveSettings = live;
  countingLiveLoss(sdkLive && (on || watch));
  useOutputTimestamps(Boolean(live));
  playRelaxed(!live && (on || watch));
  const next = JSON.stringify([
    credentials?.origin,
    credentials?.token,
    live?.codec,
    live?.sourceId,
  ]);
  if ((!on && !watch) || (player && configuration !== next)) {
    const current = player;
    player = connected = null;
    group = undefined;
    hearing = false;
    configuration = undefined;
    clearInterval(bufferTimer);
    reportBehind({ sound: false });
    waitForTap(null);
    void current?.then(dispose).catch(() => {});
    if (!on && !watch) return;
  }
  if (!credentials) return;
  configuration = next;
  const hear = on && !hearing;
  hearing = on;
  if (!on) waitForTap(null);
  const current: Promise<Player> = (player ??= Promise.all([
    import("@sendspin/sendspin-js"),
    sdkPlays() ? undefined : import("./live-player"),
  ])
    .then(async ([sendspin, livePlayer]) => {
      if (!livePlayer) {
        fillWholeFrames();
        capAndroidHorizon(sendspin);
        waitForClock(sendspin);
        measureRoomArrivals(sendspin, () =>
          connected && !isOwn(connected) && !liveSettings ? connected : null,
        );
      }
      if (sdkLive) {
        countLiveLoss(
          sendspin,
          () => (connected && !isOwn(connected) ? connected : null),
          () => connected && declareNeed(connected),
        );
        measureLiveArrivals(declaredBufferMs === undefined);
      }
      await apiFetch(credentials, "/api/audio/session", { method: "POST", credentials: "include" });
      if (!live) {
        arrivals = [];
        latencyReadings = [];
        roomNeedMs = Math.min(mostAtFirstMs, Number(storage.getItem(needKey))) || undefined;
        opens = opensMs > 0 && !joins;
      }
      // Electron ships BoringSSL without ChaCha20-Poly1305; both SDKs support AES-GCM.
      const options = {
        suite: "aesgcm",
        url: `${credentials.origin.replace(/^http/, "ws")}/sendspin`,
        clientName: sendspinName(name),
        storage,
        ...(live
          ? { codecs: liveCodecs(live.codec), minBufferMs: declaredBufferMs ?? 0 }
          : {
              requiredLeadTimeMs: opens ? (roomNeedMs ?? 250) + opensMs : roomNeedMs,
              minBufferMs: roomNeedMs,
            }),
        onStateChange: (state) => {
          if (player === current) group = state.groupState.group_id;
        },
      } satisfies SendspinPlayerConfig;
      // The SDK's player would start from the latency the last one stored, whatever output that played on.
      storage.setItem("sendspin-output-latency-us", "");
      const created = livePlayer
        ? new livePlayer.LivePlayer(options, Boolean(live))
        : new sendspin.SendspinPlayer({ ...options, correctionThresholds: correction });
      if (player !== current) return created;
      connected = created;
      if (livePlayer && created instanceof livePlayer.LivePlayer) {
        created.onStopped = (reason) => {
          stopped(reason);
          dispose(created);
        };
        if (live) created.onOutput = () => declareNeed(created);
      }
      if (live) sampleEvery(created, declaredBufferMs === undefined ? measureEveryMs : 1000);
      else bufferTimer = setInterval(() => declareRoomNeed(created), 1000);
      void created.connect().catch(() => {});
      return created;
    })
    .catch((reason) => {
      stopped(reason);
      throw reason;
    }));
  // The player couldn't start, or its Worker failed: a tap starts a new one.
  function stopped(reason: unknown) {
    if (player !== current) return;
    player = connected = null;
    group = undefined;
    hearing = false;
    clearInterval(bufferTimer);
    reportBehind({ sound: false });
    failed("Couldn't start sound.", reason);
    waitForTap(() => {
      if (configuration === next) listen(on, watch, credentials, name, live);
    });
  }
  if (!hear) return;
  void current
    .then((created) => {
      if (player !== current || !hearing) return;
      // A browser that wants a gesture before it plays sound asks for a tap on its own screen (#644).
      let unlocked = false;
      void created.unlock().then(
        () => {
          if (player !== current || !hearing) return;
          unlocked = true;
          sounding = created;
          waitForTap(null);
        },
        () => {},
      );
      const retry = () => {
        if (player !== current || !hearing) return;
        void created.unlock().then(
          () => {
            if (player !== current || !hearing) return;
            sounding = created;
            waitForTap(null);
          },
          (reason) => {
            if (player !== current || !hearing) return;
            failed(
              reason instanceof Error
                ? `Couldn't enable sound: ${reason.message}`
                : "Couldn't enable sound. Check this device's audio output and try again.",
              reason,
            );
            waitForTap(retry);
          },
        );
      };
      setTimeout(() => {
        if (!unlocked && player === current && hearing) waitForTap(retry);
      }, 500);
    })
    .catch(() => {});
}

setSoundClock((id) => {
  const progress =
    connected?.isConnected && connected.timeSyncInfo.synced && group === id
      ? connected.trackProgress
      : null;
  return progress ? { position: progress.positionMs / 1000, speed: progress.playbackSpeed } : null;
});
