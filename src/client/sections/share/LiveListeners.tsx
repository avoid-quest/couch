import { Button } from "@avoid.quest/ui";
import { X } from "lucide-react";
import { useRef, useState } from "react";

import { useSessionGate } from "@/session/session-context";
import { receiverStatus } from "@/session/where-it-plays";

import { Fold } from "./Fold";
import type { Viewer } from "./share";

export function LiveListeners({ viewers }: { viewers: Viewer[] }) {
  const { run, connected } = useSessionGate();
  const list = useRef<HTMLUListElement>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  if (!viewers.length)
    return (
      <p
        role="status"
        className="text-body text-muted-foreground flex min-h-11 items-center px-1"
      >
        Nobody listens yet
      </p>
    );
  const remove = async (viewer: Viewer) => {
    setRemoving(viewer.device.id);
    const isGone = await run({
      type: "removeLiveListener",
      playbackId: viewer.playbackId,
      deviceId: viewer.device.id,
    });
    setRemoving(null);
    if (isGone) list.current?.focus();
  };
  return (
    <Fold label={`${viewers.length} listening`}>
      <ul
        ref={list}
        tabIndex={-1}
        aria-label="Listeners"
        className="grid max-h-52 overflow-y-auto overscroll-contain outline-none"
      >
        {viewers.map((viewer) => {
          const { id, name } = viewer.device;
          const line = receiverStatus(viewer);
          return (
            <li
              key={id}
              data-nav-row
              className="flex min-h-11 items-center gap-2 pl-1"
            >
              <span className="text-body grid min-w-0 flex-1 wrap-anywhere">
                {name}
                {line && (
                  <span
                    role={viewer.error ? "alert" : undefined}
                    className="text-meta text-muted-foreground"
                  >
                    {line}
                  </span>
                )}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${name}`}
                title="Remove"
                disabled={!connected || removing === id}
                onClick={() => void remove(viewer)}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
    </Fold>
  );
}
