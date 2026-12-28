import type { SendspinCoreConfig } from "@sendspin/sendspin-js";
import workletUrl from "./live-worklet.ts?worker&url";
import type { FeedStatus, FromFeed, FeedMessage } from "./live-feed";
import { createLiveRing } from "./live-ring";
import { holdAudioSession } from "@avoid.quest/media/playback";
import { addStats, noStats, type LiveClock } from "@avoid.quest/media/sync";
import { median } from "../../shared/live-need";
import { sendspinPower } from "../../shared/volume";

// Couch's player for all synced sound, Live and a group's, except where the SDK's plays (sendspin.ts
// sdkPlays). Its feed (live-feed.ts), in its own Worker, keeps the SDK's connection, clock sync and
// decoding, and hands each decoded chunk straight to an AudioWorklet (@avoid.quest/media/sync); it needs to
// reach it only before its frame is rendered. The worklet plays them as one sound. The SDK's own player
// (scheduler.js) starts each chunk as its own buffer, in batches 15 ms apart, and follows its clock by
// adding or dropping a sample in a chunk: a click each time. This page keeps the AudioContext, its output
// readings, volume and what a Live listener declares, none of which waits on a chunk.

// Chromium on a Linux computer asks its Pulse server how late sound is. PipeWire's counts a whole step of sound as played
// when it takes it (its pulse-server.c, do_process_done()), so it tells half a step too little on average. That step is
// the context's own buffer, unless another app asks for a shorter one.
const linuxChromium = /X11; Linux.*Chrome\//;

// The storage keys of the SDK's core (its identity, volume, Sync delay and pairing stores). The feed reads them
// once; what it saves comes back here.
const sdkKeys = [
  "sendspin-identity-sk",
  "sendspin-volume",
  "sendspin-muted",
  "sendspin-psks",
  "sendspin-pairing-psk",
  "sendspin-pair-failures",
  "sendspin-static-delay-ms-v2",
];

// Chromium's getOutputTimestamp() gives the frame being heard and when; Firefox and Safari give the
// frame being rendered (the SDK's reportsContextTimeAtRenderPosition, which it doesn't export).
// There the output latency the context reports stands in.
const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
const heardStamps = !(
  /Firefox/i.test(userAgent) ||
  (/Safari/i.test(userAgent) && !/Chrome|Chromium|Edg|OPR/i.test(userAgent))
);
// Readings 17 ms apart land at different points of a render callback, whatever its length (2.7 to 21 ms at 48 kHz),
// so over a second their median places the render clock and the highest is the most it runs ahead, each within a
// millisecond or two. 20 ms apart they'd all land at the same point of a callback of 10 or 20 ms, and that point
// drifts through it.
const readingMs = 17;
const windowMs = 1000;
// An output's latency stays the same number: on a tape, six fresh outputs each kept their place to 0.2 ms, while
// Chrome's report of it wandered by up to 25 ms in its first ten seconds and by a few ms after. So it's read over
// half a second to start with, and in a group then only corrected, to the median of thirty seconds that leave out the
// first ten, once that is 3 ms away: 1 ms from where the reports settled on average, in twelve runs of a minute.
const startMs = 500;
const settlingSeconds = 10;
const reportSeconds = 30;
const correctedSec = 0.003;
// Until that half second is read it plays by what it has, from 60 ms of readings on: on twelve fresh outputs those
// were 5.5 ms off that half second at most, one reading 20.
const firstMs = 60;
// Five seconds that report more than 50 ms off are another output (Bluetooth): reports of one that stays wander by
// half of that at most, and under heavy load by more for a few seconds.
const anotherSec = 0.05;
const anotherSeconds = 5;
// Longer than a callback and the worklet's fade of 5 ms.
const closeMs = 100;
// The SDK's volume curve and ramp (scheduler.js perceptualGain, VOLUME_RAMP_TIME_CONSTANT_SEC): Core
// sends it the number that plays at Couch's gain.
const gainOf = (volume: number, muted: boolean) => (muted ? 0 : (volume / 100) ** sendspinPower);
const volumeRampSec = 0.015;

