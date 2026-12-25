import type { ComponentProps } from "react";
import { Button } from "@avoid.quest/ui";
import { ListMusic } from "lucide-react";
import { cn } from "@/lib/utils";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";

/**
 * Whether Up next has anything to show: a queued or played row, Autoplay's picks or its search, or a queue error.
 * Empty, it isn't offered as a panel that only says so.
 */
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

/**
 * Up next's button in the band and the now-playing bar. While there is nothing to show it keeps its slot, disabled, and
 * says so as its tooltip (a disabled button takes no pointer, so its slot holds the tooltip).
 */
export function UpNextButton({
  state,
  className,
  ...props
}: ComponentProps<typeof Button> & { state: ClientSessionState | null }) {
  if (!playbackControls(state).queue) return null;
  const empty = !hasUpNext(state) && props["aria-expanded"] !== true;
  return (
    <span title={empty ? "Nothing queued" : undefined} className={cn("inline-flex", className)}>
      <Button
        data-panel="queue"
        variant="ghost"
        size="icon-lg"
        aria-label="Up next"
        title="Up next"
        disabled={empty}
        {...props}
      >
        <ListMusic aria-hidden="true" />
      </Button>
    </span>
  );
}
