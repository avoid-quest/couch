import {
  SendspinCore,
  type DecodedAudioChunk,
  type SendspinCoreConfig,
} from "@sendspin/sendspin-js";
import { arrivalLateMs } from "./live-buffer";
import { liveRingWriter, type LiveRing } from "./live-ring";
import {
  addStats,
  contextFrame,
  noStats,
  pageClock,
  type LiveChunk,
  type LiveClock,
  type LiveMessage,
  type LiveStats,
} from "@avoid.quest/media/sync";

// The feed of Couch's player, in its own Worker (live-feed-worker.ts): the SDK's SendspinCore keeps the
// connection, its encryption, the clock sync and decoding, and each decoded chunk goes from here
// straight to the AudioWorklet (live-ring.ts), with where the context's clock stands. Nothing on its way
// waits for the page's main thread, where a render or a busy moment would hold every chunk behind it.
// The page (live-player.ts) keeps the AudioContext, its output readings and volume, and sends the
// clock this maps stamps with.

// Sendspin's audio chunk: type 4, its stamp (int64), then send_ahead (uint32, µs), which Core writes
// as it sends: half a step more shows Core applied a step (live-buffer.ts).
class LiveCore extends SendspinCore {
  sendAheads: number[] = [];
  // Each received chunk's send_ahead, by its stamp, until it's decoded.
  received = new Map<number, number>();
  override handleBinaryMessage(data: ArrayBuffer) {
    const view = new DataView(data);
    if (view.byteLength >= 13 && view.getUint8(0) === 4) {
      const sendAheadMs = view.getUint32(9) / 1000;
      this.sendAheads.push(sendAheadMs);
      this.received.set(Number(view.getBigInt64(1)), sendAheadMs);
    }
    super.handleBinaryMessage(data);
  }
}

// What the feed sends the worklet. A chunk's frame counts from the first stamp, on the synced clock. `offset` is how
// many whole frames the context's clock is ahead of that now: all the sound the worklet holds follows it, also what
// it got seconds before.
export type WorkletMessage =
  | Exclude<LiveMessage, { type: "chunk" }>
  | { type: "chunk"; chunk: LiveChunk; offset: number };

type State = Parameters<NonNullable<SendspinCoreConfig["onStateChange"]>>[0];
// What the page passes on: the SDK's config without its callbacks and storage, which stay on the page.
export type FeedConfig = Omit<SendspinCoreConfig, "storage" | "onStateChange">;
export type FeedMessage =
  | { type: "start"; config: FeedConfig; stored: [string, string][]; isLive: boolean }
  | { type: "connect" }
  | { type: "minBuffer"; ms: number }
  // The same, and how far ahead of a sound that starts.
  | { type: "need"; ms: number }
  // The worklet's end of the port this feeds it through, and the ring its chunks take instead where the
  // page may share memory.
  | { type: "port"; port: MessagePort; ring?: LiveRing }
  // Where the context's clock stands; none while it isn't running.
  | { type: "clock"; clock?: LiveClock }
  // The context stopped or ran again: what the worklet holds no longer fits its clock.
  | { type: "reset" }
  | { type: "declared" }
  | { type: "destroy" };
// Each with the page's performance.now() as it sent it (pageClock).
export type ToFeed = FeedMessage & { pageMs: number };
// What the page reads. `at` is when, on the page's performance clock.
export type FeedStatus = {
  at: number;
  connected: boolean;
  playing: boolean;
  timeSync: { synced: boolean; offset: number; error: number };
  progress: {
    positionMs: number;
    durationMs: number;
    playbackSpeed: number;
  } | null;
  sampleRate: number | undefined;
  volume: number;
  muted: boolean;
  measuring: boolean;
  // Since the last status: how late the latest chunk arrived (ms), each chunk's send_ahead, and what the
  // worklet reported for the stream it plays now.
  arrival: number | undefined;
  sendAheads: number[];
  stats: LiveStats;
};
export type FromFeed =
  | { type: "status"; status: FeedStatus }
  | { type: "state"; state: State }
  | { type: "store"; key: string; value: string }
  | { type: "connected"; error?: string };

