import type * as Sendspin from "@sendspin/sendspin-js";
import type {
  Codec,
  SendspinPlayer,
  SendspinPlayerConfig,
} from "@sendspin/sendspin-js";

import type { LiveAudioSettings } from "../../shared/audio-settings";
import { median, steadyMs, windowSeconds } from "../../shared/live-need";
import { present } from "../../shared/present";
import type { Tone } from "../../shared/tone";
import { apiFetch, coreAnswerMs } from "../api/client";
import { ignore } from "../ignore";
import { failed } from "../toasts";
import { reportBehind } from "./behind";
import { storage } from "./device-id";
import type { LivePlayer } from "./live-player";
import { isAndroid } from "./presentation";
import {
  limitMs,
  measureRoomArrivals,
  recurringLateMs,
  roomOutputMs,
  roomReportedMs,
  sampleRoomArrival,
} from "./room-arrivals";
import type { Credentials } from "./session";
import { setSoundClock } from "./sound-clock";
import { waitForTap } from "./tap-to-hear";
import { createTone } from "./tone";

type Player = SendspinPlayer | LivePlayer;
const isOwn = (player: Player): player is LivePlayer => "sampleLoss" in player;
export const playsWorklets = () =>
  !isAndroid() && !isIOS() && "audioWorklet" in AudioContext.prototype;
const isIOS = () =>
  /iPad|iPhone|iPod/u.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const correction = { sync: { samplesBelowMs: 0, rate1AboveMs: 1 } };
const nearMs = 10;
const liveCodecs = (codec: LiveAudioSettings["codec"]): Codec[] | undefined => {
  if (codec !== "auto") return codec === "pcm" ? ["pcm"] : ["opus", "pcm"];
  if (!playsWorklets()) return undefined;
  return coreAnswerMs() < nearMs ? ["pcm", "opus"] : ["opus", "pcm"];
};
let player: Promise<Player> | null = null;
let connected: Player | null = null;
let group: string | undefined;
let hearing = false;
let configuration: string | undefined;
const dispose = (stopped: Player) => {
  const session = navigator.mediaSession,
    kept = session && {
      metadata: session.metadata,
      playbackState: session.playbackState,
    };
  stopped.destroy();
  if (session) Object.assign(session, kept);
};
const AndroidAudioContext =
  typeof AudioContext !== "undefined" && isAndroid() ? AudioContext : undefined;
if (AndroidAudioContext)
  Object.defineProperty(AndroidAudioContext.prototype, "getOutputTimestamp", {
    configurable: true,
    value: undefined,
  });
const firefox = /(?:Linux|Macintosh).*Firefox\/(?<version>\d+)/u.exec(
  globalThis.navigator?.userAgent ?? ""
);
if (typeof AudioContext !== "undefined" && firefox && Number(firefox[1]) < 164)
  Object.defineProperties(AudioContext.prototype, {
    outputLatency: { configurable: true, value: 0.04 },
    getOutputTimestamp: { configurable: true, value: undefined },
  });
let latencyHint: AudioContextLatencyCategory | undefined;
if (AndroidAudioContext)
  globalThis.AudioContext = class extends AndroidAudioContext {
    constructor(options?: AudioContextOptions) {
      super(
        latencyHint && options?.latencyHint === undefined
          ? { ...options, latencyHint }
          : options
      );
    }
  };
const playRelaxed = (relaxed: boolean) => {
  latencyHint = relaxed ? "playback" : undefined;
};
const untoldMs = /Firefox/u.test(globalThis.navigator?.userAgent ?? "")
  ? 0
  : 29;
