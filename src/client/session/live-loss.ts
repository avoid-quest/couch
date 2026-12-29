import type * as Sendspin from "@sendspin/sendspin-js";
import { arrivalLateMs } from "./live-buffer";

// Which Live chunks a listener lost to its own lateness, chunk by chunk, where the SDK's player plays Live
// (sendspin.ts sdkPlays); elsewhere Couch's worklet counts them (@avoid.quest/media/sync).
// The SDK's player (scheduler.js) makes each decoded chunk a buffer (handleDecodedChunk →
// createBuffer) and starts it in a batch, or drops it silently because its start has already passed.
// While Live plays, Couch runs that batch as each chunk arrives. A chunk is lost
// when its start, its stamp less the output latency and Sync delay, passed and the player never
// started it. Chunks Core never sent can't count, nor ones a stream clear discarded, nor chunks
// whose start fell while the context wasn't running: it plays nothing then.
// A chunk that starts after a silence counts too, whatever caused it: the sound before it ran out. It
// counts only when its stamp follows on from the chunk before it (Core sent nothing in between). A
// chunk the player dropped breaks that chain, so it counts once. More lead cures both.
// Nor chunks the player discarded in a guarded cutover (scheduler.js performGuardedCutover, on a
// sync recorrection or a Sync delay or clock change): it starts nothing in its 0.3 s guard and
// drops what falls in it, however early it arrived. They're excused from the cutover on, so a
// sample before the player starts its next chunk can't count them.
// How late each chunk reached the player is measured too (live-buffer.ts followArrivals). Before its first sound a
// listener only measures: no chunk reaches the player, until Core places the listener and clears its stream.
// Couch wraps the SDK's exported AudioScheduler and Web Audio's prototypes; the SDK is unchanged.
type Player = Sendspin.SendspinPlayer;

// A received buffer the player hasn't started, by its chunk's stamp (server time, µs).
const pending = new Map<AudioBuffer, number>();
// Each received buffer's stamp (server time, µs).
const receivedBuffers = new WeakMap<AudioBuffer, number>();
// The last received chunk the player started: where its sound ends (context clock, s) and where its
// stamp ends (µs).
let chain: { end: number; stampEndUs: number } | undefined;
// Within this, a chunk's stamp follows on from the one before. Well under a chunk (2.7 ms at least), so
// a chunk Core never sent never does.
const joinUs = 1000;
// The player starts each chunk on its nearest frame, half a frame away at most: more than this between
// two chunks is a silence.
const silenceFrames = 2;
let dried = 0;
// The stamps each recent guarded cutover may have discarded (µs).
let cuts: { fromUs: number; toUs: number }[] = [];
// RECORRECTION_CUTOVER_GUARD_SEC (recorrection-monitor.js), which the SDK doesn't export.
const cutoverGuardUs = 300_000;
let counting = false;
let installed = false;
let scheduler: Sendspin.AudioScheduler | undefined;
let player: () => Player | null = () => null;
let readsOutput = () => {};
// The stamp of the chunk the player is making a buffer of right now.
let decoding: number | undefined;
// The player corrects a chunk by a sample by copying it, reading the received buffer, and starts
// the copy in the same task: the received buffer it read last is the copy's.
let read: AudioBuffer | undefined;
// The context left or resumed running since the last sample.
let interrupted = false;
// "measuring" while the listener measures, "placing" once it declared its need, until Core clears or
// starts its stream to place it there.
let measure: "measuring" | "placing" | undefined;
// Each received chunk's send_ahead (ms), by its stamp, until it's decoded; and how late the latest since the last
// sample arrived (ms).
const sent = new Map<number, number>();
let arrival: number | undefined;
// The render clock stands still, then jumps a whole callback ahead (s). Chrome reports that callback as
// baseLatency; WebKit and Firefox report a block at most, so there the longest jump seen stands in. A jump
// shows when the clock moved more than twice as far as time did since the chunk before. Two running have to
// agree, as a stalled output jumps once.
let callbackSec = 0;
let jumpSec = 0;
let seen = { clock: 0, at: 0 };
const watchCallback = ({ baseLatency, currentTime, sampleRate }: AudioContext) => {
  const at = performance.now() / 1000,
    block = 128 / sampleRate,
    moved = currentTime - seen.clock,
    jumped = moved > 2 * (at - seen.at);
  seen = { clock: currentTime, at };
  if (moved <= 0) return;
  // Jumps of the same callback differ by a block at most. The half: rounding.
  const agree = jumped && Math.abs(moved - jumpSec) < 1.5 * block,
    callback = baseLatency > 1.5 * block || !agree ? baseLatency : Math.min(moved, jumpSec);
  jumpSec = jumped ? moved : 0;
  callbackSec = Math.max(callbackSec, callback);
};
const interrupt = () => {
  interrupted = true;
  chain = undefined;
  if (!counting || scheduler?.getAudioContext()?.state === "running") return;
  // The player's estimate of the output's clock (clock-source.js, private) runs up to 100 ms ahead while the
  // output stands still: chunks would start that much late, and as much sound be lost as it comes back. It begins
  // again as the output stops: once it runs, a chunk can come before this event.
  (scheduler as unknown as { clockSource?: { reset(): void } }).clockSource?.reset();
};
// The output latency the player places its chunks by: what the context reports, smoothed, as Chrome's report hops by
// 8 ms on an output that stays the same, and its allowance for iOS (both private).
type Placing = {
  latencyTracker?: { smoothedOutputLatencyUs: number | null };
  unreportedOutputLatencySec?: number;
};
export function liveOutputMs(listener: Player) {
  const placing = scheduler as unknown as Placing | undefined,
    smoothedUs = placing?.latencyTracker?.smoothedOutputLatencyUs;
  if (!smoothedUs) return listener.syncInfo.outputLatencyMs;
  return smoothedUs / 1000 + (placing.unreportedOutputLatencySec ?? 0) * 1000;
}
const leadUs = (listener: Player) =>
  (liveOutputMs(listener) + (scheduler?.getSyncDelayMs() ?? 0)) * 1000;
