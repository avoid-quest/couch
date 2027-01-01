import type { SendspinCoreConfig } from "@sendspin/sendspin-js";
import workletUrl from "./live-worklet.ts?worker&url";
import type { FeedStatus, FromFeed, FeedMessage, ToFeed, WorkletMessage } from "./live-feed";
import { createLiveRing, liveRingReader, onLiveRing, type LiveRing } from "./live-ring";
import { createLiveSources } from "./live-sources";
import { holdAudioSession } from "@avoid.quest/media/playback";
import { addStats, noStats, type LiveClock } from "@avoid.quest/media/sync";
import { median } from "../../shared/live-need";
import { sendspinPower } from "../../shared/volume";
import type { CouchApp } from "../../shared/app-bridge";
import { couchApp } from "./native-context";

// Couch's player for all synced sound, Live and a group's, except a group's where no worklet plays well (sendspin.ts
// playsWorklets): the SDK's plays that. Its feed (live-feed.ts), in its own Worker, keeps the SDK's connection, clock
// sync and decoding, and hands each decoded chunk straight to an AudioWorklet, which plays them as one sound: a
// group's at its time (@avoid.quest/media/sync), Live's as soon as it can (live-hider.ts). Where a worklet can't play
// well, Live's chunks come to this page, which starts them itself (live-sources.ts). The SDK's own player
// (scheduler.js) starts each chunk as its own buffer, in batches 15 ms apart, and follows its clock by adding or
// dropping a sample in a chunk: a click each time. This page keeps the AudioContext, its output readings and volume,
// none of which waits on a chunk of a group's.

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
// As often as the worklet reports (live-worklet.ts).
const reportSec = 0.1;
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

