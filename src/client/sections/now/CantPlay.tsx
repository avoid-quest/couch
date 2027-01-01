import type { ReactNode } from "react";
import { RotateCcwIcon, SkipForwardIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { CantPlay as Unplayable } from "@avoid.quest/ui/video";
import { TRY_AGAIN } from "@/copy";
import { whyParts } from "@/playback-status";
import { cn } from "@/lib/utils";
import type { QueueEntry } from "../../../shared/protocol";

// A title longer than this makes a button of two lines, on a phone too.
const longTitle = 24;

/** What plays can't: why, big, and the ways on. Over a picture it stands in the middle; beside artwork, after the title. */
export function CantPlay({
  why,
  osd,
  disabled,
  onRetry,
  next,
  onNext,
  children,
}: {
  /** What happened, then what to do about it. */
  why: string;
  osd: boolean;
  disabled: boolean;
  onRetry?: () => void;
  next?: QueueEntry;
  onNext: (entry: QueueEntry) => void;
  /** Another remedy than trying again. */
  children?: ReactNode;
}) {
  const [what, rest] = whyParts(why);
  return (
    <Unplayable
      data-player-status
      className={cn(osd && "player-status")}
      isOverPicture={osd}
      title={what}
      titleClassName={osd ? "text-page" : "text-heading"}
      advice={
        rest ?? (onRetry ? "Try again later, or play something else." : "Play something else.")
      }
    >
      <div
        data-nav-row
        className={cn("pointer-events-auto flex flex-wrap gap-2 pt-2", osd && "justify-center")}
      >
        {onRetry && (
          <Button data-page-first disabled={disabled} onClick={onRetry}>
            <RotateCcwIcon aria-hidden="true" />
            {TRY_AGAIN}
          </Button>
        )}
        {children}
        {next && (
          <Button
            variant="secondary"
            className="max-w-full"
            disabled={disabled}
            onClick={() => onNext(next)}
          >
            <SkipForwardIcon aria-hidden="true" className="fill-current" />
            <span className="truncate">
              Play {next.title.length > longTitle ? "the next one" : next.title}
            </span>
          </Button>
        )}
      </div>
    </Unplayable>
  );
}
