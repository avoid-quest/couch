import wasmUrl from "opus-encdec/dist/libopus-decoder.wasm.min.wasm?url";

type Libopus = {
  isReady: boolean;
  onready: (() => void) | null;
  HEAPU8: Uint8Array;
  HEAP32: Int32Array;
  HEAPF32: Float32Array;
  _malloc(bytes: number): number;
  _opus_decoder_create(rate: number, channels: number, error: number): number;
  _opus_decode_float(
    decoder: number,
    packet: number,
    bytes: number,
    sound: number,
    frames: number,
    correct: number
  ): number;
  _opus_decoder_ctl(decoder: number, request: number, values: number): number;
};
export type OpusDecoder = {
  decode(packet: Uint8Array): Float32Array[];
  reset(): void;
};

const rate = 48_000;
const channels = 2;
const mostBytes = 4000;
const mostFrames = 0.12 * rate;
const resetState = 4028;

let loading: Promise<OpusDecoder> | undefined;
export const loadOpusDecoder = () => (loading ??= load());
async function load(): Promise<OpusDecoder> {
  Object.assign(globalThis, {
    OPUS_SCRIPT_LOCATION: { "libopus-decoder.wasm.min.wasm": wasmUrl },
  });
  const script = await import("opus-encdec/dist/libopus-decoder.wasm.min.js"),
    libopus = script.default as Libopus;
  if (!libopus.isReady)
    await new Promise<void>((resolve) => (libopus.onready = resolve));
  const input = libopus._malloc(mostBytes),
    output = libopus._malloc(mostFrames * channels * 4),
    error = libopus._malloc(4),
    decoder = libopus._opus_decoder_create(rate, channels, error);
  if (libopus.HEAP32[error >> 2])
    throw new Error(`libopus: ${libopus.HEAP32[error >> 2]}`);
  return {
    decode(packet) {
      libopus.HEAPU8.set(packet, input);
      const frames = libopus._opus_decode_float(
        decoder,
        input,
        packet.length,
        output,
        mostFrames,
        0
      );
      if (frames < 0) throw new Error(`libopus: ${frames}`);
      return Array.from({ length: channels }, (_, channel) => {
        const samples = new Float32Array(frames);
        for (let i = 0; i < frames; i++)
          samples[i] = libopus.HEAPF32[(output >> 2) + i * channels + channel]!;
        return samples;
      });
    },
    reset: () => void libopus._opus_decoder_ctl(decoder, resetState, 0),
  };
}
