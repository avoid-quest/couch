/* oxlint-disable typescript/no-non-null-assertion -- It runs for all the sound that plays, and a check in place of each `!` would cost time there. */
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
import {
  SendspinCore,
  type DecodedAudioChunk,
  type SendspinCoreConfig,
} from "@sendspin/sendspin-js";

import { loadOpusDecoder, type OpusDecoder } from "./live-opus";
import { liveRingWriter, type LiveRing } from "./live-ring";
import { arrivalLateMs } from "./room-arrivals";

class LiveCore extends SendspinCore {
  received = new Map<number, number>();
  onLive: ((chunk: Omit<DecodedAudioChunk, "generation">) => void) | undefined;
  opus: OpusDecoder | null | undefined;
  override handleBinaryMessage(data: ArrayBuffer) {
    const view = new DataView(data),
      isChunk = view.byteLength >= 13 && view.getUint8(0) === 4;
    if (!isChunk) return super.handleBinaryMessage(data);
    const serverTimeUs = Number(view.getBigInt64(1));
    if (!this.onLive) this.received.set(serverTimeUs, view.getUint32(9) / 1000);
    else if (this.currentFormat?.codec === "opus" && this.opus !== null) {
      const samples = this.opus?.decode(new Uint8Array(data, 13));
      return (
        samples && this.onLive({ serverTimeUs, samples, sampleRate: 48_000 })
      );
    }
    super.handleBinaryMessage(data);
  }
}

export type WorkletMessage =
  | Exclude<LiveMessage, { type: "chunk" }>
  | { type: "chunk"; chunk: LiveChunk; offset: number };

type State = Parameters<NonNullable<SendspinCoreConfig["onStateChange"]>>[0];
export type FeedConfig = Omit<SendspinCoreConfig, "storage" | "onStateChange">;
export type FeedMessage =
  | { type: "ready" }
  | {
      type: "start";
      config: FeedConfig;
      stored: [string, string][];
      isLive: boolean;
    }
  | { type: "connect" }
  | { type: "need"; ms: number }
  | { type: "delay"; ms: number }
  | { type: "port"; port: MessagePort; ring?: LiveRing }
  | { type: "clock"; clock?: LiveClock }
  | { type: "reset" }
  | { type: "destroy" };
export type ToFeed = FeedMessage & { pageMs: number };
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
  arrivals: number[];
  stats: LiveStats;
};
export type FromFeed =
  | { type: "status"; status: FeedStatus }
  | { type: "state"; state: State }
  | { type: "store"; key: string; value: string }
  | { type: "connected"; error?: string };

const statusMs = 100;
const handOverMs = 4000;
const movedSec = 0.03;
const joinUs = 2000;
const chunkMs = ({ samples, sampleRate }: DecodedAudioChunk) =>
  ((samples[0]?.length ?? 0) / sampleRate) * 1000;

export class LiveFeed {
  private core: LiveCore;
  private told: State["serverState"]["metadata"];
  private port: MessagePort | undefined;
  private write: ReturnType<typeof liveRingWriter> | undefined;
  private clock: LiveClock | undefined;
  private page = pageClock();
  private epoch = 0;
  private kept: DecodedAudioChunk[] = [];
  private given = 0;
  private firstUs: number | undefined;
  private follows: { frame: number; stampUs: number } | undefined;
  private arrivals: number[] = [];
  private stats = noStats();
  private timer: ReturnType<typeof setInterval>;

