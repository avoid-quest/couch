/*! @license
MIT License

Copyright (c) 2024 dotX12 (shazamio-core)
Copyright (c) 2021 dotX12 (ShazamIO)
Copyright Fedor Indutny, 2017. (fft.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { AudioRecognizeError } from "@avoid.quest/media";
import { generateShazamSignature, lookupShazam } from "@avoid.quest/media/recognize";
import { Schema } from "effect";
import type { RecognizedSong } from "../shared/identified-song";
import { StatusError } from "./messages";
import { runtime } from "./runtime";

export class SongRecognitionError extends StatusError {
  constructor(message: string, status = 502) {
    super(message, status);
  }
}

const audioError = () => new SongRecognitionError("Couldn't listen to this. Try again.");
const isRecognizeError = Schema.is(AudioRecognizeError);
const statuses: Partial<Record<AudioRecognizeError["code"], number>> = {
  RATE_LIMITED: 503,
  TIMEOUT: 504,
};

/** PCM16LE, mono, 16 kHz only: FFmpeg owns decoding and resampling before this boundary.
 * Shazam's unofficial protocol, using only the locally generated fingerprint.
 * Reference: MIT ShazamIO; see vendor/shazam-signature/README.md. */
export async function recognizeSong(
  pcm: Buffer,
  signal: AbortSignal,
  request: (url: string, options: RequestInit) => Promise<Response> = fetch,
  beforeRequest: () => void = () => {},
): Promise<RecognizedSong | null> {
  signal.throwIfAborted();
  if (pcm.length < 32_000 || pcm.length > 12 * 32_000 || pcm.length % 2) throw audioError();
  const signature = await runtime.runPromise(generateShazamSignature(pcm), { signal });
  signal.throwIfAborted();
  if (!signature.peakCount) return null;
  // Fingerprinting yields to Core, so a device may have been revoked since sampling.
  beforeRequest();
  try {
    return await runtime.runPromise(
      lookupShazam(signature, { fetch: request, timeoutMs: 20_000 }),
      { signal },
    );
  } catch (error) {
    signal.throwIfAborted();
    if (isRecognizeError(error))
      throw new SongRecognitionError(error.message, statuses[error.code] ?? 502);
    throw new SongRecognitionError("Couldn't identify this song. Try again.");
  }
}