// How far the render clock runs ahead of what's heard (s), and whether that includes the output's own
// latency, not only the context's base latency.
type Latency = { latency: number; measured: boolean };
function heard(context: AudioContext, now: number): Latency | undefined {
  // Hidden while relaxed sound plays on Android (sendspin.ts); zero until the output runs.
  const stamp = context.getOutputTimestamp?.();
  if (!stamp?.contextTime || !stamp.performanceTime) return undefined;
  const heardNow = stamp.contextTime + (now - stamp.performanceTime) / 1000,
    latency = context.currentTime - heardNow;
  // Chrome gives a stamp from before the output ran for its first 50 ms or so: seconds ahead of what's rendered.
  return latency < 0 ? undefined : { latency, measured: true };
}
// Just after resume() a context may report only its base latency; Safari before 18.4 never reports
// an output latency.
function reported(context: AudioContext): Latency {
  const output = context.outputLatency || 0;
  return { latency: context.baseLatency + output, measured: output > 0 };
}

export class LivePlayer {
  // Told when the Worker fails, so its owner can start a new player.
  onStopped: ((reason: Error) => void) | undefined;
  // Told as it reads its output.
  onOutput: (() => void) | undefined;
  private isLive: boolean;
  private worker: Worker;
  private storage: SendspinCoreConfig["storage"];
  private onStateChange: SendspinCoreConfig["onStateChange"];
  // What the feed last reported, and the promises connect() returned.
  private feed: FeedStatus | undefined;
  private connecting: {
    resolve: () => void;
    reject: (reason: Error) => void;
  }[] = [];
  private context: AudioContext | undefined;
  // Tells Safari that this page no longer plays.
  private release: (() => void) | undefined;
  private gain: GainNode | undefined;
  private node: AudioWorkletNode | undefined;
  private ready: Promise<void> | undefined;
  // The last second's readings, two at least: when (ms), the render clock less performance.now() (s), and the output's latency (s).
  private readings: { at: number; clock: number; latency: number }[] = [];
  // The latency of each second since the output started (s), and the second the last is from.
  private reports: number[] = [];
  private reported = 0;
  // The latency it keeps, the clock's offset at what's heard, and the most the clock runs ahead of that (s).
  private latency: number | undefined;
  private offset: number | undefined;
  private ahead: number | undefined;
  private measured = false;
  // What the output's reports leave out (s).
  private untold = 0;
  private reader: ReturnType<typeof setInterval> | undefined;
  private interrupted = false;
  // What the feed reported since the last samples.
  private second = noStats();
  // How late the latest chunk since the last sample arrived in a group, and for Live that of each of its reports.
  private arrival: number | undefined;
  private arrivals: number[] = [];
  // Whether it measures or waits to be placed (live-feed.ts): what the feed last said, from the start
  // a player created with no need measures.
  private measure: boolean;

