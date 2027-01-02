import { holdAudioSession } from "@avoid.quest/media/playback";
import { addStats, noStats, type LiveClock } from "@avoid.quest/media/sync";
import type { SendspinCoreConfig } from "@sendspin/sendspin-js";

import type { CouchApp } from "../../shared/app-bridge";
import { median } from "../../shared/live-need";
import { present } from "../../shared/present";
import { sendspinPower } from "../../shared/volume";
import { ignore } from "../ignore";
import type {
  FeedStatus,
  FromFeed,
  FeedMessage,
  ToFeed,
  WorkletMessage,
} from "./live-feed";
import {
  createLiveRing,
  liveRingReader,
  onLiveRing,
  type LiveRing,
} from "./live-ring";
import { createLiveSources } from "./live-sources";
import workletUrl from "./live-worklet.ts?worker&url";
import { couchApp } from "./native-context";

const linuxChromium = /X11; Linux.*Chrome\//u;

const sdkKeys = [
  "sendspin-identity-sk",
  "sendspin-volume",
  "sendspin-muted",
  "sendspin-psks",
  "sendspin-pairing-psk",
  "sendspin-pair-failures",
  "sendspin-static-delay-ms-v2",
];

const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
const heardStamps = !(
  /Firefox/iu.test(userAgent) ||
  // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and another name would pass as Safari
  (/Safari/i.test(userAgent) && !/Chrome|Chromium|Edg|OPR/iu.test(userAgent))
);
const readingMs = 17;
const windowMs = 1000;
const startMs = 500;
const settlingSeconds = 10;
const reportSeconds = 30;
const correctedSec = 0.003;
const firstMs = 60;
const anotherSec = 0.05;
const anotherSeconds = 5;
const reportSec = 0.1;
const closeMs = 100;
const gainOf = (volume: number, muted: boolean) =>
  muted ? 0 : (volume / 100) ** sendspinPower;
const volumeRampSec = 0.015;

type Latency = { latency: number; measured: boolean };
function heard(context: AudioContext, now: number): Latency | undefined {
  const stamp = context.getOutputTimestamp?.();
  if (!stamp?.contextTime || !stamp.performanceTime) return undefined;
  const heardNow = stamp.contextTime + (now - stamp.performanceTime) / 1000,
    latency = context.currentTime - heardNow;
  return latency < 0 ? undefined : { latency, measured: true };
}
function reported(context: AudioContext): Latency {
  const output = context.outputLatency || 0;
  return { latency: context.baseLatency + output, measured: output > 0 };
}

function playHere(
  context: AudioContext,
  output: AudioNode,
  feed: MessagePort,
  ring?: LiveRing
) {
  const sources = createLiveSources(context, output, !!ring);
  let epoch = 0,
    reportedAt = 0;
  const report = () => {
    if (context.currentTime - reportedAt < reportSec) return;
    reportedAt = context.currentTime;
    feed.postMessage({ epoch, stats: sources.takeStats() });
  };
  const atEnd = (end: () => void) =>
    context.addEventListener(
      "statechange",
      () => context.state === "closed" && end()
    );
  if (ring) {
    const seen = () =>
      document.visibilityState === "visible" && sources.comesBack();
    document.addEventListener("visibilitychange", seen);
    atEnd(() => document.removeEventListener("visibilitychange", seen));
    const reader = liveRingReader(ring, sources);
    return atEnd(
      onLiveRing(ring, () => {
        reader.take(0);
        epoch = reader.epoch;
        sources.planIfDue();
        report();
      })
    );
  }
  const { port1: planner, port2: planned } = new MessageChannel();
  let isDue = false;
  // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Set like this, the port starts by itself.
  planner.onmessage = () => {
    isDue = false;
    sources.planIfDue();
  };
  atEnd(() => planner.close());
  // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Set like this, the port starts by itself.
  feed.onmessage = ({ data }: MessageEvent<WorkletMessage>) => {
    if (data.type === "reset") {
      epoch = data.epoch;
      return sources.reset();
    }
    if (data.type !== "chunk") return;
    sources.push(data.chunk);
    if (!isDue) {
      isDue = true;
      planned.postMessage(null);
    }
    report();
  };
}

