import { Button, Spinner } from "@avoid.quest/ui";
import { Square, Users } from "lucide-react";
import { useState } from "react";

import { Pane } from "@/components/Pane";
import { cn } from "@/lib/utils";

import { Preview } from "./Preview";
import { RunningShare } from "./RunningShare";
import { shareTitle } from "./share";
import type { Sharing } from "./ShareControl";

export function SharingPill({
  shared,
  isWide = false,
  className,
}: {
  shared: Sharing;
  isWide?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { sharing, viewers, stop, isStopping } = shared;
  const title = shareTitle(sharing);
  const receiving = sharing.source.intent === "live" || !sharing.source.video;
  const count = `${viewers.length} ${receiving ? "listening" : "watching"}`;
  return (
    <div
      data-live-sharing
      data-tv-local-only
      className={cn(
        "glass flex min-w-0 items-center",
        isWide && "w-full",
        className
      )}
    >
      <Pane
        data-tv-local-only
        title="Sharing"
        head="own"
        open={open}
        onOpenChange={setOpen}
        trigger={
          <button
            type="button"
            aria-label={`Sharing ${title}, ${count}`}
            title={`Sharing ${title}`}
            className="text-body flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md pr-2 pl-2 text-left"
          >
            <Preview
              sharing={sharing}
              className={cn(
                "h-8 shrink-0",
                sharing.source.video && "rounded-md"
              )}
            />
            <span
              data-share-title
              className={cn("min-w-0 truncate", isWide ? "flex-1" : "max-w-40")}
            >
              {title}
            </span>
            <span className="text-meta text-muted-foreground flex shrink-0 items-center gap-1 tabular-nums">
              <Users aria-hidden="true" className="size-3.5" />
              {viewers.length}
            </span>
          </button>
        }
      >
        {open && (
          <RunningShare shared={shared} onClose={() => setOpen(false)} />
        )}
      </Pane>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label={isStopping ? "Stopping…" : "Stop sharing"}
        title="Stop sharing"
        disabled={isStopping}
        onClick={() => void stop()}
      >
        {isStopping ? (
          <Spinner aria-hidden="true" />
        ) : (
          <Square aria-hidden="true" className="fill-current" />
        )}
      </Button>
      <span role="status" className="sr-only">
        Sharing {title}
      </span>
    </div>
  );
}
