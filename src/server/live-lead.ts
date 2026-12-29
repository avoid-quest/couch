import {
  apartSeconds,
  calmMs,
  followNeed,
  lateMs,
  median,
  mostMs,
  recurringMs,
  steadyMs,
  windowSeconds,
} from "../shared/live-need";

type Wire = "opus" | "pcm";
const logEveryMs = 10_000;
// The input side is read every half second. Nobody hears anything before the first reading, and only what an
// encoder sends in its first 100 ms arrives late (up to 70 ms on a busy host, then 8 to 17).
const readingUs = 500_000;
const inputReadings = (windowSeconds * 1_000_000) / readingUs;
const leastReadings = 20;
const inputApart = (apartSeconds * 1_000_000) / readingUs;
// A listener whose need fell is placed this much sooner each second (ms). Both players follow by playing up to 0.3 %
// faster, so nothing is skipped.
const fallMs = 2;
// Couch's own listener declares no need until it has measured how late chunks reach it, before its
// first sound (live-buffer.ts followArrivals). Meanwhile Core stamps its chunks this far past their
// capture. It plays none of them and its measurement doesn't depend on their stamps, so this only
// decides which chunks Core sends it: every one that reaches Core within a second of its capture,
// however slow its encoder or the host was.
export const measureMs = 1000;

