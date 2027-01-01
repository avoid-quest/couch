import {
  canPaceLiveVideo,
  paceLiveVideo as pace,
} from "@avoid.quest/media/video";

export {
  liveVideoPacingStats,
  type VideoPacingStats,
} from "@avoid.quest/media/video";

export function paceLiveVideo(
  track: MediaStreamTrack,
  failed: () => void,
  signal?: AbortSignal
) {
  if (!canPaceLiveVideo()) return;
  return pace(track, {
    createWorker: () =>
      new Worker(new URL("./live-video-pacer-worker.ts", import.meta.url), {
        type: "module",
      }),
    onFailed: failed,
    signal,
  });
}
