import { Button } from "@avoid.quest/ui";
import { MediaArtwork } from "@/components/MediaArtwork";
import { usePlaybackClock } from "@/session/playback-clock";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../../shared/protocol";
import { isRadio } from "../../../shared/radio";

/**
 * Near the end of an item, what plays next, over the picture at the right above the band, as Prime Video's "Next up"
 * card and Netflix's Next Episode: one target that skips to it now. Couch moves on by itself at the end either way.
 */
export function NextUp({
  state,
  run,
}: {
  state: ClientSessionState;
  run: (action: Action) => Promise<boolean>;
}) {
  const playbackClock = usePlaybackClock();
  const player = state.player;
  const index = state.queue.findIndex((entry) => entry.id === state.currentEntryId);
  const current = state.queue[index];
  const next =
    state.queue[index + 1] ?? (state.autoplay?.enabled ? state.autoplay.upcoming[0] : undefined);
  const length = playbackClock.duration || current?.duration || 0;
  const remaining = (length - playbackClock.position) / (player.speed || 1);
  if (
    !playbackControls(state).programme ||
    !playbackControls(state).queue ||
    !current ||
    !next ||
    current.endless ||
    isRadio(current) ||
    !length ||
    remaining > 30 ||
    remaining <= 0 ||
    !player.playbackId ||
    !["playing", "paused"].includes(player.status)
  )
    return null;
  return (
    <Button
      data-next-up
      variant="ghost"
      aria-label={`Next: ${next.title}`}
      className="player-next-up h-auto text-foreground w-[min(22rem,calc(100%-2*var(--gutter)))] justify-start gap-3 rounded-md p-2 text-left font-normal whitespace-normal"
      onClick={() => {
        if (player.playbackId) void run({ type: "next", playbackId: player.playbackId });
      }}
    >
      <span
        aria-hidden="true"
        className="aspect-video w-28 shrink-0 overflow-hidden bg-muted [&_img]:size-full [&_img]:object-cover [&>*]:size-full"
      >
        <MediaArtwork thumbnail={next.thumbnail} images={next.images} title={next.title} />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="text-sm text-muted-foreground">Next</span>
        <span className="line-clamp-2 font-medium break-words">{next.title}</span>
      </span>
    </Button>
  );
}
