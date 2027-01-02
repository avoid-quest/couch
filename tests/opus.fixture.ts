import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const file = (name: string) => require.resolve(`opus-encdec/dist/${name}`);

type Encoder = {
  isReady: boolean;
  onready: () => void;
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  _malloc(bytes: number): number;
  _opus_encoder_create(
    rate: number,
    channels: number,
    application: number,
    error: number
  ): number;
  _opus_encode_float(
    encoder: number,
    sound: number,
    frames: number,
    packet: number,
    most: number
  ): number;
};
export const opusFrames = 240;
export async function encodeOpus(
  count: number,
  sound: (frame: number, channel: number) => number
) {
  Object.assign(globalThis, {
    OPUS_SCRIPT_LOCATION: {
      "libopus-encoder.wasm.min.wasm": file("libopus-encoder.wasm.min.wasm"),
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- The library has no types.
  const lib: Encoder = require("opus-encdec/dist/libopus-encoder.wasm.min.js");
  if (!lib.isReady) {
    const ready = Promise.withResolvers<void>();
    lib.onready = ready.resolve;
    await ready.promise;
  }
  const encoder = lib._opus_encoder_create(48_000, 2, 2051, lib._malloc(4)),
    input = lib._malloc(opusFrames * 2 * 4),
    output = lib._malloc(4000);
  return Array.from({ length: count }, (_, packet) => {
    for (let i = 0; i < opusFrames * 2; i++)
      lib.HEAPF32[(input >> 2) + i] = sound(
        packet * opusFrames + (i >> 1),
        i % 2
      );
    const bytes = lib._opus_encode_float(
      encoder,
      input,
      opusFrames,
      output,
      4000
    );
    return lib.HEAPU8.slice(output, output + bytes);
  });
}

export const noteAt = (frame: number) =>
  0.5 * Math.sin((2 * Math.PI * 440 * frame) / 48_000);
