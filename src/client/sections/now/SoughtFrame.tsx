import { formatMediaDuration } from "@avoid.quest/ui";
import { useCouchPlayer } from "@/components/CouchPlayer";
import { PlaybackThumbnail } from "@/components/PlaybackThumbnail";
import { usePlaying } from "./usePlaying";

/**
 * Where a remote's Left and Right on the picture go, over the timeline: the picture there and its time. With the focus on
 * the timeline itself its own keys show the same.
 */
export function SoughtFrame() {
  const { player } = usePlaying();
  const second = useCouchPlayer((state) => (state.seeking ? state.currentTime : null));
  const duration = useCouchPlayer((state) => state.duration);
  if (second === null || !duration || !player?.playbackId) return null;
  return (
    <div
      aria-hidden="true"
      data-sought
      className="pointer-events-none absolute bottom-3 -translate-x-1/2 text-center text-body tabular-nums [text-shadow:0_0_0.25rem_#000] group-has-focus-visible/seek-bar:hidden"
      style={{ left: `clamp(9rem, ${(second / duration) * 100}%, calc(100% - 9rem))` }}
    >
      <PlaybackThumbnail
        playbackId={player.playbackId}
        second={second}
        className="w-72 outline-2 outline-white"
      />
      <p>{formatMediaDuration(second)}</p>
    </div>
  );
}
