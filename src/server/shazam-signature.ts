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
import { generateShazamSignature as signature } from "@avoid.quest/media/recognize";
import { runtime } from "./runtime";

/** PCM16LE, mono, 16 kHz only. FFmpeg owns decoding and resampling before this boundary. */
export async function generateShazamSignature(
  pcm: Buffer,
  signal?: AbortSignal,
): Promise<{ uri: string; samplems: number; peakCount: number }> {
  signal?.throwIfAborted();
  if (!pcm.length || pcm.length % 2 || pcm.length > 12 * 16000 * 2)
    throw new RangeError("Expected at most 12 seconds of mono 16 kHz PCM16LE audio.");
  const { uri, sampleMs, peakCount } = await runtime.runPromise(signature(pcm), { signal });
  return { uri, samplems: sampleMs, peakCount };
}
