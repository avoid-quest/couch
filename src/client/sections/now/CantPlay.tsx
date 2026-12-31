import type { ReactNode } from "react";
import { RotateCcwIcon, SkipForwardIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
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
    <div
      role="alert"
      data-player-status
      className={cn("grid gap-5", osd ? "player-status" : "justify-items-start")}
    >
      <div className={cn("grid max-w-xl gap-2 wrap-anywhere", osd && "justify-items-center")}>
        <p className={cn("font-display font-semibold", osd ? "text-page" : "text-heading")}>
          {what}
        </p>
        <p className="text-body text-muted-foreground">
          {rest ?? (onRetry ? "Try again later, or play something else." : "Play something else.")}
        </p>
      </div>
      <div
        data-nav-row
        className={cn("pointer-events-auto flex flex-wrap gap-2 pt-2", osd && "justify-center")}
      >
        {onRetry && (
          <Button data-page-first size="lg" disabled={disabled} onClick={onRetry}>
            <RotateCcwIcon aria-hidden="true" />
            {TRY_AGAIN}
          </Button>
        )}
        {children}
        {next && (
          <Button
            size="lg"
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
    </div>
  );
}
