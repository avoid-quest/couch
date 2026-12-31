import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Application, createEncoder } from "libopus-wasm";
import wasm from "opus-encdec/dist/resampler.wasm.wasm" with { type: "file" };

// What turns a capture into Sendspin's formats, in the audio worker itself: libopus and Speex's resampler, built for
// WebAssembly. Another process with its pipes costs a busy computer gaps of 50 ms.
type Resampler = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  malloc(bytes: number): number;
  speex_resampler_init(
    channels: number,
    from: number,
    to: number,
    quality: number,
    error: number,
  ): number;
  speex_resampler_process_interleaved_float(
    resampler: number,
    sound: number,
    frames: number,
    resampled: number,
    mostFrames: number,
  ): number;
};

export const wireRate = 48_000;
// Every speaker's Opus, whether of a capture or of a song or film in a group (scheduled-audio.ts).
export const opusBitrate = 320_000;
// A block from a page can have this many frames (capture-audio.ts), and at 44.1 kHz it gets longer.
const mostFrames = 4096,
  mostResampled = 2 * mostFrames;
// Speex's quality 7 looks at 128 frames, half of them still to come.
const quality = 7,
  resamplerFrames = 128;

// frames: how long each packet is. Low delay looks 2.5 ms ahead instead of 6.5. Packets of one size: when they vary, the
// sound is no better and the work a little more.
export const openCaptureEncoder = (frames: number, isLowDelay: boolean) =>
  createEncoder({
    application: isLowDelay ? Application.RestrictedLowDelay : Application.Audio,
    bitrate: opusBitrate,
    frameSize: frames,
    vbr: false,
  });

// Compiled once: every share's sound waits in this thread meanwhile.
let compiled: WebAssembly.Module | undefined;

// To stereo at the wire's rate. The package's own script would look for the file where it was built, so its WASM is
// started here.
export function openResampler(sampleRate: number) {
  if (sampleRate === wireRate) return { delayUs: 0, resample: (from: Float32Array) => from };
  compiled ??= new WebAssembly.Module(readFileSync(resolve(import.meta.dirname, wasm)));
  const { exports } = new WebAssembly.Instance(compiled, {
    env: {
      emscripten_memcpy_big: (to: number, from: number, bytes: number) =>
        void new Uint8Array(library.memory.buffer).copyWithin(to, from, from + bytes),
      // It needs no more memory than it begins with.
      emscripten_resize_heap: () => 0,
    },
  });
  const library = exports as Resampler;
  library.__wasm_call_ctors();
  const lengths = library.malloc(8),
    sound = library.malloc(mostFrames * 8),
    resampled = library.malloc(mostResampled * 8),
    { buffer } = library.memory,
    numbers = new Int32Array(buffer, lengths, 2);
  const checked = (error: number) => {
    if (error) throw new Error(`The capture's resampler failed (${error}).`);
  };
  const resampler = library.speex_resampler_init(2, sampleRate, wireRate, quality, lengths);
  checked(numbers[0]!);
  return {
    // What it gives is this much older than what it was given. Where it makes fewer samples, its filter is longer by as
    // much.
    delayUs: ((resamplerFrames / 2) * Math.max(1, sampleRate / wireRate) * 1e6) / sampleRate,
    resample(from: Float32Array) {
      new Float32Array(buffer, sound).set(from);
      numbers[0] = from.length / 2;
      numbers[1] = mostResampled;
      checked(
        library.speex_resampler_process_interleaved_float(
          resampler,
          sound,
          lengths,
          resampled,
          lengths + 4,
        ),
      );
      return new Float32Array(buffer, resampled, numbers[1]! * 2).slice();
    },
  };
}
