import type { CompressorSettings } from "@avoid.quest/audio/effects";
// FFmpeg and mpv share libavfilter. No lookahead/normalizer or additional process is needed.
export function compressorFilter(settings: CompressorSettings): string {
  return `acompressor=threshold=${10 ** (settings.threshold / 20)}:ratio=${settings.ratio}:attack=${settings.attack}:release=${settings.release}:knee=${10 ** (settings.knee / 20)}:link=maximum:makeup=1,volume=${settings.gain}dB`;
}
