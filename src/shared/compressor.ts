import { COMPRESSOR_PARAMETERS, type CompressorSettings } from "@avoid.quest/audio/effects";
// The controls' names, in their order; kit gives the units and bounds.
export const compressorParameters = {
  threshold: { label: "Threshold", ...COMPRESSOR_PARAMETERS.threshold },
  ratio: { label: "Ratio", ...COMPRESSOR_PARAMETERS.ratio },
  attack: { label: "Attack", ...COMPRESSOR_PARAMETERS.attack },
  release: { label: "Release", ...COMPRESSOR_PARAMETERS.release },
  knee: { label: "Knee", ...COMPRESSOR_PARAMETERS.knee },
  gain: { label: "Output gain", ...COMPRESSOR_PARAMETERS.gain },
} as const;

// FFmpeg and mpv share libavfilter. No lookahead/normalizer or additional process is needed.
export function compressorFilter(settings: CompressorSettings): string {
  return `acompressor=threshold=${10 ** (settings.threshold / 20)}:ratio=${settings.ratio}:attack=${settings.attack}:release=${settings.release}:knee=${10 ** (settings.knee / 20)}:link=maximum:makeup=1,volume=${settings.gain}dB`;
}