// A chunk whose start passed less than this ago is judged at the next sample instead.
const graceUs = 100_000;
const heard = (playing: Sendspin.AudioScheduler) => {
  scheduler = playing;
};
const readFrom = (buffer: AudioBuffer) => {
  read = buffer;
  queueMicrotask(() => {
    if (read === buffer) read = undefined;
  });
};

// onOutput: told with each chunk, as the player reads its output for it.
export function countLiveLoss(
  sendspin: typeof Sendspin,
  current: () => Player | null,
  onOutput: () => void,
) {
  player = current;
  readsOutput = onOutput;
  // A test's stand-in library may have only the player.
  if (installed || !sendspin.AudioScheduler || typeof AudioBufferSourceNode === "undefined") return;
  installed = true;
  const scheduling = sendspin.AudioScheduler.prototype;
  const init = scheduling.initAudioContext;
  scheduling.initAudioContext = function () {
    heard(this);
    init.call(this);
    this.getAudioContext()?.addEventListener("statechange", interrupt);
  };
  // Sendspin's audio chunk: type 4, its stamp (int64), then send_ahead (uint32, µs).
  const message = sendspin.SendspinCore?.prototype.handleBinaryMessage;
  if (message)
    sendspin.SendspinCore.prototype.handleBinaryMessage = function (data) {
      const view = new DataView(data);
      if (counting && view.byteLength >= 13 && view.getUint8(0) === 4)
        sent.set(Number(view.getBigInt64(1)), view.getUint32(9) / 1000);
      message.call(this, data);
    };
  const decoded = scheduling.handleDecodedChunk;
  scheduling.handleDecodedChunk = function (chunk) {
    heard(this);
    const listener = counting ? player() : null;
    const context = this.getAudioContext(),
      running = context?.state === "running";
    if (listener && running) watchCallback(context);
    const sendAheadMs = sent.get(chunk.serverTimeUs);
    // Chunks are decoded in the order they came: one that came before this one and isn't yet was dropped.
    if (sendAheadMs !== undefined)
      for (const stamp of sent.keys()) {
        sent.delete(stamp);
        if (stamp === chunk.serverTimeUs) break;
      }
    if (sendAheadMs !== undefined && listener?.timeSyncInfo.synced) {
      const nowUs = listener.getCurrentServerTimeUs(),
        late = arrivalLateMs(sendAheadMs, chunk.serverTimeUs, nowUs);
      arrival = Math.max(arrival ?? -Infinity, late);
    }
    if (counting && measure) return;
    // A context that doesn't run (a phone waiting for its tap) plays nothing, and the player would keep every
    // chunk until it does.
    if (counting && !running) return;
    if (!listener?.timeSyncInfo.synced) return decoded.call(this, chunk);
    decoding = chunk.serverTimeUs;
    try {
      decoded.call(this, chunk);
    } finally {
      decoding = undefined;
    }
    // The player starts it now. Its own batch comes 15 ms after a chunk (scheduler.js
    // scheduleQueueProcessing), and every Live chunk would have to arrive that much sooner.
    this.processAudioQueue();
    readsOutput();
  };
  // A private method: wrapped only where the SDK still has it.
  const cutting = scheduling as unknown as {
    performGuardedCutover?: (reason: string, options?: { markCooldown?: boolean }) => void;
  };
  const cutover = cutting.performGuardedCutover;
  if (cutover)
    cutting.performGuardedCutover = function (this: Sendspin.AudioScheduler, ...args) {
      const listener = counting ? player() : null;
      // Under a second in, the player changes over to the output's own clock and would place all its sound
      // again: a gap as long as what it holds. The two lie a few ms apart, which it makes up for as for any
      // other error (processAudioQueue; a Sync delay's change marks a cooldown).
      const [reason, options] = args;
      if (listener && reason === "delay-change" && options?.markCooldown === false) return;
      // From the first stamp whose start hadn't passed to the guard's end, plus the grace: the
      // player's smoothed output latency differs a little from the reading, and the chunk the
      // guard keeps playing may end up to a chunk past it.
      if (listener?.timeSyncInfo.synced) {
        const fromUs = listener.getCurrentServerTimeUs() + leadUs(listener);
        cuts.push({ fromUs, toUs: fromUs + cutoverGuardUs + graceUs });
      }
      chain = undefined;
      cutover.apply(this, args);
    };
  const clear = scheduling.clearBuffers;
  // On a stream clear, start or end (index.js), and as the player stops.
  scheduling.clearBuffers = function () {
    pending.clear();
    sent.clear();
    if (measure === "placing") measure = undefined;
    clear.call(this);
  };
  const createBuffer = BaseAudioContext.prototype.createBuffer;
  BaseAudioContext.prototype.createBuffer = function (this: BaseAudioContext, ...args) {
    const buffer = createBuffer.apply(this, args);
    if (decoding !== undefined) {
      pending.set(buffer, decoding);
      receivedBuffers.set(buffer, decoding);
      decoding = undefined;
    }
    return buffer;
  };
  const channel = AudioBuffer.prototype.getChannelData;
  AudioBuffer.prototype.getChannelData = function (this: AudioBuffer, ...args) {
    if (pending.has(this)) readFrom(this);
    return channel.apply(this, args);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args) {
    const buffer = this.buffer;
    const stampUs = buffer && (receivedBuffers.get(buffer) ?? (read && receivedBuffers.get(read)));
    if (buffer && !pending.delete(buffer) && read) pending.delete(read);
    read = undefined;
    if (buffer && stampUs != null) {
      const [when = 0, offset = 0] = args,
        from = Math.max(when, this.context.currentTime);
      const follows = chain && Math.abs(stampUs - chain.stampEndUs) <= joinUs;
      if (follows && from > chain!.end + silenceFrames / this.context.sampleRate) dried++;
      chain = {
        end: from + (buffer.duration - offset) / this.playbackRate.value,
        stampEndUs: stampUs + buffer.duration * 1e6,
      };
    }
    return start.apply(this, args);
  };
}