// Ten a second, as often as the worklet reports: the page samples once a second, so a second's loss
// is never counted far from it, and what it reads of the connection is never more than this old.
const statusMs = 100;
// Core sends a group's sound up to 30 s ahead of its time and never again. It waits here, and the worklet gets it
// this long before it plays: time enough for a Worker that stands still, or whose timers a browser slows to one a
// second.
const handOverMs = 4000;
// An output whose clock moves this far at once is another output: where the SDK's player starts again too
// (recorrection-monitor.js RECORRECTION_TRIGGER_MS). The worklet would take 10 s to slide there.
const movedSec = 0.03;
const chunkMs = ({ samples, sampleRate }: DecodedAudioChunk) =>
  ((samples[0]?.length ?? 0) / sampleRate) * 1000;

export class LiveFeed {
  private core: LiveCore;
  private port: MessagePort | undefined;
  private write: ReturnType<typeof liveRingWriter> | undefined;
  // The ring had no room for the last chunk, as the worklet stopped.
  private isFull = false;
  private clock: LiveClock | undefined;
  private page = pageClock();
  private epoch = 0;
  // Every chunk whose time hasn't passed, in the order they play, and how many of them the worklet has.
  private kept: DecodedAudioChunk[] = [];
  private given = 0;
  // The first chunk's stamp (µs), which the worklet's frames count from.
  private firstUs: number | undefined;
  // Before a Live listener's first sound (live-buffer.ts measureSeconds): "measuring" while it measures how late
  // chunks reach it and plays none, "placing" once it declared its need, until Core clears its stream
  // to place it there (or starts it again). A player created with a need plays at once.
  private measure: "measuring" | "placing" | undefined;
  private arrival: number | undefined;
  private stats = noStats();
  private timer: ReturnType<typeof setInterval>;

