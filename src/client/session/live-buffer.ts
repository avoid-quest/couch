import {
  apartSeconds,
  calmMs,
  followNeed,
  lateMs,
  mostMs,
  recurringMs,
  windowSeconds,
} from "../../shared/live-need";

// What a Live listener declares is how far ahead of its time a sample has to reach its player. Core adds its measured
// input side and plays the listener there (live-lead.ts). It's the sum of:
// - its output. Couch's player: the most the context's render clock runs ahead of what's heard (LivePlayer.outputMs).
//   The SDK's player, where it plays (sendspin.ts sdkPlays): syncInfo.outputLatencyMs, plus what its render clock can
//   jump ahead (live-loss.ts liveJumpMs).
// - how late its chunks come: the lateness that recurred in its last minute, and spareMs.
// - what it goes on losing chunks for all the same (followLoss).
// Core and Sendspin bound declarations to 5 s.
export const limitMs = 5000;

// How late a chunk arrived: Core's send_ahead (its stamp less Core's clock as Core wrote it) less what was left of it
// once decoded (its stamp less the synced clock): the network, the page and decoding, and any error of the synced
// clock, which the player's own timing has too. It doesn't depend on how late Core stamped the chunk, and Core's input
// side isn't in it.
export const arrivalLateMs = (sendAheadMs: number, stampUs: number, nowUs: number) =>
  sendAheadMs - (stampUs - nowUs) / 1000;

// Before its first sound a listener declares 0 and plays nothing: for half a second, as long as its output's latency
// takes to read, it measures how late each tenth's latest chunk came.
export const measureEveryMs = 100;
const leastParts = 5;
// What a room in a group adds: the lateness that recurred in these seconds. Undefined before it has five.
export const recurringLateMs = (latestMs: number[]) =>
  latestMs.length < leastParts ? undefined : Math.max(0, Math.round(recurringMs(latestMs)));
// What a listener's arrivals add to its need: those of its first half second, then of each second of its last minute.
// A phone's Wi-Fi takes up to a second to wake up at the press, and holds what comes meanwhile: while its first two
// tenths are later than the three after them it measures on, for a second and a half at most.
const mostTenths = 15;
// Of what comes later than calmMs it has twice as much to spare, this much at most, for what it didn't see. Chosen, as
// apartSeconds, on half of 30 minutes of arrivals recorded on a phone and tried on the other.
const spareMs = 12;
export function followArrivals(beforeMs: number | undefined, latestMs: number[]) {
  if (latestMs.length < leastParts) return beforeMs;
  // Arrivals that the synced clock puts before Core sent them add nothing.
  const parts = latestMs
    .slice(beforeMs === undefined ? -leastParts : -windowSeconds)
    .map((ms) => Math.max(0, Math.round(ms)));
  const isWaking = Math.max(...parts.slice(0, 2)) > Math.max(...parts.slice(2));
  if (beforeMs === undefined && isWaking && latestMs.length < mostTenths) return undefined;
  const late = lateMs(parts, beforeMs === undefined ? undefined : apartSeconds);
  const spare = Math.min(spareMs, 2 * Math.max(0, late - calmMs));
  return followNeed(beforeMs, Math.max(calmMs, late + spare));
}

// An output may need its sound sooner than it tells, as nobody has measured on an iPhone: then chunks that came in time
// are lost, on and on. So eight seconds running that all lost some add 10 ms, for the rest of the listen: what the
// network lets come late has moved the listener by then (apartSeconds). Not as much as the player says it missed by: it
// takes a new place slowly and would count the same again meanwhile.
const lossSeconds = 8;
const lossMs = 10;
export type Loss = { seconds: number; addedMs: number };
export const noLoss: Loss = { seconds: 0, addedMs: 0 };
export function followLoss({ seconds, addedMs }: Loss, hasLost: boolean): Loss {
  if (!hasLost) return { seconds: 0, addedMs };
  if (seconds + 1 < lossSeconds) return { seconds: seconds + 1, addedMs };
  return { seconds: 0, addedMs: Math.min(mostMs, addedMs + lossMs) };
}