const androidHorizonSec = 1.5;
let horizonCapped = false;
const capAndroidHorizon = (sendspin: typeof Sendspin) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The library keeps this to itself, so it has no type.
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
const steadySteps = 8;
const freshSec = 0.002;
const mostSteadyMs = 300;
const clocks = new WeakMap<
  AudioContext,
  {
    since: number;
    time: number;
    leads: number[];
    runs: boolean;
    isAwaited: boolean;
  }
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
  if (clock.leads.length === 2) clock.since = now;
  const isSteady =
    clock.leads.length === steadySteps &&
    lead >= Math.max(...clock.leads) - freshSec;
  clock.runs = isSteady || now - clock.since > mostSteadyMs;
  return clock.runs;
};
const afterNextStep = (context: AudioContext, look: () => void) => {
  const clock = clockOf(context);
  if (clock.isAwaited) return;
  clock.isAwaited = true;
  const silence = context.createConstantSource();
  silence.offset.value = 0;
  silence.connect(context.destination);
  // oxlint-disable-next-line unicorn/prefer-add-event-listener -- It ends once, and only this waits for it.
  silence.onended = () => {
    clock.isAwaited = false;
    look();
  };
  silence.start();
  silence.stop(context.currentTime + 0.02);
};
const looksMs = 2000;
const steadied = new WeakSet<AudioContext>();
const steadyClock = (scheduler: unknown, context: AudioContext) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The library keeps this to itself, so it has no type.
  const { clockSource } = scheduler as {
    clockSource?: {
      getEstimatedTime?: (timeSec: number, nowMs: number) => number;
    };
  };
  if (!clockSource?.getEstimatedTime || steadied.has(context)) return;
  steadied.add(context);
  let looks: { at: number; lead: number }[] = [];
  const look = () => {
    const at = performance.now();
    looks.push({ at, lead: context.currentTime - at / 1000 });
    while (at - present(looks[0], "A look at the clock").at >= looksMs)
      looks.shift();
  };
  const follow = () => {
    if (context.state !== "running") return;
    look();
    afterNextStep(context, follow);
  };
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
let tone: Tone | undefined;
let setTone: ReturnType<typeof createTone> | undefined;
const openTone = (
  context: AudioContext,
  gain: AudioNode,
  output: AudioNode = context.destination
) => {
  setTone = createTone(context, gain, output);
  setTone(tone);
};
const opened = new WeakSet<AudioContext>();
const openRoomTone = (scheduler: unknown, context: AudioContext) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The library keeps this to itself, so it has no type.
  const { gainNode, streamDestination } = scheduler as {
    gainNode?: AudioNode | null;
    streamDestination?: AudioNode | null;
  };
  if (!gainNode || opened.has(context)) return;
  opened.add(context);
  openTone(context, gainNode, streamDestination ?? undefined);
};
let startsChunks = false;
let batchWrapped = false;
const waitForClock = (sendspin: typeof Sendspin) => {
  const scheduling = sendspin.AudioScheduler?.prototype;
  if (batchWrapped || !scheduling) return;
  batchWrapped = true;
  // oxlint-disable-next-line typescript/unbound-method -- It is called with its own `this` below.
  const batch = scheduling.processAudioQueue;
  scheduling.processAudioQueue = function (...args) {
    const context = this.getAudioContext();
    if (context) openRoomTone(this, context);
    if (AndroidAudioContext && latencyHint)
      Object.assign(this, { unreportedOutputLatencySec: untoldMs / 1000 });
    if (latencyHint && context?.state === "running" && !clockRuns(context))
      return afterNextStep(context, () => this.processAudioQueue(...args));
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
const chunkEnds = new WeakMap<BaseAudioContext, number>();
let startWrapped = false;
const fillWholeFrames = () => {
  if (startWrapped || typeof AudioBufferSourceNode === "undefined") return;
  startWrapped = true;
  // oxlint-disable-next-line typescript/unbound-method -- It is called with its own `this` below.
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (
    this: AudioBufferSourceNode,
    ...args
  ) {
    const [when, offset = 0] = args,
      { buffer, context, playbackRate } = this;
    if (!startsChunks || !buffer || when === undefined)
      return start.apply(this, args);
    const rate = context.sampleRate,
      frames = (buffer.duration - offset) * rate,
      starts = when * rate,
      last = chunkEnds.get(context);
    const from =
        last !== undefined && Math.abs(starts - last) < 1
          ? last
          : Math.round(starts),
      isWhole = playbackRate.value === 1 && !offset,
      to = isWhole
        ? from + buffer.length
        : Math.round(starts + frames / playbackRate.value);
    if (frames < 1 || to <= from) {
      chunkEnds.set(context, from);
      return start.call(this, from / rate, buffer.duration);
    }
    chunkEnds.set(context, to);
    if (!isWhole) {
      playbackRate.cancelScheduledValues(0);
      playbackRate.setValueAtTime((frames / (to - from)) * (1 + 1e-6), 0);
    }
    return start.call(this, from / rate, offset);
  };
};
const sendspinName = (name: string) =>
  new TextDecoder().decode(new TextEncoder().encode(name).subarray(0, 64), {
    stream: true,
  });
let latencyReadings: number[] = [];
let arrivals: number[] = [];
let bufferTimer: ReturnType<typeof setInterval> | undefined;
let sounding: Player | undefined;
let lossy: boolean[] = [];
const lossySeconds = 5;
const watchLive = (created: LivePlayer) => {
  if (connected !== created) return;
  const lost = created.sampleLoss(
    hearing && sounding === created && created.isPlaying
  );
  if (lost !== undefined) lossy = [...lossy, lost > 0].slice(-lossySeconds);
  reportBehind({ sound: lossy.filter(Boolean).length > lossySeconds / 2 });
};
const anotherMs = 50;
const earliersKey = "couch.earliers";
const earlierKey = "sendspin-static-delay-ms-v2";
let reports: number[] = [];
type Earlier = [outputMs: number, earlierMs: number];
const isEarlier = (value: unknown): value is Earlier =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((ms) => typeof ms === "number");
const keptEarliers = (): Earlier[] => {
  try {
    const kept: unknown = JSON.parse(storage.getItem(earliersKey) ?? "null");
    return Array.isArray(kept) ? kept.filter(isEarlier) : [];
  } catch {
    return [];
  }
};
const followOutput = (room: Player) => {
  const reportedMs = isOwn(room) ? room.reportedMs() : roomReportedMs();
  if (!reportedMs || !hearing) return;
  reports = [...reports, reportedMs].slice(-5);
  const outputMs = present(median(reports), "The output's latency"),
    isThis = (ms: number) => Math.abs(ms - outputMs) <= anotherMs;
  if (reports.length < 5 || !isThis(reportedMs)) return;
  const earliers = keptEarliers(),
    inUse = earliers.at(-1),
    known = earliers.findLast(([ms]) => isThis(ms)),
    saved = Number(storage.getItem(earlierKey)) || 0,
    isSet = saved !== inUse?.[1];
  if (known === inUse && !isSet) return;
  const earlier = isSet || !known ? saved : known[1],
    others = earliers.filter((output) => output !== known);
  storage.setItem(
    earliersKey,
    JSON.stringify([...others, [outputMs, earlier]])
  );
  if (earlier === saved) return;
  storage.setItem(earlierKey, String(earlier));
  room.setSyncDelay(earlier);
};
const needKey = "couch.sound-need";
const mostAtFirstMs = 1000;
let roomNeedMs: number | undefined;
const opensMs = AndroidAudioContext ? mostSteadyMs : 0;
let opens = false;
const declareRoomNeed = (room: Player) => {
  if (sounding !== room) return;
  followOutput(room);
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
  const next = Math.min(
    limitMs,
    Math.ceil(present(median(latencyReadings), "The output's latency") + lateMs)
  );
  if (Math.abs(next - (roomNeedMs ?? Infinity)) <= steadyMs) return;
  roomNeedMs = next;
  storage.setItem(needKey, String(next));
  if (own) return room.setNeedMs(next);
  room.setRequiredLeadTimeMs(next);
  room.setMinBufferMs(next);
};
// oxlint-disable-next-line complexity -- Its steps belong together, and their order is the point.
export function listen(
  on: boolean,
  watch: boolean,
  credentials: Credentials | null,
  name: string,
  live?: LiveAudioSettings & { sourceId?: string },
  joins = false,
  heardWith?: Tone
) {
  tone = heardWith;
  setTone?.(tone);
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
    void current?.then(dispose).catch(ignore);
    if (!on && !watch) return;
  }
  if (!credentials) return;
  configuration = next;
  const hear = on && !hearing;
  hearing = on;
  if (!on) waitForTap(null);
  function stopped(reason: unknown) {
    if (player !== current) return;
    player = connected = null;
    group = undefined;
    hearing = false;
    clearInterval(bufferTimer);
    reportBehind({ sound: false });
    failed("The sound didn't start.", reason);
    waitForTap(() => {
      if (configuration === next)
        listen(on, watch, credentials, name, live, false, tone);
    });
  }
  const current: Promise<Player> = (player ??= Promise.all([
    live || playsWorklets() ? undefined : import("@sendspin/sendspin-js"),
    live || playsWorklets() ? import("./live-player") : undefined,
    apiFetch(credentials, "/api/audio/session", {
      method: "POST",
      credentials: "include",
    }),
  ])
    .then(([sendspin, livePlayer]) => {
      if (sendspin) {
        fillWholeFrames();
        capAndroidHorizon(sendspin);
        waitForClock(sendspin);
        measureRoomArrivals(sendspin, () =>
          connected && !isOwn(connected) ? connected : null
        );
      }
      if (!live) {
        arrivals = [];
        latencyReadings = [];
        reports = [];
        roomNeedMs =
          Math.min(mostAtFirstMs, Number(storage.getItem(needKey))) ||
          undefined;
        opens = opensMs > 0 && !joins;
      }
      const options = {
        suite: "aesgcm",
        url: `${credentials.origin.replace(/^http/u, "ws")}/sendspin`,
        clientName: sendspinName(name),
        storage,
        ...(live
          ? { codecs: liveCodecs(live.codec), minBufferMs: 0 }
          : {
              requiredLeadTimeMs: opens
                ? (roomNeedMs ?? 250) + opensMs
                : roomNeedMs,
              minBufferMs: roomNeedMs,
            }),
        onStateChange: (state) => {
          if (player === current) group = state.groupState.group_id;
        },
      } satisfies SendspinPlayerConfig;
      storage.setItem("sendspin-output-latency-us", "");
      const created = livePlayer
        ? new livePlayer.LivePlayer(options, Boolean(live), playsWorklets())
        : new (present(sendspin, "Sendspin's player").SendspinPlayer)({
            ...options,
            correctionThresholds: correction,
          });
      if (player !== current) return created;
      connected = created;
      if (livePlayer && created instanceof livePlayer.LivePlayer) {
        created.onStopped = (reason) => {
          stopped(reason);
          dispose(created);
        };
        if (!live) created.onOutput = openTone;
      }
      lossy = [];
      bufferTimer = setInterval(
        () =>
          live && isOwn(created)
            ? watchLive(created)
            : declareRoomNeed(created),
        1000
      );
      // oxlint-disable-next-line promise/no-nesting -- It goes on by itself, and nothing waits for it.
      void created.connect().catch(ignore);
      return created;
    })
    .catch((reason: unknown) => {
      stopped(reason);
      throw reason;
    }));
  if (!hear) return;
  void current
    .then((created) => {
      if (player !== current || !hearing) return;
      let unlocked = false;
      void created.unlock().then(() => {
        if (player !== current || !hearing) return;
        unlocked = true;
        sounding = created;
        waitForTap(null);
      }, ignore);
      const retry = () => {
        if (player !== current || !hearing) return;
        void created.unlock().then(
          () => {
            if (player !== current || !hearing) return;
            sounding = created;
            waitForTap(null);
          },
          (reason: unknown) => {
            if (player !== current || !hearing) return;
            failed("The sound didn't start.", reason);
            waitForTap(retry);
          }
        );
      };
      setTimeout(() => {
        if (!unlocked && player === current && hearing) waitForTap(retry);
      }, 500);
    })
    .catch(ignore);
}

setSoundClock((id) => {
  const progress =
    connected?.isConnected && connected.timeSyncInfo.synced && group === id
      ? connected.trackProgress
      : null;
  return progress
    ? { position: progress.positionMs / 1000, speed: progress.playbackSpeed }
    : null;
});