  constructor(
    config: FeedConfig,
    stored: [string, string][],
    pageMs: number,
    // Core stamps each Live chunk for its listener as it's captured. Any other sound comes far ahead.
    private isLive: boolean,
    private post: (message: FromFeed) => void,
  ) {
    this.page.saw(pageMs);
    // The SDK reads its identity and settings once; what it saves goes back to the page's storage.
    const values = new Map(stored);
    this.core = new LiveCore({
      ...config,
      storage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
          post({ type: "store", key, value });
        },
      },
      // The place it tells belongs to the group it tells of.
      onStateChange: (state) => {
        this.report();
        post({ type: "state", state });
      },
    });
    this.measure = isLive && !config.minBufferMs ? "measuring" : undefined;
    this.core.onAudioData = (chunk) => this.play(chunk);
    this.core.onStreamStart = (_format, update) => {
      if (!update) this.restart();
    };
    this.core.onStreamClear = () => this.restart();
    this.core.onStreamEnd = () => this.restart();
    this.core.onVolumeUpdate = () => this.report();
    // Core stamps Live for its listener's Sync delay.
    this.core.onSyncDelayChange = () => {
      if (!this.isLive) this.reset();
      this.handOver();
    };
    this.timer = setInterval(() => {
      this.handOver();
      this.report();
    }, statusMs);
    this.report();
  }

  handle(message: ToFeed) {
    this.page.saw(message.pageMs);
    switch (message.type) {
      case "connect":
        return void this.core.connect().then(
          () => this.post({ type: "connected" }),
          (reason: unknown) => this.post({ type: "connected", error: String(reason) }),
        );
      case "minBuffer":
        return this.core.setMinBufferMs(message.ms);
      case "need":
        this.core.setRequiredLeadTimeMs(message.ms);
        return this.core.setMinBufferMs(message.ms);
      case "port":
        this.port = message.port;
        this.write = message.ring && liveRingWriter(message.ring);
        this.port.onmessage = ({ data }: MessageEvent<{ epoch: number; stats: LiveStats }>) => {
          if (data.epoch === this.epoch) addStats(this.stats, data.stats);
        };
        // A stream that cleared before the worklet loaded raised the epoch its reports must carry.
        return this.send({ type: "reset", epoch: this.epoch });
      case "clock": {
        const moved = (message.clock?.offset ?? 0) - (this.clock?.offset ?? 0);
        if (!this.isLive && this.clock && message.clock && Math.abs(moved) >= movedSec)
          this.reset();
        this.clock = message.clock;
        return this.handOver();
      }
      case "reset":
        return this.reset();
      case "declared":
        if (this.measure === "measuring") this.measure = "placing";
        return;
      case "destroy":
        clearInterval(this.timer);
        this.core.disconnect("user_request");
        this.restart();
        this.port?.close();
        return;
    }
  }

  // Whether it went: the ring may have no room.
  private send(message: WorkletMessage) {
    if (this.write) return this.write(message);
    this.port?.postMessage(message);
    return true;
  }

  // Core cleared or started its stream: chunks from then on are stamped where it's placed.
  private restart() {
    if (this.measure === "placing") this.measure = undefined;
    this.core.received.clear();
    this.kept = [];
    this.reset();
  }

  // What the worklet holds belongs to a stream that ended, or no longer to where its clock stands: it gets what's
  // kept once more.
  private reset() {
    this.given = 0;
    // Wraps as the ring's 32-bit integers do.
    this.epoch = (this.epoch + 1) | 0;
    this.send({ type: "reset", epoch: this.epoch });
  }

  private report() {
    const core = this.core;
    this.post({
      type: "status",
      status: {
        at: this.page.pageMs(),
        connected: core.isConnected,
        playing: core.isPlaying,
        timeSync: core.timeSyncInfo,
        progress: core.trackProgress,
        sampleRate: core.currentFormat?.sample_rate,
        volume: core.volume,
        muted: core.muted,
        measuring: this.measure !== undefined,
        arrival: this.arrival,
        // Only a Live listener's page takes these out again.
        sendAheads: this.isLive ? core.sendAheads : [],
        stats: this.stats,
      },
    });
    this.arrival = undefined;
    core.sendAheads = [];
    this.stats = noStats();
  }

  private play(chunk: DecodedAudioChunk) {
    const core = this.core;
    const sendAheadMs = core.received.get(chunk.serverTimeUs);
    core.received.delete(chunk.serverTimeUs);
    if (sendAheadMs !== undefined && core.timeSyncInfo.synced) {
      const late = arrivalLateMs(sendAheadMs, chunk.serverTimeUs, core.getCurrentServerTimeUs());
      this.arrival = Math.max(this.arrival ?? -Infinity, late);
    }
    if (this.measure) return;
    this.firstUs ??= chunk.serverTimeUs;
    this.kept.push(chunk);
    this.handOver();
  }

  // Lets go of the chunks whose time has passed and gives the worklet those that play soon.
  private handOver() {
    const { core, kept, clock } = this;
    if (!core.timeSyncInfo.synced) return;
    const nowUs = core.getCurrentServerTimeUs(),
      delayMs = core.getSyncDelayMs();
    const dueMs = (chunk: DecodedAudioChunk) => (chunk.serverTimeUs - nowUs) / 1000 - delayMs;
    const canPlay = this.port && clock;
    // A Live chunk that comes too late still goes to the worklet, which tells how late it was: the listener asks for
    // that much more (live-buffer.ts nextLateSteps). Not while the ring is full: the page would keep every one.
    const most = this.isLive && canPlay && !this.isFull ? this.given : kept.length;
    let passed = 0;
    while (passed < most && dueMs(kept[passed]!) + chunkMs(kept[passed]!) <= 0) passed++;
    kept.splice(0, passed);
    const lost = canPlay ? Math.max(0, passed - this.given) : 0;
    this.stats.chunks += lost;
    this.stats.lost += lost;
    this.given = Math.max(0, this.given - passed);
    if (!canPlay) return;
    const { sampleRate } = clock,
      frameOf = (stampUs: number) => ((stampUs - this.firstUs!) * sampleRate) / 1e6,
      heard = contextFrame(clock, this.page.pageMs() - delayMs),
      offset = Math.round(heard - frameOf(nowUs));
    for (let chunk = kept[this.given]; chunk; chunk = kept[++this.given]) {
      if (dueMs(chunk) > handOverMs) return;
      // Core's wire is 48 kHz, the rate the context opens at.
      if (chunk.sampleRate !== sampleRate) continue;
      const { serverTimeUs: stampUs, samples: channels } = chunk;
      const sound = { frame: frameOf(stampUs), stampUs, channels };
      // The next hand-over tries again.
      this.isFull = !this.send({ type: "chunk", chunk: sound, offset });
      if (this.isFull) return;
    }
  }
}
