import { AudioRecognizeError } from "@avoid.quest/media";
import { lookupShazam } from "@avoid.quest/media/recognize";
import { Schema } from "effect";
import type { RecognizedSong } from "../shared/radio-recognition";
import { generateShazamSignature } from "./shazam-signature";
import { StatusError } from "./messages";
import { runtime } from "./runtime";

export class SongRecognitionError extends StatusError {
  constructor(message: string, status = 502) {
    super(message, status);
  }
}

const audioError = () => new SongRecognitionError("Couldn't prepare audio for song recognition.");
const isRecognizeError = Schema.is(AudioRecognizeError);
const statuses: Partial<Record<AudioRecognizeError["code"], number>> = {
  RATE_LIMITED: 503,
  TIMEOUT: 504,
};

/** Shazam's unofficial protocol, using only the locally generated fingerprint.
 * Reference: MIT ShazamIO; see vendor/shazam-signature/README.md. */
export async function recognizeSong(
  pcm: Buffer,
  signal: AbortSignal,
  request: (url: string, options: RequestInit) => Promise<Response> = fetch,
  beforeRequest: () => void = () => {},
): Promise<RecognizedSong | null> {
  signal.throwIfAborted();
  if (pcm.length < 32_000 || pcm.length > 12 * 32_000 || pcm.length % 2) throw audioError();
  const signature = await generateShazamSignature(pcm, signal);
  signal.throwIfAborted();
  if (!signature.peakCount) return null;
  // Fingerprinting yields to Core, so a device may have been revoked since sampling.
  beforeRequest();
  try {
    return await runtime.runPromise(
      lookupShazam(
        { uri: signature.uri, sampleMs: signature.samplems },
        { fetch: request, timeoutMs: 20_000 },
      ),
      { signal },
    );
  } catch (error) {
    signal.throwIfAborted();
    if (isRecognizeError(error))
      throw new SongRecognitionError(error.message, statuses[error.code] ?? 502);
    throw new SongRecognitionError(
      "Couldn't identify this song. The recognition service may be unavailable; try again.",
    );
  }
}
