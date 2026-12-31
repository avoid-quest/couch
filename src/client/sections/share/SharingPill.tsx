import { useState } from "react";
import { Square, Users } from "lucide-react";
import { Button, Spinner } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import { Preview } from "./Preview";
import { RunningShare } from "./RunningShare";
import type { Sharing } from "./ShareControl";
import { SharePanel } from "./SharePanel";
import { shareTitle } from "./share";

/** What goes out while this device shares, how many receive it, and Stop. A press opens the rest. */
export function SharingPill({
  shared,
  tv,
  isWide = false,
  className,
}: {
  shared: Sharing;
  tv: boolean;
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
        "flex min-w-0 items-center rounded-full bg-secondary p-0.5",
        isWide && "w-full bg-bar shadow-(--float-shadow)",
        className,
      )}
    >
      <SharePanel
        label="Sharing"
        tv={tv}
        open={open}
        onOpenChange={setOpen}
        trigger={
          <button
            type="button"
            aria-label={`Sharing ${title}, ${count}`}
            title={`Sharing ${title}`}
            className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-full py-1 pr-2 pl-1 text-left text-body touch:min-h-11"
          >
            <Preview
              sharing={sharing}
              className={cn("h-8 shrink-0", sharing.source.video && "rounded-full")}
            />
            <span
              data-share-title
              className={cn("min-w-0 truncate", isWide ? "flex-1" : "max-w-40")}
            >
              {title}
            </span>
            {/* Nobody reads 0 here too, not only in its line. */}
            <span className="flex shrink-0 items-center gap-1 text-meta text-muted-foreground tabular-nums">
              <Users aria-hidden="true" className="size-3.5" />
              {viewers.length}
            </span>
          </button>
        }
      >
        {open && <RunningShare shared={shared} onClose={() => setOpen(false)} />}
      </SharePanel>
      <Button
        variant="ghost"
        size="icon-lg"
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
