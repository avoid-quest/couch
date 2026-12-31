import type * as Sendspin from "@sendspin/sendspin-js";
import { recurringMs } from "../../shared/live-need";

// Core and Sendspin bound what a listener declares to 5 s.
export const limitMs = 5000;

// How late a chunk arrived: Core's send_ahead (its stamp less Core's clock as Core wrote it) less what was left of it
// once decoded (its stamp less the synced clock): the network, the page and decoding, and any error of the synced
// clock, which the player's own timing has too. It doesn't depend on how late Core stamped the chunk, and Core's input
// side isn't in it.
export const arrivalLateMs = (sendAheadMs: number, stampUs: number, nowUs: number) =>
  sendAheadMs - (stampUs - nowUs) / 1000;

// What a room in a group adds: the lateness that recurred in its last minute. Undefined before it has five seconds.
const leastParts = 5;
export const recurringLateMs = (latestMs: number[]) =>
  latestMs.length < leastParts ? undefined : Math.max(0, Math.round(recurringMs(latestMs)));

// What a room that plays with the SDK's player declares (sendspin.ts declareRoomNeed): how late its packets reach the
// player, decoded, and how far ahead of its time the player needs one. Couch's own player measures its own
// (live-feed.ts).
type Player = Sendspin.SendspinPlayer;
// The player, while it plays a group's sound.
let player: () => Player | null = () => null;
let context: AudioContext | null = null;
let installed = false;
// How far ahead of its stamp Core sent each packet (send_ahead), by its stamp, until it's decoded.
const sent = new Map<number, number>();
let latest: number | undefined;

// Called for each new player: nothing the one before it saw counts.
export function measureRoomArrivals(sendspin: typeof Sendspin, current: () => Player | null) {
  player = current;
  context = null;
  latest = undefined;
  sent.clear();
  // A test's stand-in library may have only the player.
  if (installed || !sendspin.AudioScheduler || !sendspin.SendspinCore) return;
  installed = true;
  const protocol = sendspin.SendspinCore.prototype,
    message = protocol.handleBinaryMessage;
  // Sendspin's audio chunk: type 4, its stamp (int64), then send_ahead (uint32, µs).
  protocol.handleBinaryMessage = function (data) {
    const view = new DataView(data);
    if (player() && view.byteLength >= 13 && view.getUint8(0) === 4)
      sent.set(Number(view.getBigInt64(1)), view.getUint32(9) / 1000);
    message.call(this, data);
  };
  const scheduling = sendspin.AudioScheduler.prototype,
    decoded = scheduling.handleDecodedChunk;
  scheduling.handleDecodedChunk = function (chunk) {
    const room = player(),
      sendAheadMs = sent.get(chunk.serverTimeUs);
    // Packets are decoded in the order they came: one that came before this one and isn't yet was dropped.
    if (sendAheadMs !== undefined)
      for (const stamp of sent.keys()) {
        sent.delete(stamp);
        if (stamp === chunk.serverTimeUs) break;
      }
    if (sendAheadMs !== undefined && room?.timeSyncInfo.synced) {
      const late = arrivalLateMs(sendAheadMs, chunk.serverTimeUs, room.getCurrentServerTimeUs());
      latest = Math.max(latest ?? -Infinity, late);
    }
    context = this.getAudioContext();
    decoded.call(this, chunk);
  };
  // What a stream that ended or was cleared still had on its way is never decoded.
  const clear = scheduling.clearBuffers;
  scheduling.clearBuffers = function () {
    sent.clear();
    clear.call(this);
  };
}

// Once a second: how late the latest packet since the last sample arrived.
export function sampleRoomArrival() {
  const arrival = latest;
  latest = undefined;
  return arrival;
}

// The player looks at a packet up to 15 ms after it came (scheduler.js scheduleQueueProcessing), and drops it if its
// start has passed on the render clock by then. That runs up to a callback and a block of 128 frames ahead of the
// clock the player places it by. Undefined until the output tells its latency.
const batchMs = 15;
export const roomReportedMs = () => (context?.outputLatency || 0) * 1000;
export function roomOutputMs(room: Player) {
  if (!context || context.outputLatency === 0) return undefined;
  const aheadSec = context.baseLatency + 128 / context.sampleRate;
  return room.syncInfo.outputLatencyMs + aheadSec * 1000 + batchMs;
}
