import { liveCaptureConstraints } from "../../shared/audio-settings";
import type { AudioCaptureFormat, LiveAudioAction } from "../../shared/capture";
import { prepareCaptureAudio, uploadCaptureAudio } from "./capture-audio";

type Command = LiveAudioAction & { request: number };
declare global {
  interface Window {
    couchAudioCapture: {
      onCommand(listener: (command: Command) => void): void;
      event(value: {
        request?: number;
        error?: string;
        uploadId?: string;
        ready?: boolean;
        format?: AudioCaptureFormat;
      }): void;
    };
  }
}
const bridge = window.couchAudioCapture;
let capture: MediaStream | undefined,
  frames: Awaited<ReturnType<typeof prepareCaptureAudio>> | undefined;
let sampleRate: 44100 | 48000 | undefined,
  format: AudioCaptureFormat | undefined;
let stopUpload: (() => void) | undefined,
  uploadId: string | undefined,
  ended = false;
const soundTracks = () => capture?.getAudioTracks() ?? [];
const soundTrack = () => {
  const [track] = soundTracks();
  if (!track) throw new Error("The audio input's sound is missing.");
  return track;
};
const stop = () => {
  ended = true;
  stopUpload?.();
  stopUpload = undefined;
  void frames?.cancel().catch(() => undefined);
  frames = undefined;
  for (const track of capture?.getTracks() ?? []) track.stop();
};
addEventListener("pagehide", stop, { once: true });
let pending = Promise.resolve();
bridge.onCommand((command) => {
  pending = pending
    .then(async () => {
      if (ended) throw new Error("The audio capture ended.");
      if (command.op === "prepare") {
        if (capture) throw new Error("The audio input is already prepared.");
        const stream = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: {
            deviceId: { exact: command.deviceId },
            ...liveCaptureConstraints(command.sampleRate),
          },
        });
        if (ended) {
          for (const track of stream.getTracks()) track.stop();
          throw new Error("Capture was canceled.");
        }
        capture = stream;
        const track = stream.getAudioTracks()[0];
        if (
          !track ||
          stream.getAudioTracks().length !== 1 ||
          track.getSettings().deviceId !== command.deviceId
        )
          throw new Error("The selected audio input changed.");
        track.addEventListener(
          "ended",
          () => {
            if (!ended) {
              stop();
              bridge.event({ error: "The audio input ended." });
            }
          },
          { once: true }
        );
        sampleRate = command.sampleRate;
        frames = await prepareCaptureAudio(track, true, sampleRate, (value) => {
          format = value;
        });
      } else if (command.op === "upload") {
        if (!capture || stopUpload)
          throw new Error("The audio input is not ready for this upload.");
        frames ??= await prepareCaptureAudio(soundTrack(), true, sampleRate);
        uploadId = command.uploadId;
        stopUpload = uploadCaptureAudio(frames, command.url, (failure) => {
          if (uploadId !== command.uploadId || ended) return;
          stopUpload = undefined;
          uploadId = undefined;
          bridge.event({
            uploadId: command.uploadId,
            error: failure.message,
          });
        });
        frames = undefined;
      } else if (command.op === "stop-upload") {
        if (uploadId === command.uploadId) {
          stopUpload?.();
          stopUpload = undefined;
          uploadId = undefined;
        }
      } else if (command.op === "mute") {
        for (const track of soundTracks()) track.enabled = !command.muted;
      } else stop();
      bridge.event({
        request: command.request,
        ...(command.op === "prepare" ? { format } : {}),
      });
    })
    .catch((reason: unknown) => {
      bridge.event({
        request: command.request,
        error:
          (reason instanceof Error && reason.message) ||
          (command.op === "prepare" && command.sampleRate
            ? "This sample rate doesn't work here. Choose Automatic."
            : "The sound couldn't start. Try again."),
      });
    });
});
bridge.event({ ready: true });
