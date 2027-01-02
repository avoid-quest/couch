import { Button } from "@avoid.quest/ui";

import { entryShape } from "@/art-shape";
import { CoverFrame, MediaArtwork } from "@/components/MediaArtwork";
import { usePlaybackClock } from "@/session/playback-clock";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";

import type { Action } from "../../../shared/protocol";
import { isRadio } from "../../../shared/radio";
import { comesNext } from "./player-presentation";

export function NextUp({
  state,
  run,
}: {
  state: ClientSessionState;
  run: (action: Action) => Promise<boolean>;
}) {
  const playbackClock = usePlaybackClock();
  const player = state.player;
  const current = state.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const next = comesNext(state);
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
      tone="strong"
      ends="tight"
      aria-label={`Next: ${next.title}`}
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- A card at the edge of the picture, and no wider than a phone.
      className="h-auto w-[min(22rem,calc(100%-2*var(--gutter)))] justify-start text-left whitespace-normal"
      onClick={() => {
        if (player.playbackId)
          void run({ type: "next", playbackId: player.playbackId });
      }}
    >
      <CoverFrame
        shape={entryShape(next)}
        thumbnail={next.thumbnail}
        images={next.images}
        aria-hidden="true"
        className="cover-h-16 cover-w-28 my-2"
      >
        <MediaArtwork
          thumbnail={next.thumbnail}
          images={next.images}
          title={next.title}
        />
      </CoverFrame>
      <span className="my-2 grid min-w-0 gap-0.5">
        <span className="text-muted-foreground text-sm">Next</span>
        <span className="line-clamp-2 font-medium break-words">
          {next.title}
        </span>
      </span>
    </Button>
  );
}