let lastShort: Promise<void> = Promise.resolve();

const startWorker = () =>
  new Worker(new URL("./live-feed-worker.ts", import.meta.url), {
    type: "module",
  });
let ready: Worker | undefined;
export function endReady() {
  ready?.terminate();
  ready = undefined;
}
export function getReady() {
  if (ready) return;
  ready = startWorker();
  // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The player that takes a waiting worker takes its place.
  ready.onerror = endReady;
  ready.postMessage({
    type: "ready",
    pageMs: performance.now(),
  } satisfies ToFeed);
}

export class LivePlayer {
  onOutput: ((context: AudioContext, gain: AudioNode) => void) | undefined;
  onStopped: ((reason: Error) => void) | undefined;
  private worker: Worker;
  private storage: SendspinCoreConfig["storage"];
  private onStateChange: SendspinCoreConfig["onStateChange"];
  private feed: FeedStatus | undefined;
  private connecting: {
    resolve: () => void;
    reject: (reason: Error) => void;
  }[] = [];
  private context: AudioContext | undefined;
  private release: (() => void) | undefined;
  private gain: GainNode | undefined;
  private isAttached = false;
  private ready: Promise<void> | undefined;
  private short: Promise<boolean> | undefined;
  private ended = false;
  private readings: { at: number; clock: number; latency: number }[] = [];
  private reports: number[] = [];
  private reported = 0;
  private latency: number | undefined;
  private offset: number | undefined;
  private ahead: number | undefined;
  private measured = false;
  private untold = 0;
  private reader: ReturnType<typeof setInterval> | undefined;
  private interrupted = false;
  private second = noStats();
  private arrival: number | undefined;

  constructor(
    config: SendspinCoreConfig,
    private isLive: boolean,
    private hasWorklet = true
  ) {
    const { storage, onStateChange, ...rest } = config;
    this.storage = storage;
    this.onStateChange = onStateChange;
    const stored = sdkKeys.flatMap((key): [string, string][] => {
      const value = storage?.getItem(key);
      return value === null || value === undefined ? [] : [[key, value]];
    });
    this.worker = (isLive && ready) || startWorker();
    if (isLive) ready = undefined;
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The player that takes a waiting worker takes its place.
    this.worker.onmessage = ({ data }: MessageEvent<FromFeed>) =>
      this.receive(data);
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The player that takes a waiting worker takes its place.
    this.worker.onerror = (event) => {
      // oxlint-disable-next-line no-console -- The page's log is the browser's console, and the app writes that to its own.
      if (this.feed) return console.error("Couch live feed:", event.message);
      const error = new Error("Couch's player stopped.");
      for (const { reject } of this.connecting.splice(0)) reject(error);
      this.onStopped?.(error);
    };
    this.send({ type: "start", config: rest, stored, isLive });
  }

  connect() {
    // oxlint-disable-next-line promise/avoid-new -- An error while it is set up has to refuse it as well.
    return new Promise<void>((resolve, reject) => {
      this.connecting.push({ resolve, reject });
      this.send({ type: "connect" });
    });
  }
  setNeedMs(ms: number) {
    this.send({ type: "need", ms });
  }
  get isConnected() {
    return this.feed?.connected ?? false;
  }
  get isPlaying() {
    return this.feed?.playing ?? false;
  }
  get timeSyncInfo() {
    return this.feed?.timeSync ?? { synced: false, offset: 0, error: 0 };
  }
  get trackProgress() {
    const { feed } = this,
      progress = feed?.progress;
    if (!progress) return null;
    const passedMs = performance.now() - feed.at,
      positionMs = progress.positionMs + passedMs * progress.playbackSpeed;
    return {
      ...progress,
      positionMs: progress.durationMs
        ? Math.min(positionMs, progress.durationMs)
        : positionMs,
    };
  }