// One Live run's timing, or sender-timed AirPlay's. Every chunk is stamped at its capture time, and
// each listener plays it at its own need (its declaration and Sync delay, plus Core's measured
// input-side time): the same chunks, stamped later.
// log gets one line each time a wire's input side changes, and one when a listener's need changed, at
// most every ten seconds per listener unless it rose by more than steadyMs, so the delays real devices
// get can be read from Couch's log and a client can't flood it.
export function createLiveLead(
  log: (line: string) => void = () => {},
  nowMs = () => performance.now(),
) {
  // Each wire has its own input-side time: its frames take their own time to fill. ms: what
  // listeners are placed with. held: what was last measured before the capture restarted, which
  // stands in until the new encoder's is measured, and how much longer blocks have got since.
  type Input = {
    reading: number;
    // The highest time of each tenth of a second in this reading.
    tenths: number[];
    // The highest time of the latest readings in a row, three at most, with chunks in fewer than three of their tenths.
    thin: number[];
    readings: number[];
    ms?: number;
  };
  type Held = { ms: number; longerUs: number };
  const inputs = new Map<Wire, Input & { firstUs?: number; held?: Held }>();
  // Where each listener plays: at its need, or on its way down to it.
  const listeners = new Map<string, { playsMs: number; atMs: number }>();
  const logged = new Map<string, { needMs: number; atMs: number }>();
  return {
    // Capture to sending, for each chunk as Core gets it from the encoder: the sound card's buffer,
    // the transfer and the encoder, whatever card it is. Each reading keeps its highest time, since
    // a typical one would leave the slower chunks late. Negative for sound stamped
    // with a time still to come (sender-timed AirPlay): how early it arrives.
    arrived(wire: Wire, capturedAtUs: number, nowUs: number) {
      const input = inputs.get(wire) ?? { reading: 0, tenths: [], thin: [], readings: [] };
      inputs.set(wire, input);
      input.firstUs ??= nowUs;
      const reading = Math.floor((nowUs - input.firstUs) / readingUs);
      if (reading !== input.reading) {
        const latest = Object.values(input.tenths);
        // The first reading holds the encoder's start: what was captured while it started arrives
        // late, all at once, and would set every step too high for the rest of the run. And one whose chunks came
        // in fewer than three of its tenths, as Core stood still, doesn't show what recurs. That leaves two in a row at
        // most. Three are how the source sends, or two such stops: the lowest of them is right for both.
        input.thin =
          input.reading > 0 && latest.length < 3
            ? [...input.thin, Math.max(...latest)].slice(-3)
            : [];
        const late = input.thin.length ? [Math.min(...input.thin)] : latest;
        if (input.reading > 0 && input.thin.length % 3 === 0) {
          input.readings = [...input.readings, Math.max(...late)].slice(-inputReadings);
          const before = input.ms;
          // The first reading places listeners at once (after a restart too: they're placed again), by what recurred
          // in it. From then on they go by what nine in ten of the last minute's readings stay under, as a block that's
          // late once or twice a minute isn't worth a delay, and by what comes back later than they have to spare.
          if (before === undefined || input.held) {
            input.ms = Math.round(lateMs(late));
            input.held = undefined;
          } else if (input.readings.length >= leastReadings) {
            const { readings } = input,
              nineInTen = readings.toSorted((a, b) => a - b)[Math.ceil(0.9 * readings.length) - 1]!,
              needMs = Math.max(nineInTen, recurringMs(readings, inputApart) - calmMs);
            input.ms = followNeed(before, Math.round(Math.min(needMs, median(readings)! + mostMs)));
          }
          if (input.ms !== before) log(`live input side ${wire}: ${input.ms} ms`);
        }
        input.reading = reading;
        input.tenths = [];
      }
      const tenth = Math.floor((nowUs - input.firstUs) / 100_000);
      input.tenths[tenth] = Math.max(
        input.tenths[tenth] ?? -Infinity,
        (nowUs - capturedAtUs) / 1000,
      );
    },
    // A listener waits at 0 until both its wire's input side and its own need are known (undefined: it
    // hasn't measured yet). It hears nothing while it waits: every chunk would be late. It moves with its need: at
    // once when that rises, and slowly down when it falls.
    leadMs(clientId: string, wire: Wire, declaredMs: number | undefined, name = clientId) {
      const known = listeners.get(clientId);
      const inputMs = inputs.get(wire)?.ms;
      if (inputMs === undefined || declaredMs === undefined) return known?.playsMs ?? 0;
      // Never before its capture: a sender's own time is still to come as its sound arrives.
      const needMs = Math.max(0, declaredMs + inputMs),
        atMs = nowMs(),
        fallenMs = known ? known.playsMs - ((atMs - known.atMs) / 1000) * fallMs : 0,
        playsMs = Math.max(needMs, fallenMs);
      const last = logged.get(clientId);
      if (
        needMs !== last?.needMs &&
        (!last || needMs > last.needMs + steadyMs || atMs - last.atMs >= logEveryMs)
      ) {
        const from = Math.round(playsMs);
        log(
          `live listener ${JSON.stringify(name)} ${wire}: declares ${declaredMs} ms, input side ${inputMs} ms, plays ${needMs} ms after capture${from > needMs ? `, on its way there from ${from} ms` : ""}`,
        );
        logged.set(clientId, { needMs, atMs });
      }
      listeners.set(clientId, { playsMs, atMs });
      return playsMs;
    },
    // Whether the wire's input side is known: until then nobody has a place.
    isMeasured(wire: Wire) {
      return inputs.get(wire)?.ms !== undefined;
    },
    // The capture restarted (a new generation): its encoder starts again and every listener is
    // placed again. Until the new input side is measured (about a second), the last one stands
    // in, so listeners keep playing where they are instead of waiting at 0. A block arrives once it's
    // full, so longer ones than it was measured with (longerUs) make room for the difference at once.
    // Shorter ones needn't arrive that much sooner: they take nothing away before they're measured.
    restart(longerUs = 0) {
      for (const input of inputs.values()) {
        let held: Held | undefined;
        if (input.ms !== undefined) {
          const since = input.held ?? { ms: input.ms, longerUs: 0 };
          held = { ms: since.ms, longerUs: since.longerUs + longerUs };
          input.ms = held.ms + Math.ceil(Math.max(0, held.longerUs) / 1000);
        }
        Object.assign(input, {
          firstUs: undefined,
          reading: 0,
          tenths: [],
          thin: [],
          readings: [],
          held,
        });
      }
      listeners.clear();
    },
    left(clientId: string) {
      listeners.delete(clientId);
    },
  };
}