  constructor(
    config: FeedConfig,
    stored: [string, string][],
    pageMs: number,
    private isLive: boolean,
    private post: (message: FromFeed) => void,
    loadDecoder: () => Promise<OpusDecoder>
  ) {
    this.page.saw(pageMs);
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
      onStateChange: (state) => {
        this.told = state.serverState.metadata;
        this.report();
        post({ type: "state", state });
      },
    });
    const { core } = this;
    core.onAudioData = (chunk) =>
      isLive ? this.pass(chunk) : this.play(chunk);
    if (isLive) {
      core.onLive = (chunk) => this.pass(chunk);
      loadDecoder().then(
        (decoder) => (core.opus = decoder),
        (reason: unknown) => {
          // oxlint-disable-next-line no-console -- Only the browser's console gets it, and the sound goes on with the library's decoder.
          console.error("Couch live feed: libopus didn't load.", reason);
          core.opus = null;
        }
      );
    }
    this.core.onStreamStart = (_format, update) => {
      if (!update) this.restart();
    };
    this.core.onStreamClear = (fromUs) => {
      if (fromUs === undefined) return this.restart();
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

  handle(message: Exclude<ToFeed, { type: "ready" | "start" }>) {
    this.page.saw(message.pageMs);
    switch (message.type) {
      case "connect":
        return void this.core.connect().then(
          () => this.post({ type: "connected" }),
          (reason: unknown) =>
            this.post({ type: "connected", error: String(reason) })
        );
      case "need":
        this.core.setRequiredLeadTimeMs(message.ms);
        return this.core.setMinBufferMs(message.ms);
      case "delay":
        return this.core.setSyncDelay(message.ms);
      case "port":
        this.port = message.port;
        this.write = message.ring && liveRingWriter(message.ring);
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Set like this, the port starts by itself.
        this.port.onmessage = ({
          data,
        }: MessageEvent<{ epoch: number; stats: LiveStats }>) => {
          if (data.epoch === this.epoch) addStats(this.stats, data.stats);
        };
        return this.send({ type: "reset", epoch: this.epoch });
      case "clock": {
        const moved = (message.clock?.offset ?? 0) - (this.clock?.offset ?? 0);
        if (this.clock && message.clock && Math.abs(moved) >= movedSec)
          this.reset();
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
    }
  }

  private send(message: WorkletMessage, handedOver?: Transferable[]) {
    if (this.write) return this.write(message);
    this.port?.postMessage(message, handedOver ?? []);
    return true;
  }

  private restart() {
    this.core.received.clear();
    this.core.opus?.reset();
    this.kept = [];
    this.reset();
  }

  private reset() {
    this.given = 0;
    this.follows = undefined;
    // oxlint-disable-next-line unicorn/prefer-math-trunc -- It wraps at 32 bits, as the numbers in the shared memory do.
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
        arrivalLateMs(
          sendAheadMs,
          chunk.serverTimeUs,
          core.getCurrentServerTimeUs()
        )
      );
    this.firstUs ??= chunk.serverTimeUs;
    this.kept.push(chunk);
    this.handOver();
  }

  private pass({
    serverTimeUs: stampUs,
    samples: channels,
    sampleRate,
  }: Omit<DecodedAudioChunk, "generation">) {
    const length = channels[0]?.length ?? 0,
      apartUs = this.follows ? stampUs - this.follows.stampUs : 0,
      left = apartUs > joinUs ? Math.round((apartUs * sampleRate) / 1e6) : 0,
      frame = (this.follows?.frame ?? 0) + left;
    this.send(
      { type: "chunk", chunk: { frame, stampUs, channels }, offset: 0 },
      this.write
        ? undefined
        : // oxlint-disable-next-line typescript/consistent-type-assertions -- This sound is never in shared memory, which the type leaves open.
          channels.map(({ buffer }) => buffer as ArrayBuffer)
    );
    this.follows = {
      frame: frame + length,
      stampUs: stampUs + (length / sampleRate) * 1e6,
    };
  }

  private progress() {
    const { progress, timestamp = 0 } = this.told ?? {};
    if (!progress) return null;
    const {
        track_progress: at,
        track_duration: durationMs,
        playback_speed: speed,
      } = progress,
      positionMs =
        at + ((this.core.getCurrentServerTimeUs() - timestamp) * speed) / 1e6;
    return { positionMs, durationMs, playbackSpeed: speed / 1000 };
  }

  private handOver() {
    const { core, kept, clock } = this;
    if (!core.timeSyncInfo.synced) return;
    const nowUs = core.getCurrentServerTimeUs(),
      delayMs = core.getSyncDelayMs();
    const dueMs = (chunk: DecodedAudioChunk) =>
      (chunk.serverTimeUs - nowUs) / 1000 - delayMs;
    const canPlay = this.port && clock;
    let passed = 0;
    while (
      passed < kept.length &&
      dueMs(kept[passed]!) + chunkMs(kept[passed]!) <= 0
    )
      passed++;
    kept.splice(0, passed);
    const lost = canPlay ? Math.max(0, passed - this.given) : 0;
    this.stats.chunks += lost;
    this.stats.lost += lost;
    this.given = Math.max(0, this.given - passed);
    if (!canPlay) return;
    const { sampleRate } = clock,
      frameOf = (stampUs: number) =>
        ((stampUs - this.firstUs!) * sampleRate) / 1e6,
      heard = contextFrame(clock, this.page.pageMs() - delayMs),
      offset = Math.round(heard - frameOf(nowUs));
    for (let chunk = kept[this.given]; chunk; chunk = kept[++this.given]) {
      if (dueMs(chunk) > handOverMs) return;
      if (chunk.sampleRate !== sampleRate) continue;
      const { serverTimeUs: stampUs, samples: channels } = chunk;
      const sound = { frame: frameOf(stampUs), stampUs, channels };
      if (!this.send({ type: "chunk", chunk: sound, offset })) return;
    }
  }
}

export function createFeedWorker(
  post: (message: FromFeed) => void,
  close: () => void,
  loadDecoder = loadOpusDecoder
) {
  let feed: LiveFeed | undefined;
  return (message: ToFeed) => {
    if (message.type === "start")
      feed = new LiveFeed(
        message.config,
        message.stored,
        message.pageMs,
        message.isLive,
        post,
        loadDecoder
      );
    else if (message.type === "ready") void loadDecoder().catch(reportError);
    else feed?.handle(message);
    if (message.type === "destroy") close();
  };
}
