import { useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useLocation } from "@tanstack/react-router";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { ToolPanel } from "@/components/ToolPanel";
import { useShell } from "@/sections/shell/shell-context";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { useDesktop } from "@/useDesktop";
import type { Action } from "../../../shared/protocol";
import type { QueuePanel } from "./QueuePanel";
import { hasUpNext, UpNextButton } from "./UpNextButton";

// The list and what drags it come once something waits or it is opened: no page needs them first, and a Live's listeners
// never do.
let loaded: typeof QueuePanel | undefined;
const dragged = '[aria-roledescription="sortable"][aria-pressed="true"]';

/** Up next and its button, in the bar and in the player: the list opens over the button, or from below on a phone. */
export function UpNextTool({
  state,
  connected,
  run,
  open,
  onOpenChange,
  button,
  finalFocus,
  className,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  button?: RefObject<HTMLButtonElement | null>;
  finalFocus?: ComponentProps<typeof ToolPanel>["finalFocus"];
  className?: string;
}) {
  const { credentials, available } = useShell();
  const own = useRef<HTMLButtonElement>(null);
  const anchor = button ?? own;
  const panel = useRef<HTMLDivElement>(null);
  // Back from a row's Details finds that row again.
  const cameFrom = useLocation({ select: (location) => location.state.detailFocus });
  const [List, setList] = useState(() => loaded);
  const isNeeded = open || hasUpNext(state);
  useEffect(() => {
    if (List || !isNeeded) return;
    void import("./QueuePanel").then(({ QueuePanel }) => setList(() => (loaded = QueuePanel)));
  }, [List, isNeeded]);
  const titled = useDesktop() || isTvPresentation();
  return (
    <ToolPanel
      ref={panel}
      anchor={anchor}
      title="Up next"
      open={open}
      onOpenChange={(next, details) => {
        // Escape only gives up a drag, which hears it further up, and the list stays.
        if (details.reason === "escape-key" && panel.current?.querySelector(dragged)) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        onOpenChange(next);
      }}
      className="w-[min(28rem,calc(100vw-2rem))] p-4"
      // On what plays: a TV's Down and OK, pressed quickly, must not start what comes next. Never on what clears it.
      initialFocus={() =>
        (cameFrom &&
          panel.current?.querySelectorAll<HTMLElement>(cameFrom.selector)[cameFrom.index]) ??
        panel.current?.querySelector<HTMLElement>("[data-plays-now], [data-play]:not(:disabled)") ??
        true
      }
      finalFocus={finalFocus}
      trigger={<UpNextButton ref={anchor} state={state} className={className} />}
    >
      {List ? (
        <List
          state={state}
          credentials={credentials}
          connected={connected}
          available={available}
          run={run}
          titled={titled}
          onClose={() => onOpenChange(false)}
        />
      ) : (
        <MediaRowsSkeleton compact count={4} />
      )}
    </ToolPanel>
  );
}
