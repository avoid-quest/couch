import { useCouchPlayer } from "@/components/CouchPlayer";
import { PlaybackThumbnail } from "@/components/PlaybackThumbnail";
import { formatDuration } from "@/time-format";
import { usePlaying } from "./usePlaying";

/** Where a remote's Left and Right go, over the timeline: the picture there and its time, as a pointer sees them. */
export function SoughtFrame() {
  const { player } = usePlaying();
  const time = useCouchPlayer((state) => (state.seeking ? state.currentTime : null));
  const duration = useCouchPlayer((state) => state.duration);
  if (time === null || !duration || !player?.playbackId) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 rounded-md bg-(--player-surface) p-1 text-center text-body tabular-nums [&_[data-preview-thumbnail]]:max-w-72"
      style={{ left: `clamp(9rem, ${(time / duration) * 100}%, calc(100% - 9rem))` }}
    >
      <PlaybackThumbnail playbackId={player.playbackId} time={time} />
      <p className="px-2">{formatDuration(Math.round(time))}</p>
    </div>
  );
}
