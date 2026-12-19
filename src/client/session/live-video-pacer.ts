import { canPaceLiveVideo, paceLiveVideo as pace } from "@avoid.quest/media/video";

export { liveVideoPacingStats, type VideoPacingStats } from "@avoid.quest/media/video";

/**
 * Preserve WebRTC's decoded frames and A/V clock; replace only compositor pacing. Unsupported
 * returns at once, so the caller attaches the original track without waiting. The worker stays
 * Couch's own module so Vite bundles it.
 */
export function paceLiveVideo(track: MediaStreamTrack, failed: () => void, signal?: AbortSignal) {
  if (!canPaceLiveVideo()) return;
  return pace(track, {
    createWorker: () =>
      new Worker(new URL("./live-video-pacer-worker.ts", import.meta.url), { type: "module" }),
    onFailed: failed,
    signal,
  });
}
