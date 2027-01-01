import { expect, mock, test } from "bun:test";
import { createRequire } from "node:module";

import { present } from "./values.fixture";

const require = createRequire(import.meta.url);
const file = (name: string) => require.resolve(`opus-encdec/dist/${name}`);
void mock.module("opus-encdec/dist/libopus-decoder.wasm.min.wasm?url", () => ({
  default: file("libopus-decoder.wasm.min.wasm"),
}));
const { loadOpusDecoder } = await import("../src/client/session/live-opus");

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
const frames = 240;
async function encode(
  count: number,
  sound: (frame: number, channel: number) => number
) {
  Object.assign(globalThis, {
    OPUS_SCRIPT_LOCATION: {
      "libopus-encoder.wasm.min.wasm": file("libopus-encoder.wasm.min.wasm"),
    },
  });
  const lib =
    require("opus-encdec/dist/libopus-encoder.wasm.min.js") as Encoder;
  if (!lib.isReady) {
    const ready = Promise.withResolvers<void>();
    lib.onready = ready.resolve;
    await ready.promise;
  }
  const encoder = lib._opus_encoder_create(48_000, 2, 2051, lib._malloc(4)),
    input = lib._malloc(frames * 2 * 4),
    output = lib._malloc(4000);
  return Array.from({ length: count }, (_, packet) => {
    for (let i = 0; i < frames * 2; i++)
      lib.HEAPF32[(input >> 2) + i] = sound(packet * frames + (i >> 1), i % 2);
    const bytes = lib._opus_encode_float(encoder, input, frames, output, 4000);
    return lib.HEAPU8.slice(output, output + bytes);
  });
}

test("Live's Opus packets come out as the sound that went in, each at once and on its own side", async () => {
  const note = (frame: number) =>
      0.5 * Math.sin((2 * Math.PI * 440 * frame) / 48_000),
    packets = await encode(100, (frame, channel) =>
      channel ? 0 : note(frame)
    ),
    decoder = await loadOpusDecoder(),
    sides = [new Float32Array(100 * frames), new Float32Array(100 * frames)];
  for (const [i, packet] of packets.entries())
    for (const [side, samples] of decoder.decode(packet).entries()) {
      expect(samples).toHaveLength(frames);
      present(sides[side]).set(samples, i * frames);
    }
  const behind = 120;
  let off = 0;
  for (let frame = 4800; frame < 100 * frames; frame++)
    off = Math.max(
      off,
      Math.abs(present(present(sides[0])[frame]) - note(frame - behind))
    );
  expect(off).toBeLessThan(0.02);
  expect(Math.max(...present(sides[1]).subarray(4800))).toBeLessThan(0.02);
});

test("after a reset another encoder's packets begin without the end of the last one's sound", async () => {
  const loud = await encode(
      20,
      (frame) => 0.5 * Math.sin((2 * Math.PI * 440 * frame) / 48_000)
    ),
    [silent] = await encode(1, () => 0),
    decoder = await loadOpusDecoder();
  for (const packet of loud) decoder.decode(packet);
  decoder.reset();
  expect(
    Math.max(...present(decoder.decode(present(silent))[0]).map(Math.abs))
  ).toBeLessThan(0.001);
});
