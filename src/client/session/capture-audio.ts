import {
  forwardAudioDataPlain,
  probeAudioDataCapturePlain,
  type AudioDataFailure,
} from "@avoid.quest/media/capture/plain";
import type { AudioCaptureFormat } from "../../shared/capture";

export { canCaptureAudioData as canCaptureAudio } from "@avoid.quest/media/capture/plain";

export const SOUND_STOPPED = "The sound stopped. Start sharing again.";

/** What a person reads. `thrown` stands for what the browser threw, which is for the log. */
function words({ code, message }: AudioDataFailure, thrown: string) {
  if (code === "SAMPLE_RATE_MISMATCH") return `${message} Choose Automatic or another input.`;
  if (code === "CHANNEL_MISMATCH") return "Live audio needs a stereo input. Choose another one.";
  if (code === "PROCESSOR_FAILED" || code === "READ_FAILED" || code === "FORWARD_FAILED") {
    console.warn(message);
    return thrown;
  }
  return message;
}

/** Probe real audio frames before advertising PCM. Never infer audio support from the API symbol. */
export async function prepareCaptureAudio(
  track: MediaStreamTrack,
  live: boolean,
  expectedSampleRate?: number,
  observed?: (format: AudioCaptureFormat) => void,
) {
  const probe = await probeAudioDataCapturePlain(track, {
    expectedSampleRate,
    channels: live ? 2 : undefined,
    // A page that is busy for a moment, as when its dialog closes, must not lose what comes meanwhile.
    maxBufferSize: 16,
  });
  if (!probe.ok) throw new Error(words(probe, "The sound couldn't start. Try again."));
  observed?.(probe.format);
  return probe.readable;
}

export function uploadCaptureAudio(
  readable: ReadableStream<AudioData>,
  url: string,
  failed: (error: Error) => void,
) {
  const worker = new Worker(new URL("./capture-audio-worker.ts", import.meta.url), {
    type: "module",
  });
  return forwardAudioDataPlain(readable, worker, {
    init: { url },
    maxQueued: 32,
    onError: (failure) => failed(new Error(words(failure, SOUND_STOPPED))),
  });
}