// A listen whose player starts with no need declared measures first.
export function measureLiveArrivals(on: boolean) {
  measure = on ? "measuring" : undefined;
  sent.clear();
  arrival = undefined;
  interrupted = false;
}
// Whether it still measures, or waits to be placed: the player plays nothing.
export const liveMeasuring = () => measure !== undefined;
// It declared its need: its next stream clear or start is Core placing it there.
export function declaredLive() {
  if (measure === "measuring") measure = "placing";
}
// How late the latest chunk since the last sample arrived, if one did. Undefined when the context didn't run
// throughout: a page that stood still reads them late.
export function sampleLiveArrivals() {
  const late = arrival === undefined ? [] : [arrival];
  arrival = undefined;
  return interrupted || scheduler?.getAudioContext()?.state !== "running" ? undefined : late;
}

// How much sooner than its output latency a chunk has to reach the player (ms). The player drops a chunk whose
// start has passed on the render clock (scheduler.js processAudioQueue), which jumps ahead of the even clock the
// player places chunks by: a callback at a time, in whole blocks of 128 frames.
export const liveJumpMs = () =>
  Math.ceil((callbackSec + 128 / (scheduler?.getAudioContext()?.sampleRate ?? 48_000)) * 1000);

// Count only while a Live listen samples it, so nothing piles up otherwise.
export function countingLiveLoss(on: boolean) {
  counting = on;
  if (on) return;
  pending.clear();
  sent.clear();
  chain = undefined;
  cuts = [];
  dried = 0;
  callbackSec = jumpSec = 0;
}

// Once a second: the chunks lost since the last sample (dropped or started after a silence). Undefined when the second
// can't be counted: the listener wasn't playing on a context that ran throughout it.
export function sampleLiveLoss(listener: Player, counted: boolean) {
  const context = scheduler?.getAudioContext();
  const sounding =
    counted && !interrupted && listener.timeSyncInfo.synced && context?.state === "running";
  const lead = leadUs(listener);
  // Infinity: what the player holds now can't be judged, so none of it counts.
  const passedUs = sounding ? listener.getCurrentServerTimeUs() - graceUs : Infinity;
  let lost = dried;
  for (const [buffer, stampUs] of pending)
    if (stampUs - lead <= passedUs) {
      pending.delete(buffer);
      if (cuts.some((cut) => stampUs >= cut.fromUs && stampUs < cut.toUs)) continue;
      lost++;
    }
  cuts = cuts.filter((cut) => cut.toUs - lead > passedUs);
  interrupted = false;
  dried = 0;
  return sounding ? lost : undefined;
}

// Just after resume(), a context may report only its base latency; Chrome reports its output
// latency once its output runs. Safari before 18.4 never reports one (the SDK estimates it).
export const reportsOutputLatency = () => (scheduler?.getAudioContext()?.outputLatency ?? 0) > 0;
