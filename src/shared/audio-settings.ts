import { Predicate } from "effect";

import type { NativeBufferFrames, NativeChannelMap } from "./capture";
import { oneOf } from "./one-of";

export type LiveAudioSettings = { codec: "auto" | "pcm" | "opus" };
export const defaultLiveAudioSettings: LiveAudioSettings = { codec: "auto" };
const isCodec = oneOf(["auto", "pcm", "opus"]);
export const isLiveAudioSettings = (
  value: unknown
): value is LiveAudioSettings =>
  Predicate.hasProperty(value, "codec") && isCodec(value.codec);

export const nativeInputBufferOptions = ["120", "256", "512", "1024"] as const;
export type NativeInputBufferPreference =
  (typeof nativeInputBufferOptions)[number];
export const defaultNativeInputBuffer: NativeInputBufferPreference = "120";
export const isNativeInputBufferPreference = oneOf(nativeInputBufferOptions);
const bufferFrames: Record<NativeInputBufferPreference, NativeBufferFrames> = {
  120: 120,
  256: 256,
  512: 512,
  1024: 1024,
};
export const nativeInputBufferFrames = (value: NativeInputBufferPreference) =>
  bufferFrames[value];

export function isNativeChannelMap(
  value: unknown,
  channels: number
): value is NativeChannelMap {
  return (
    Array.isArray(value) &&
    (value.length === 1 || value.length === 2) &&
    Array.from<unknown>(value).every(
      (channel) =>
        typeof channel === "number" &&
        Number.isInteger(channel) &&
        channel >= 0 &&
        channel < channels
    ) &&
    (value.length === 1
      ? channels > 2
      : value[0] % 2 === 0 && value[1] === value[0] + 1) &&
    (channels > 2 || (value.length === 2 && value[0] === 0))
  );
}
export const nativeInputChannelMap = (value: string) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- isNativeChannelMap refuses any other list, here and in the app
  value.split("/").map((channel) => Number(channel) - 1) as NativeChannelMap;
export const isNativeInputChannelPreference = (
  value: unknown
): value is string =>
  typeof value === "string" &&
  /^[1-9]\d{0,4}(?:\/[1-9]\d{0,4})?$/u.test(value) &&
  isNativeChannelMap(nativeInputChannelMap(value), 100_000);
export const nativeInputChannelOptions = (channels: number) => [
  ...Array.from(
    { length: Math.floor(channels / 2) },
    (_, i) => `${i * 2 + 1}/${i * 2 + 2}`
  ),
  ...Array.from({ length: channels }, (_, i) => String(i + 1)),
];
export const nativeInputChannelPreference = (value: string, channels: number) =>
  isNativeChannelMap(nativeInputChannelMap(value), channels) ? value : "1/2";

export const captureRateOptions = ["auto", "44100", "48000"] as const;
export type CaptureRatePreference = (typeof captureRateOptions)[number];
export const isCaptureRatePreference = oneOf(captureRateOptions);
const sampleRates: Record<CaptureRatePreference, 44100 | 48000 | undefined> = {
  auto: undefined,
  44100: 44100,
  48000: 48000,
};
export const captureSampleRate = (value: CaptureRatePreference) =>
  sampleRates[value];
export const liveCaptureConstraints = (
  sampleRate?: 44100 | 48000
): MediaTrackConstraints => ({
  channelCount: { ideal: 2 },
  sampleRate: sampleRate ? { exact: sampleRate } : { ideal: 48000 },
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
});