  async unlock() {
    if (this.isLive && couchApp?.liveOutput)
      await (this.short ??= this.openShort(couchApp.liveOutput));
    if (!this.ended) await this.run();
  }
  private async run() {
    const context = this.open();
    await Promise.all([
      this.ready,
      context.state !== "running" && context.resume(),
    ]);
  }
  private openShort(liveOutput: NonNullable<CouchApp["liveOutput"]>) {
    const opened = lastShort.then(async () => {
      // oxlint-disable-next-line promise/no-nesting -- The next step waits for this one, and it has to go on also when this one failed.
      if (!this.ended) await liveOutput(false).catch(ignore);
      if (this.ended) return false;
      // oxlint-disable-next-line promise/no-nesting -- The next step waits for this one, and it has to go on also when this one failed.
      await this.run().catch(ignore);
      return true;
    });
    lastShort = opened.then(async (isOpen) => {
      if (!isOpen) return;
      // oxlint-disable-next-line promise/no-nesting -- The next step waits for this one, and it has to go on also when this one failed.
      const stays = await liveOutput(true).catch(() => false);
      if (this.ended) return;
      if (stays)
        return void this.gain?.connect(
          present(this.context, "The output").createAnalyser()
        );
      this.close();
      this.interrupt();
      // oxlint-disable-next-line promise/no-nesting -- The next step waits for this one, and it has to go on also when this one failed.
      await this.run().catch((reason: unknown) =>
        this.onStopped?.(
          reason instanceof Error ? reason : new Error(String(reason))
        )
      );
    });
    return opened;
  }

  destroy() {
    this.ended = true;
    this.send({ type: "destroy" });
    this.close();
  }
  private close() {
    clearInterval(this.reader);
    const context = this.context,
      fadedMs = closeMs + (this.ahead ?? context?.outputLatency ?? 0) * 1000;
    setTimeout(() => void context?.close().catch(ignore), fadedMs);
    this.release?.();
    this.context = this.gain = undefined;
    this.isAttached = false;
  }

  outputMs() {
    return this.ahead === undefined ? undefined : this.ahead * 1000;
  }

  reportedMs() {
    return (this.context?.outputLatency || 0) * 1000;
  }
  setSyncDelay(ms: number) {
    this.send({ type: "delay", ms });
  }

  sampleArrival() {
    const arrival = this.arrival;
    this.arrival = undefined;
    return arrival;
  }

  sampleLoss(counted: boolean) {
    const sounding =
      counted &&
      !this.interrupted &&
      this.context?.state === "running" &&
      this.isAttached;
    const { lost } = this.second;
    this.second = noStats();
    this.interrupted = false;
    return sounding ? lost : undefined;
  }

  private send(message: FeedMessage, transfer: Transferable[] = []) {
    this.worker.postMessage(
      { ...message, pageMs: performance.now() },
      transfer
    );
  }

  private receive(message: FromFeed) {
    if (message.type === "state") return this.onStateChange?.(message.state);
    if (message.type === "store")
      return this.storage?.setItem(message.key, message.value);
    if (message.type === "connected") {
      for (const { resolve, reject } of this.connecting.splice(0))
        if (message.error) reject(new Error(message.error));
        else resolve();
      return;
    }
    const status = message.status,
      volumeChanged =
        status.volume !== this.feed?.volume ||
        status.muted !== this.feed?.muted;
    this.feed = status;
    if (status.arrivals.length)
      this.arrival = Math.max(this.arrival ?? -Infinity, ...status.arrivals);
    addStats(this.second, status.stats);
    if (volumeChanged) this.updateVolume();
    if (
      !this.isLive &&
      performance.now() - (this.readings.at(-1)?.at ?? 0) > 2 * readingMs
    )
      this.read();
    this.sendClock();
  }

  private open() {
    if (this.context) return this.context;
    const context = new AudioContext({
      sampleRate: this.feed?.sampleRate ?? 48_000,
      latencyHint: this.isLive ? "interactive" : "playback",
    });
    this.context = context;
    this.untold = linuxChromium.test(navigator.userAgent)
      ? context.baseLatency / 2
      : 0;
    const release = (this.release = holdAudioSession("playback"));
    this.ready = this.attach(context).catch((reason: unknown) => {
      if (this.context === context) {
        this.context = this.gain = undefined;
        // oxlint-disable-next-line promise/no-nesting -- It goes on by itself, and nothing waits for it.
        void context.close().catch(ignore);
        release();
      }
      throw reason;
    });
    return context;
  }

