import { knobsOf, type NumberParameter, type OpenDawEffectType } from "@avoid.quest/media/opendaw";
import { Predicate } from "effect";

// FX saved until December 2026 has kit's own names for the six effects it offered. Only their knobs could be
// turned; the rest is here as it was then, a time as its place in openDAW's list.
const OLD: Record<string, [type: OpenDawEffectType, fixed: Record<string, unknown>]> = {
  compressor: [
    "Compressor",
    { autoattack: false, automakeup: true, autorelease: false, lookahead: false },
  ],
  delay: ["Delay", { delayMusical: 14, preSyncTimeLeft: 8, preSyncTimeRight: 0 }],
  maximizer: ["Maximizer", { lookahead: true }],
  plateReverb: ["DattorroReverb", {}],
  revamp: [
    "Revamp",
    {
      "highPass.enabled": true,
      "highPass.order": 0,
      "lowShelf.enabled": true,
      "lowBell.enabled": true,
      "midBell.enabled": true,
      "highBell.enabled": true,
      "highShelf.enabled": true,
      "lowPass.enabled": true,
      "lowPass.order": 0,
    },
  ],
  tidal: ["Tidal", { rate: 3 }],
};

/** `highPassFrequency` was `highPass.frequency`, and the reverb's `preDelayMillis` is `preDelay`. */
const oldName = (key: string) =>
  key === "preDelay"
    ? "preDelayMillis"
    : key.replace(/\.(.)/, (_, first: string) => first.toUpperCase());

/** A saved effect under openDAW's names; any other value as it is. */
export function withNewNames(saved: unknown): unknown {
  if (!Predicate.isObject(saved) || typeof saved.type !== "string") return saved;
  const [type, fixed] = (Object.hasOwn(OLD, saved.type) && OLD[saved.type]) || [];
  if (!type) return saved;
  const knobs = knobsOf(type).map(({ key }) => [key, saved[oldName(key)]]);
  const { id, order, enabled } = saved;
  return { id, order, enabled, type, ...fixed, ...Object.fromEntries(knobs) };
}

// openDAW's knobs end sooner than kit's did, and it plays what lies beyond as it is: such a chain keeps its sound.
const WENT_TO: Partial<Record<OpenDawEffectType, [keys: RegExp, min: number, max: number][]>> = {
  DattorroReverb: [
    [/^(dry|wet)$/, -72, 12],
    [/^excursion/, 0, 2],
  ],
  Delay: [[/^(dry|wet)$/, -72, 12]],
  Revamp: [
    [/\.gain$/, -40, 40],
    [/\.q$/, 0.1, 30],
  ],
};

/** Whether a knob, then or now, could be at `value`. */
export function withinReach(
  type: OpenDawEffectType,
  { key, max, min }: NumberParameter,
  value: number,
) {
  const [, from = min, to = max] = WENT_TO[type]?.find(([keys]) => keys.test(key)) ?? [];
  return value >= Math.min(min, from) && value <= Math.max(max, to);
}
