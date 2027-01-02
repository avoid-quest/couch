import { constVoid } from "effect/Function";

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
import { present } from "../shared/present";

type Wire = "opus" | "pcm";
const logEveryMs = 10_000;
const readingUs = 500_000;
const inputReadings = (windowSeconds * 1_000_000) / readingUs;
const leastReadings = 20;
const inputApart = (apartSeconds * 1_000_000) / readingUs;
const fallMs = 2;
export const ownPlaceMs = 200;

export function createLiveLead(
  log: (line: string) => void = constVoid,
  nowMs = () => performance.now()
) {
  type Input = {
    reading: number;
    tenths: number[];
    thin: number[];
    readings: number[];
    ms?: number;
  };
  type Held = { ms: number; longerUs: number };
  const inputs = new Map<Wire, Input & { firstUs?: number; held?: Held }>();
  const listeners = new Map<string, { playsMs: number; atMs: number }>();
  const logged = new Map<string, { needMs: number; atMs: number }>();
  return {
    arrived(wire: Wire, capturedAtUs: number, nowUs: number) {
      const input = inputs.get(wire) ?? {
        reading: 0,
        tenths: [],
        thin: [],
        readings: [],
      };
      inputs.set(wire, input);
      input.firstUs ??= nowUs;
      const reading = Math.floor((nowUs - input.firstUs) / readingUs);
      if (reading !== input.reading) {
        const latest = Object.values(input.tenths);
        input.thin =
          input.reading > 0 && latest.length < 3
            ? [...input.thin, Math.max(...latest)].slice(-3)
            : [];
        const late = input.thin.length ? [Math.min(...input.thin)] : latest;
        if (input.reading > 0 && input.thin.length % 3 === 0) {
          input.readings = [...input.readings, Math.max(...late)].slice(
            -inputReadings
          );
          const before = input.ms;
          if (before === undefined || input.held) {
            input.ms = Math.round(lateMs(late));
            input.held = undefined;
          } else if (input.readings.length >= leastReadings) {
            const { readings } = input,
              nineInTen = present(
                readings.toSorted((a, b) => a - b)[
                  Math.ceil(0.9 * readings.length) - 1
                ],
                "The reading that nine in ten stay under"
              ),
              needMs = Math.max(
                nineInTen,
                recurringMs(readings, inputApart) - calmMs
              );
            input.ms = followNeed(
              before,
              Math.round(
                Math.min(
                  needMs,
                  present(median(readings), "The usual reading") + mostMs
                )
              )
            );
          }
          if (input.ms !== before)
            log(`live input side ${wire}: ${input.ms} ms`);
        }
        input.reading = reading;
        input.tenths = [];
      }
      const tenth = Math.floor((nowUs - input.firstUs) / 100_000);
      input.tenths[tenth] = Math.max(
        input.tenths[tenth] ?? -Infinity,
        (nowUs - capturedAtUs) / 1000
      );
    },
    leadMs(
      clientId: string,
      wire: Wire,
      declaredMs: number | undefined,
      name = clientId
    ) {
      const known = listeners.get(clientId);
      const inputMs = inputs.get(wire)?.ms;
      if (inputMs === undefined || declaredMs === undefined)
        return known?.playsMs ?? 0;
      const needMs = Math.max(0, declaredMs + inputMs),
        atMs = nowMs(),
        fallenMs = known
          ? known.playsMs - ((atMs - known.atMs) / 1000) * fallMs
          : 0,
        playsMs = Math.max(needMs, fallenMs);
      const last = logged.get(clientId);
      if (
        needMs !== last?.needMs &&
        (!last ||
          needMs > last.needMs + steadyMs ||
          atMs - last.atMs >= logEveryMs)
      ) {
        const from = Math.round(playsMs);
        log(
          `live listener ${JSON.stringify(name)} ${wire}: declares ${declaredMs} ms, input side ${inputMs} ms, plays ${needMs} ms after capture${from > needMs ? `, on its way there from ${from} ms` : ""}`
        );
        logged.set(clientId, { needMs, atMs });
      }
      listeners.set(clientId, { playsMs, atMs });
      return playsMs;
    },
    inputMs: (wire: Wire) => inputs.get(wire)?.ms,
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