  private async attach(context: AudioContext) {
    if (this.hasWorklet) await context.audioWorklet.addModule(workletUrl);
    if (this.context !== context) return;
    const gain = context.createGain();
    this.gain = gain;
    this.updateVolume();
    gain.connect(context.destination);
    this.onOutput?.(context, gain);
    const { port1, port2 } = new MessageChannel(),
      ring =
        this.hasWorklet || "waitAsync" in Atomics
          ? createLiveRing()
          : undefined;
    if (this.hasWorklet) {
      const node = new AudioWorkletNode(context, "couch-live", {
        numberOfInputs: 0,
        outputChannelCount: [2],
      });
      node.connect(gain);
      node.port.postMessage({ port: port1, ring, isLive: this.isLive }, [
        port1,
      ]);
    } else playHere(context, gain, port1, ring);
    this.isAttached = true;
    this.send({ type: "port", port: port2, ring }, [port2]);
    this.sendClock();
    context.addEventListener("statechange", () => {
      if (this.context === context) this.interrupt();
    });
    if (!this.isLive) this.reader = setInterval(() => this.read(), readingMs);
  }

  private updateVolume() {
    const gain = this.gain,
      context = this.context,
      feed = this.feed;
    if (!gain || !context || !feed) return;
    gain.gain.setTargetAtTime(
      gainOf(feed.volume, feed.muted),
      context.currentTime,
      volumeRampSec
    );
  }

  private sendClock() {
    const context = this.context,
      offset = this.offset;
    const clock: LiveClock | undefined =
      context && offset !== undefined
        ? {
            offset,
            sampleRate: context.sampleRate,
          }
        : undefined;
    this.send({ type: "clock", clock });
  }

  private interrupt() {
    this.interrupted = true;
    this.readings = [];
    this.begin();
  }

  private begin() {
    this.reports = [];
    this.latency = undefined;
    this.offset = this.ahead = undefined;
    this.sendClock();
    this.send({ type: "reset" });
  }

  private read(now = performance.now()) {
    const context = this.context;
    if (context?.state !== "running") return;
    const reading = heardStamps ? heard(context, now) : reported(context);
    if (!reading) return;
    if (reading.measured && !this.measured) {
      this.readings = [];
      this.reports = [];
    }
    this.measured = reading.measured;
    while (this.readings.length > 1 && now - this.oldestAt() >= windowMs)
      this.readings.shift();
    const clock = context.currentTime - now / 1000;
    this.readings.push({
      at: now,
      clock,
      latency: reading.latency + this.untold,
    });
    const readMs = now - this.oldestAt(),
      full = readMs >= startMs;
    if (readMs < firstMs) return;
    if (!this.reports.length && !full) this.latency = this.told();
    else if (
      !this.reports.length ||
      this.reported !== Math.floor(now / windowMs)
    )
      this.report(now);
    if (this.latency === undefined) return;
    const clocks = this.readings.map(({ clock: read }) => read);
    const offset = present(median(clocks), "The output's clock") - this.latency;
    if (full) this.ahead = Math.max(...clocks) - offset;
    if (offset !== this.offset) {
      this.offset = offset;
      this.sendClock();
    }
  }

  private oldestAt() {
    return present(this.readings[0], "A reading of the output").at;
  }

  private told() {
    return present(
      median(this.readings.map(({ latency }) => latency)),
      "The output's latency"
    );
  }

  private report(now: number) {
    this.reported = Math.floor(now / windowMs);
    const told = this.told(),
      reports = (this.reports = [...this.reports, told].slice(
        -settlingSeconds - reportSeconds
      )),
      latest = reports.slice(-anotherSeconds);
    if (
      latest.length === anotherSeconds &&
      latest.every(
        (report) =>
          Math.abs(report - present(this.latency, "The output's latency")) >
          anotherSec
      )
    )
      return this.begin();
    if (this.reports.length === 1) this.latency = told;
    if (this.reports.length < settlingSeconds + reportSeconds) return;
    const settled = present(
      median(this.reports.slice(settlingSeconds)),
      "The output's latency"
    );
    if (
      Math.abs(settled - present(this.latency, "The output's latency")) >
      correctedSec
    )
      this.latency = settled;
  }
}
