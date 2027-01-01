import { Button } from "@avoid.quest/ui";
import { ListMusic } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import { useStateFor } from "@/state-for";

export function hasUpNext(state: ClientSessionState | null | undefined) {
  return (
    !!state &&
    playbackControls(state).queue &&
    (state.queue.some((entry) => entry.id !== state.currentEntryId) ||
      !!state.autoplay?.upcoming.length ||
      (!!state.autoplay?.enabled && !!state.autoplay.pending) ||
      !!state.queueError)
  );
}

export function UpNextButton({
  state,
  className,
  ...props
}: ComponentProps<typeof Button> & { state: ClientSessionState | null }) {
  const waiting = state?.queue.length ?? 0;
  const [{ isMore }] = useStateFor<{ waiting: number; isMore: boolean }>(
    waiting,
    (before) => ({ waiting, isMore: !!before && waiting > before.waiting })
  );
  if (!playbackControls(state).queue) return null;
  const empty = !hasUpNext(state) && props["aria-expanded"] !== true;
  return (
    <span
      title={empty ? "Nothing queued" : undefined}
      className={cn("inline-flex", className)}
    >
      <Button
        data-panel="queue"
        variant="ghost"
        size="icon"
        aria-label="Up next"
        title={empty ? undefined : "Up next"}
        disabled={empty}
        {...props}
      >
        <ListMusic
          key={waiting}
          aria-hidden="true"
          className={isMore ? "up-next-more" : undefined}
        />
      </Button>
    </span>
  );
}