// Plays what the feed sends through this page's own buffers, and tells it how that went as the worklet does.
function playHere(context: AudioContext, output: AudioNode, feed: MessagePort, ring?: LiveRing) {
  const sources = createLiveSources(context, output, !!ring);
  let epoch = 0,
    reported = 0;
  const report = () => {
    if (context.currentTime - reported < reportSec) return;
    reported = context.currentTime;
    feed.postMessage({ epoch, stats: sources.takeStats() });
  };
  const atEnd = (end: () => void) =>
    context.addEventListener("statechange", () => context.state === "closed" && end());
  if (ring) {
    // Not where chunks come as messages: there it may plan more than once for those that waited, and with longer plans it
    // would stay behind.
    const seen = () => document.visibilityState === "visible" && sources.comesBack();
    document.addEventListener("visibilitychange", seen);
    atEnd(() => document.removeEventListener("visibilitychange", seen));
    const reader = liveRingReader(ring, sources);
    return atEnd(
      onLiveRing(ring, () => {
        reader.take(0);
        epoch = reader.epoch;
        sources.planIfDue();
        report();
      }),
    );
  }
  // Planned once for all the chunks that wait, or twice, as a slow phone's page can't for each: it hears its own message
  // after theirs, or in Chrome after the first of them. A timer would do too, but a hidden and silent page's come once a
  // second.
  const { port1: planner, port2: planned } = new MessageChannel();
  let isDue = false;
  planner.onmessage = () => {
    isDue = false;
    sources.planIfDue();
  };
  atEnd(() => planner.close());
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

// Settles once the app has seen to Live's last short output. The next one opens after that, or the app would take one for
// the other where Live is left and joined again at once.
let lastShort: Promise<void> = Promise.resolve();

const startWorker = () =>
  new Worker(new URL("./live-feed-worker.ts", import.meta.url), { type: "module" });
// One that waits for a join (parts.ts liveToJoin): it holds no connection.
let ready: Worker | undefined;
export function endReady() {
  ready?.terminate();
  ready = undefined;
}
export function getReady() {
  if (ready) return;
  ready = startWorker();
  // It didn't load or failed: the join starts its own.
  ready.onerror = endReady;
  ready.postMessage({ type: "ready", pageMs: performance.now() } satisfies ToFeed);
}

export class LivePlayer {
  // Told of what leads a group's sound to its output, so its owner can put Bass and Treble there.
  onOutput: ((context: AudioContext, gain: AudioNode) => void) | undefined;
  // Told when the Worker fails, so its owner can start a new player.
  onStopped: ((reason: Error) => void) | undefined;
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
  private isAttached = false;
  private ready: Promise<void> | undefined;
  private short: Promise<boolean> | undefined;
  private ended = false;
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
  // How late the latest chunk since the last sample arrived in a group.
  private arrival: number | undefined;

  constructor(
    config: SendspinCoreConfig,
    private isLive: boolean,
    private hasWorklet = true,
  ) {
    const { storage, onStateChange, ...rest } = config;
    this.storage = storage;
    this.onStateChange = onStateChange;
    const stored = sdkKeys.flatMap((key) => {
      const value = storage?.getItem(key);
      return value == null ? [] : [[key, value] as [string, string]];
    });
    this.worker = (isLive && ready) || startWorker();
    if (isLive) ready = undefined;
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
    if (this.isLive && couchApp?.liveOutput)
      await (this.short ??= this.openShort(couchApp.liveOutput));
    // Live may have ended while the app answered.
    if (!this.ended) await this.run();
  }
  private async run() {
    const context = this.open();
    await Promise.all([this.ready, context.state !== "running" && context.resume()]);
  }
  // Live in Couch's Linux app: an output with short buffers, or another one where they don't hold. Resolves once the
  // first runs, while the app still sees to its threads.
  private openShort(liveOutput: NonNullable<CouchApp["liveOutput"]>) {
    const opened = lastShort.then(async () => {
      if (!this.ended) await liveOutput(false).catch(() => {});
      if (this.ended) return false;
      await this.run().catch(() => {});
      return true;
    });
    lastShort = opened.then(async (isOpen) => {
      if (!isOpen) return;
      const stays = await liveOutput(true).catch(() => false);
      if (this.ended) return;
      // Chromium closes an output that was silent for 30 s, and the next sound opens one the app doesn't know of. It
      // doesn't while the sound also goes to a node that leads nowhere (its realtime_audio_destination_handler.cc).
      if (stays) return void this.gain?.connect(this.context!.createAnalyser());
      this.close();
      this.interrupt();
      await this.run().catch((reason) => this.onStopped?.(reason));
    });
    return opened;
  }

  destroy() {
    this.ended = true;
    // The feed says goodbye to Core and closes its Worker.
    this.send({ type: "destroy" });
    this.close();
  }
  private close() {
    clearInterval(this.reader);
    // What plays still fades out, which a closed context would cut: it's heard this much later.
    const context = this.context,
      fadedMs = closeMs + (this.ahead ?? context?.outputLatency ?? 0) * 1000;
    setTimeout(() => void context?.close().catch(() => {}), fadedMs);
    this.release?.();
    this.context = this.gain = undefined;
    this.isAttached = false;
  }

  // The most the render clock ran ahead of what's heard over the last second (ms): how long before
  // its time a sample must reach the worklet. Undefined until the output's latency is read.
  outputMs() {
    return this.ahead === undefined ? undefined : this.ahead * 1000;
  }

  // What the browser reports of its output (ms): 0 until it runs, and where it never tells.
  reportedMs() {
    return (this.context?.outputLatency || 0) * 1000;
  }
  setSyncDelay(ms: number) {
    this.send({ type: "delay", ms });
  }

  // Once a second, in a group: how late the latest chunk since the last sample arrived.
  sampleArrival() {
    const arrival = this.arrival;
    this.arrival = undefined;
    return arrival;
  }

  // Once a second, for Live: how often it fell silent since the last sample. Undefined when the second can't be
  // counted: the listener wasn't playing on a context that ran throughout it.
  sampleLoss(counted: boolean) {
    const sounding =
      counted && !this.interrupted && this.context?.state === "running" && this.isAttached;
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
    if (status.arrivals.length)
      this.arrival = Math.max(this.arrival ?? -Infinity, ...status.arrivals);
    addStats(this.second, status.stats);
    if (volumeChanged) this.updateVolume();
    // A silent page in a hidden tab gets its own timers once a second, but its Worker's messages ten times.
    if (!this.isLive && performance.now() - (this.readings.at(-1)?.at ?? 0) > 2 * readingMs)
      this.read();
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
        this.context = this.gain = undefined;
        void context.close().catch(() => {});
        release();
      }
      throw error;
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
    // Chunks and the player's reports pass between it and the feed directly.
    const { port1, port2 } = new MessageChannel(),
      // Without waitAsync, as in an older Firefox, a page would never hear of what is in it.
      ring = this.hasWorklet || "waitAsync" in Atomics ? createLiveRing() : undefined;
    if (this.hasWorklet) {
      const node = new AudioWorkletNode(context, "couch-live", {
        numberOfInputs: 0,
        outputChannelCount: [2],
      });
      node.connect(gain);
      node.port.postMessage({ port: port1, ring, isLive: this.isLive }, [port1]);
    } else playHere(context, gain, port1, ring);
    this.isAttached = true;
    this.send({ type: "port", port: port2, ring }, [port2]);
    this.sendClock();
    context.addEventListener("statechange", () => {
      if (this.context === context) this.interrupt();
    });
    // Live plays by no clock.
    if (!this.isLive) this.reader = setInterval(() => this.read(), readingMs);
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
    // What it read before the context reported its output's latency doesn't count.
    if (reading.measured && !this.measured) {
      this.readings = [];
      this.reports = [];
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
    else if (!this.reports.length || this.reported !== Math.floor(now / windowMs)) this.report(now);
    if (this.latency === undefined) return;
    const clocks = this.readings.map(({ clock }) => clock);
    const offset = median(clocks)! - this.latency;
    if (full) this.ahead = Math.max(...clocks) - offset;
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