  constructor(config: SendspinCoreConfig, isLive: boolean) {
    const { storage, onStateChange, ...rest } = config;
    this.isLive = isLive;
    this.storage = storage;
    this.onStateChange = onStateChange;
    this.measure = !config.minBufferMs;
    const stored = sdkKeys.flatMap((key) => {
      const value = storage?.getItem(key);
      return value == null ? [] : [[key, value] as [string, string]];
    });
    this.worker = new Worker(new URL("./live-feed-worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data }: MessageEvent<FromFeed>) => this.receive(data);
    // A Worker whose script didn't load has no connection to retry. Once it runs (it reports ten
    // times a second), an uncaught error doesn't stop it, so it plays on.
    this.worker.onerror = (event) => {
      if (this.feed) return console.error("Couch live feed:", event.message);
      const error = new Error("Couch's player stopped.");
      for (const { reject } of this.connecting.splice(0)) reject(error);
      this.onStopped?.(error);
    };
    this.send({ type: "start", config: rest, stored, isLive });
  }

  connect() {
    return new Promise<void>((resolve, reject) => {
      this.connecting.push({ resolve, reject });
      this.send({ type: "connect" });
    });
  }
  setMinBufferMs(ms: number) {
    this.send({ type: "minBuffer", ms });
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
  // Where the track is now: where the feed last read it, moved on since at its speed.
  get trackProgress() {
    const progress = this.feed?.progress;
    if (!progress) return null;
    const passedMs = performance.now() - this.feed!.at,
      positionMs = progress.positionMs + passedMs * progress.playbackSpeed;
    return {
      ...progress,
      positionMs: progress.durationMs ? Math.min(positionMs, progress.durationMs) : positionMs,
    };
  }

  // Call from a tap, before any other await, as the SDK's unlock().
  async unlock() {
    const context = this.open();
    await Promise.all([this.ready, context.state !== "running" && context.resume()]);
  }

  destroy() {
    clearInterval(this.reader);
    // The feed says goodbye to Core and closes its Worker.
    this.send({ type: "destroy" });
    // What plays still fades out, which a closed context would cut: it's heard this much later.
    const context = this.context,
      fadedMs = closeMs + (this.ahead ?? 0) * 1000;
    setTimeout(() => void context?.close().catch(() => {}), fadedMs);
    this.release?.();
    this.context = this.gain = this.node = undefined;
  }

  // The most the render clock ran ahead of what's heard over the last second (ms): how long before
  // its time a sample must reach the worklet. Undefined until the output's latency is read.
  outputMs() {
    return this.ahead === undefined ? undefined : this.ahead * 1000;
  }

  // Whether it still measures, or waits to be placed: it plays nothing.
  get measuring() {
    return this.measure;
  }
  // It declared its need: its next stream clear or start is Core placing it there.
  declared() {
    this.send({ type: "declared" });
  }
  // Once a second, in a group: how late the latest chunk since the last sample arrived.
  sampleArrival() {
    const arrival = this.arrival;
    this.arrival = undefined;
    return arrival;
  }
  // For Live: how late the latest chunk of each tenth of a second since the last sample arrived, as a hidden tab may
  // sample only once a second. Undefined when its context didn't run throughout: a page that stood still reads them
  // late.
  sampleArrivals() {
    const late = this.arrivals.splice(0);
    return this.interrupted || this.context?.state !== "running" ? undefined : late;
  }

  // Once a second: the chunks lost since the last sample. Undefined when the second can't be counted: the listener
  // wasn't playing on a context that ran throughout it.
  sampleLoss(counted: boolean) {
    const sounding =
      counted &&
      !this.interrupted &&
      this.timeSyncInfo.synced &&
      this.context?.state === "running" &&
      !!this.node;
    const { lost } = this.second;
    this.second = noStats();
    this.interrupted = false;
    return sounding ? lost : undefined;
  }

  private send(message: FeedMessage, transfer: Transferable[] = []) {
    this.worker.postMessage({ ...message, pageMs: performance.now() }, transfer);
  }

  private receive(message: FromFeed) {
    if (message.type === "state") return this.onStateChange?.(message.state);
    if (message.type === "store") return this.storage?.setItem(message.key, message.value);
    if (message.type === "connected") {
      for (const { resolve, reject } of this.connecting.splice(0))
        if (message.error) reject(new Error(message.error));
        else resolve();
      return;
    }
    const status = message.status,
      volumeChanged = status.volume !== this.feed?.volume || status.muted !== this.feed?.muted;
    this.feed = status;
    this.measure = status.measuring;
    if (status.arrivals.length) {
      const latest = Math.max(...status.arrivals);
      if (this.isLive) this.arrivals.push(latest);
      else this.arrival = Math.max(this.arrival ?? -Infinity, latest);
    }
    addStats(this.second, status.stats);
    if (volumeChanged) this.updateVolume();
    // A silent page in a hidden tab gets its own timers once a second, but its Worker's messages ten times.
    if (performance.now() - (this.readings.at(-1)?.at ?? 0) > 2 * readingMs) this.read();
    // The answer keeps the feed's idea of this page's clock right (pageClock), also in a page that only shows a picture.
    this.sendClock();
  }

  private open() {
    if (this.context) return this.context;
    const context = new AudioContext({
      sampleRate: this.feed?.sampleRate ?? 48_000,
      // A group plays later than it has to, so a busy computer gets more time for each callback: 1,024 frames in
      // Chrome, instead of 512 on Linux and 128 in the Mac app.
      latencyHint: this.isLive ? "interactive" : "playback",
    });
    this.context = context;
    this.untold = linuxChromium.test(navigator.userAgent) ? context.baseLatency / 2 : 0;
    const release = (this.release = holdAudioSession("playback"));
    this.ready = this.attach(context).catch((error) => {
      // A worklet caches a failed module fetch. A tap needs a fresh context to fetch it again.
      if (this.context === context) {
        this.context = this.gain = this.node = undefined;
        void context.close().catch(() => {});
        release();
      }
      throw error;
    });
    return context;
  }

  private async attach(context: AudioContext) {
    await context.audioWorklet.addModule(workletUrl);
    if (this.context !== context) return;
    const gain = context.createGain();
    this.gain = gain;
    this.updateVolume();
    gain.connect(context.destination);
    const node = new AudioWorkletNode(context, "couch-live", {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    node.connect(gain);
    this.node = node;
    // Chunks and the worklet's reports pass between the feed and the worklet directly.
    const { port1, port2 } = new MessageChannel(),
      ring = createLiveRing();
    node.port.postMessage({ port: port1, ring }, [port1]);
    this.send({ type: "port", port: port2, ring }, [port2]);
    this.sendClock();
    context.addEventListener("statechange", () => this.interrupt());
    this.reader = setInterval(() => this.read(), readingMs);
  }

  private updateVolume() {
    const gain = this.gain,
      context = this.context,
      feed = this.feed;
    if (!gain || !context || !feed) return;
    gain.gain.setTargetAtTime(gainOf(feed.volume, feed.muted), context.currentTime, volumeRampSec);
  }

  // Where the context's clock stands, for the feed to map stamps with; none until it's read.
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

  // The context stopped or ran again, maybe on another output: nothing it read counts any more.
  private interrupt() {
    this.interrupted = true;
    this.readings = [];
    this.begin();
  }

  // An output begins: what plays next is placed by its own latency, not glided there from the last one's.
  // Live keeps the first it read, on any output: its need has the same number in it, so when it's heard doesn't depend
  // on it, and another would only move its sound before Core has moved its place.
  private begin() {
    if (!this.isLive) {
      this.reports = [];
      this.latency = undefined;
    }
    this.offset = this.ahead = undefined;
    this.sendClock();
    this.send({ type: "reset" });
  }

  private read(now = performance.now()) {
    const context = this.context;
    if (context?.state !== "running") return;
    const reading = heardStamps ? heard(context, now) : reported(context);
    if (!reading) return;
    // What it read before the context reported its output's latency doesn't count.
    if (reading.measured && !this.measured) {
      this.readings = [];
      if (!this.isLive) this.reports = [];
    }
    this.measured = reading.measured;
    while (this.readings.length > 1 && now - this.readings[0]!.at >= windowMs)
      this.readings.shift();
    const clock = context.currentTime - now / 1000;
    this.readings.push({ at: now, clock, latency: reading.latency + this.untold });
    const readMs = now - this.readings[0]!.at,
      full = readMs >= startMs;
    if (readMs < firstMs) return;
    if (!this.reports.length && !full) this.latency = this.told();
    else if (!this.reports.length || (!this.isLive && this.reported !== Math.floor(now / windowMs)))
      this.report(now);
    if (this.latency === undefined) return;
    const clocks = this.readings.map(({ clock }) => clock);
    const offset = median(clocks)! - this.latency;
    if (full) {
      this.ahead = Math.max(...clocks) - offset;
      this.onOutput?.();
    }
    if (offset !== this.offset) {
      this.offset = offset;
      this.sendClock();
    }
  }

  private told() {
    return median(this.readings.map(({ latency }) => latency))!;
  }

  // Once a second, the first as soon as half a second is read.
  private report(now: number) {
    this.reported = Math.floor(now / windowMs);
    const told = this.told(),
      reports = (this.reports = [...this.reports, told].slice(-settlingSeconds - reportSeconds)),
      latest = reports.slice(-anotherSeconds);
    if (
      latest.length === anotherSeconds &&
      latest.every((report) => Math.abs(report - this.latency!) > anotherSec)
    )
      return this.begin();
    if (this.reports.length === 1) this.latency = told;
    if (this.reports.length < settlingSeconds + reportSeconds) return;
    const settled = median(this.reports.slice(settlingSeconds))!;
    if (Math.abs(settled - this.latency!) > correctedSec) this.latency = settled;
  }
}
