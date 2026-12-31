import {
  SendspinCore,
  type DecodedAudioChunk,
  type SendspinCoreConfig,
} from "@sendspin/sendspin-js";
import { arrivalLateMs } from "./room-arrivals";
import { loadOpusDecoder, type OpusDecoder } from "./live-opus";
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
// as it sends.
class LiveCore extends SendspinCore {
  // Each received chunk's send_ahead, by its stamp, until it's decoded: for a group's sound.
  received = new Map<number, number>();
  // Live: takes each chunk. Its Opus decoder is undefined while it loads, and null where it can't: the SDK's plays then.
  onLive: ((chunk: Omit<DecodedAudioChunk, "generation">) => void) | undefined;
  opus: OpusDecoder | null | undefined;
  override handleBinaryMessage(data: ArrayBuffer) {
    const view = new DataView(data),
      isChunk = view.byteLength >= 13 && view.getUint8(0) === 4;
    if (!isChunk) return super.handleBinaryMessage(data);
    const serverTimeUs = Number(view.getBigInt64(1));
    if (!this.onLive) this.received.set(serverTimeUs, view.getUint32(9) / 1000);
    else if (this.currentFormat?.codec === "opus" && this.opus !== null) {
      // Nothing is heard yet while it loads.
      const samples = this.opus?.decode(new Uint8Array(data, 13));
      return samples && this.onLive({ serverTimeUs, samples, sampleRate: 48_000 });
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
  // Before a start, which may never come: Live's decoder loads.
  | { type: "ready" }
  | { type: "start"; config: FeedConfig; stored: [string, string][]; isLive: boolean }
  | { type: "connect" }
  // How far ahead of its time a group's sound has to leave, also as it starts.
  | { type: "need"; ms: number }
  | { type: "delay"; ms: number }
  // The player's end of the port this feeds it through (the worklet's, or the page's own: live-sources.ts), and the
  // ring its chunks take instead where the page may share memory.
  | { type: "port"; port: MessagePort; ring?: LiveRing }
  // Where the context's clock stands; none while it isn't running.
  | { type: "clock"; clock?: LiveClock }
  // The context stopped or ran again: what the worklet holds no longer fits its clock.
  | { type: "reset" }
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
  // Since the last status: how late each chunk of a group arrived (ms), and what the player reported for the
  // stream it plays now.
  arrivals: number[];
  stats: LiveStats;
};
export type FromFeed =
  | { type: "status"; status: FeedStatus }
  | { type: "state"; state: State }
  | { type: "store"; key: string; value: string }
  | { type: "connected"; error?: string };

// Ten a second, as often as the worklet reports: a second's loss is
// never counted far from it, and what the page reads of the connection is never more than this old.
const statusMs = 100;
// Core sends a group's sound up to 30 s ahead of its time and never again. It waits here, and the worklet gets it
// this long before it plays: time enough for a Worker that stands still, or whose timers a browser slows to one a
// second.
const handOverMs = 4000;
// An output whose clock moves this far at once is another output: where the SDK's player starts again too
// (recorrection-monitor.js RECORRECTION_TRIGGER_MS). The worklet would take 10 s to slide there.
const movedSec = 0.03;
// Within this a Live chunk's stamp follows on from the one before: capture times jitter by a millisecond.
const joinUs = 2000;
const chunkMs = ({ samples, sampleRate }: DecodedAudioChunk) =>
  ((samples[0]?.length ?? 0) / sampleRate) * 1000;

export class LiveFeed {
  private core: LiveCore;
  // What Core told of the track last.
  private told: State["serverState"]["metadata"];
  private port: MessagePort | undefined;
  private write: ReturnType<typeof liveRingWriter> | undefined;
  private clock: LiveClock | undefined;
  private page = pageClock();
  private epoch = 0;
  // Every chunk whose time hasn't passed, in the order they play, and how many of them the worklet has.
  private kept: DecodedAudioChunk[] = [];
  private given = 0;
  // The first chunk's stamp (µs), which the worklet's frames count from.
  private firstUs: number | undefined;
  // Live: the frame and the stamp that follow the last chunk.
  private follows: { frame: number; stampUs: number } | undefined;
  private arrivals: number[] = [];
  private stats = noStats();
  private timer: ReturnType<typeof setInterval>;

  constructor(
    config: FeedConfig,
    stored: [string, string][],
    pageMs: number,
    // Live sound plays as soon as it can (live-hider.ts). Any other sound comes far ahead of its time.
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
        this.told = state.serverState.metadata;
        this.report();
        post({ type: "state", state });
      },
    });
    const { core } = this;
    core.onAudioData = (chunk) => (isLive ? this.pass(chunk) : this.play(chunk));
    if (isLive) {
      core.onLive = (chunk) => this.pass(chunk);
      loadOpusDecoder().then(
        (decoder) => (core.opus = decoder),
        (error: unknown) => {
          console.error("Couch live feed: libopus didn't load.", error);
          core.opus = null;
        },
      );
    }
    this.core.onStreamStart = (_format, update) => {
      if (!update) this.restart();
    };
    this.core.onStreamClear = (fromUs) => {
      if (fromUs === undefined) return this.restart();
      // What comes next isn't that any more. The current item's sound stays.
      this.kept = this.kept.filter((chunk) => chunk.serverTimeUs < fromUs);
      this.reset();
      this.handOver();
    };
    this.core.onStreamEnd = () => this.restart();
    this.core.onVolumeUpdate = () => this.report();
    this.core.onSyncDelayChange = () => {
      if (this.isLive) return;
      this.reset();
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
      case "need":
        this.core.setRequiredLeadTimeMs(message.ms);
        return this.core.setMinBufferMs(message.ms);
      case "delay":
        return this.core.setSyncDelay(message.ms);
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
        if (this.clock && message.clock && Math.abs(moved) >= movedSec) this.reset();
        this.clock = message.clock;
        return this.handOver();
      }
      case "reset":
        return this.reset();
      case "destroy":
        clearInterval(this.timer);
        this.core.disconnect("user_request");
        this.restart();
        this.port?.close();
        return;
    }
  }

  // Whether it went: the ring may have no room. What's handed over isn't copied, and is gone here.
  private send(message: WorkletMessage, handedOver?: Transferable[]) {
    if (this.write) return this.write(message);
    this.port?.postMessage(message, handedOver ?? []);
    return true;
  }

  // Core cleared or started its stream.
  private restart() {
    this.core.received.clear();
    this.core.opus?.reset();
    this.kept = [];
    this.reset();
  }

  // What the worklet holds belongs to a stream that ended, or no longer to where its clock stands: it gets what's
  // kept once more.
  private reset() {
    this.given = 0;
    this.follows = undefined;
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
        progress: this.progress(),
        sampleRate: core.currentFormat?.sample_rate,
        volume: core.volume,
        muted: core.muted,
        arrivals: this.arrivals,
        stats: this.stats,
      },
    });
    this.arrivals = [];
    this.stats = noStats();
  }

  private play(chunk: DecodedAudioChunk) {
    const core = this.core;
    const sendAheadMs = core.received.get(chunk.serverTimeUs);
    core.received.delete(chunk.serverTimeUs);
    if (sendAheadMs !== undefined && core.timeSyncInfo.synced)
      this.arrivals.push(
        arrivalLateMs(sendAheadMs, chunk.serverTimeUs, core.getCurrentServerTimeUs()),
      );
    this.firstUs ??= chunk.serverTimeUs;
    this.kept.push(chunk);
    this.handOver();
  }

  // A Live chunk plays as soon as it can, wherever its stamp stands. That only tells whether Core left something out.
  private pass({
    serverTimeUs: stampUs,
    samples: channels,
    sampleRate,
  }: Omit<DecodedAudioChunk, "generation">) {
    const length = channels[0]?.length ?? 0,
      apartUs = this.follows ? stampUs - this.follows.stampUs : 0,
      left = apartUs > joinUs ? Math.round((apartUs * sampleRate) / 1e6) : 0,
      frame = (this.follows?.frame ?? 0) + left;
    // Handed over, as nothing here plays it again. A room's chunks aren't: after a reset they're sent once more. A ring
    // copies them itself.
    this.send(
      { type: "chunk", chunk: { frame, stampUs, channels }, offset: 0 },
      this.write ? undefined : channels.map(({ buffer }) => buffer as ArrayBuffer),
    );
    this.follows = { frame: frame + length, stampUs: stampUs + (length / sampleRate) * 1e6 };
  }

  // Where the track is. A place before 0 is one that has yet to begin, which the SDK's own reading takes for 0.
  private progress() {
    const { progress, timestamp = 0 } = this.told ?? {};
    if (!progress) return null;
    const { track_progress: at, track_duration: durationMs, playback_speed: speed } = progress,
      positionMs = at + ((this.core.getCurrentServerTimeUs() - timestamp) * speed) / 1e6;
    return { positionMs, durationMs, playbackSpeed: speed / 1000 };
  }

  // Lets go of the chunks whose time has passed and gives the worklet those that play soon.
  private handOver() {
    const { core, kept, clock } = this;
    if (!core.timeSyncInfo.synced) return;
    const nowUs = core.getCurrentServerTimeUs(),
      delayMs = core.getSyncDelayMs();
    const dueMs = (chunk: DecodedAudioChunk) => (chunk.serverTimeUs - nowUs) / 1000 - delayMs;
    const canPlay = this.port && clock;
    let passed = 0;
    while (passed < kept.length && dueMs(kept[passed]!) + chunkMs(kept[passed]!) <= 0) passed++;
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
      // The ring may have no room, as the worklet stopped: the next hand-over tries again.
      if (!this.send({ type: "chunk", chunk: sound, offset })) return;
    }
  }
}
