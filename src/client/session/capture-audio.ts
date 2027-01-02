import {
  forwardAudioDataPlain,
  probeAudioDataCapturePlain,
  type AudioDataFailure,
} from "@avoid.quest/media/capture/plain";

import type { AudioCaptureFormat } from "../../shared/capture";

export { canCaptureAudioData as canCaptureAudio } from "@avoid.quest/media/capture/plain";

export const SOUND_STOPPED = "The sound stopped. Start sharing again.";

function words({ code, message }: AudioDataFailure, thrown: string) {
  if (code === "SAMPLE_RATE_MISMATCH")
    return `${message} Choose Automatic or another input.`;
  if (code === "CHANNEL_MISMATCH")
    return "Live audio needs a stereo input. Choose another one.";
  if (
    code === "PROCESSOR_FAILED" ||
    code === "READ_FAILED" ||
    code === "FORWARD_FAILED"
  ) {
    // oxlint-disable-next-line no-console -- Only the browser's console gets it; the page tells the person in its own words.
    console.warn(message);
    return thrown;
  }
  return message;
}

export async function prepareCaptureAudio(
  track: MediaStreamTrack,
  live: boolean,
  expectedSampleRate?: number,
  observed?: (format: AudioCaptureFormat) => void
) {
  const probe = await probeAudioDataCapturePlain(track, {
    expectedSampleRate,
    channels: live ? 2 : undefined,
    maxBufferSize: 16,
  });
  if (!probe.ok)
    throw new Error(words(probe, "The sound couldn't start. Try again."));
  observed?.(probe.format);
  return probe.readable;
}

export function uploadCaptureAudio(
  readable: ReadableStream<AudioData>,
  url: string,
  failed: (error: Error) => void
) {
  const worker = new Worker(
    new URL("./capture-audio-worker.ts", import.meta.url),
    {
      type: "module",
    }
  );
  return forwardAudioDataPlain(readable, worker, {
    init: { url },
    maxQueued: 32,
    onError: (failure) => failed(new Error(words(failure, SOUND_STOPPED))),
  });
}
