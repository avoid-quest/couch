import type * as Sendspin from "@sendspin/sendspin-js";

import { recurringMs } from "../../shared/live-need";

export const limitMs = 5000;

export const arrivalLateMs = (
  sendAheadMs: number,
  stampUs: number,
  nowUs: number
) => sendAheadMs - (stampUs - nowUs) / 1000;

const leastParts = 5;
export const recurringLateMs = (latestMs: number[]) =>
  latestMs.length < leastParts
    ? undefined
    : Math.max(0, Math.round(recurringMs(latestMs)));

type Player = Sendspin.SendspinPlayer;
let player: () => Player | null = () => null;
let context: AudioContext | null = null;
let installed = false;
const sent = new Map<number, number>();
let latest: number | undefined;

export function measureRoomArrivals(
  sendspin: typeof Sendspin,
  current: () => Player | null
) {
  player = current;
  context = null;
  latest = undefined;
  sent.clear();
  if (installed || !sendspin.AudioScheduler || !sendspin.SendspinCore) return;
  installed = true;
  const protocol = sendspin.SendspinCore.prototype,
    // oxlint-disable-next-line typescript/unbound-method -- It is called with its own `this` below.
    message = protocol.handleBinaryMessage;
  protocol.handleBinaryMessage = function (data) {
    const view = new DataView(data);
    if (player() && view.byteLength >= 13 && view.getUint8(0) === 4)
      sent.set(Number(view.getBigInt64(1)), view.getUint32(9) / 1000);
    message.call(this, data);
  };
  const scheduling = sendspin.AudioScheduler.prototype,
    // oxlint-disable-next-line typescript/unbound-method -- It is called with its own `this` below.
    decoded = scheduling.handleDecodedChunk;
  scheduling.handleDecodedChunk = function (chunk) {
    const room = player(),
      sendAheadMs = sent.get(chunk.serverTimeUs);
    if (sendAheadMs !== undefined)
      for (const stamp of sent.keys()) {
        sent.delete(stamp);
        if (stamp === chunk.serverTimeUs) break;
      }
    if (sendAheadMs !== undefined && room?.timeSyncInfo.synced) {
      const late = arrivalLateMs(
        sendAheadMs,
        chunk.serverTimeUs,
        room.getCurrentServerTimeUs()
      );
      latest = Math.max(latest ?? -Infinity, late);
    }
    context = this.getAudioContext();
    decoded.call(this, chunk);
  };
  // oxlint-disable-next-line typescript/unbound-method -- It is called with its own `this` below.
  const clear = scheduling.clearBuffers;
  scheduling.clearBuffers = function () {
    sent.clear();
    clear.call(this);
  };
}

export function sampleRoomArrival() {
  const arrival = latest;
  latest = undefined;
  return arrival;
}

const batchMs = 15;
export const roomReportedMs = () => (context?.outputLatency || 0) * 1000;
export function roomOutputMs(room: Player) {
  if (!context || context.outputLatency === 0) return undefined;
  const aheadSec = context.baseLatency + 128 / context.sampleRate;
  return room.syncInfo.outputLatencyMs + aheadSec * 1000 + batchMs;
}
