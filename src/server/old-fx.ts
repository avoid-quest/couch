import {
  knobsOf,
  type NumberParameter,
  type OpenDawEffectType,
} from "@avoid.quest/media/opendaw";
import { Predicate } from "effect";

const OLD: Record<
  string,
  [type: OpenDawEffectType, fixed: Record<string, unknown>]
> = {
  compressor: [
    "Compressor",
    {
      autoattack: false,
      automakeup: true,
      autorelease: false,
      lookahead: false,
    },
  ],
  delay: [
    "Delay",
    { delayMusical: 14, preSyncTimeLeft: 8, preSyncTimeRight: 0 },
  ],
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

const oldName = (key: string) =>
  key === "preDelay"
    ? "preDelayMillis"
    : key.replace(/\.(?<first>.)/u, (_, first: string) => first.toUpperCase());

export function withNewNames(saved: unknown): unknown {
  if (!Predicate.isObject(saved) || typeof saved.type !== "string")
    return saved;
  const [type, fixed] =
    (Object.hasOwn(OLD, saved.type) && OLD[saved.type]) || [];
  if (!type) return saved;
  const knobs = knobsOf(type).map(({ key }) => [key, saved[oldName(key)]]);
  const { id, order, enabled } = saved;
  return { id, order, enabled, type, ...fixed, ...Object.fromEntries(knobs) };
}

const WENT_TO: Partial<
  Record<OpenDawEffectType, [keys: RegExp, min: number, max: number][]>
> = {
  DattorroReverb: [
    [/^(?:dry|wet)$/u, -72, 12],
    [/^excursion/u, 0, 2],
  ],
  Delay: [[/^(?:dry|wet)$/u, -72, 12]],
  Revamp: [
    [/\.gain$/u, -40, 40],
    [/\.q$/u, 0.1, 30],
  ],
};

export function withinReach(
  type: OpenDawEffectType,
  { key, max, min }: NumberParameter,
  value: number
) {
  const [, from = min, to = max] =
    WENT_TO[type]?.find(([keys]) => keys.test(key)) ?? [];
  return value >= Math.min(min, from) && value <= Math.max(max, to);
}
