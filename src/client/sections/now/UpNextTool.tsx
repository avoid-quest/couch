import { useIsDesktop } from "@avoid.quest/ui";
import { useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useLocation } from "@tanstack/react-router";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { Pane } from "@/components/Pane";
import { useShell } from "@/sections/shell/shell-context";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../../shared/protocol";
import type { QueuePanel } from "./QueuePanel";
import { SidePanel } from "./SidePanel";
import { hasUpNext, UpNextButton } from "./UpNextButton";

// The list and what drags it come once something waits or it is opened: no page needs them first, and a Live's listeners
// never do.
let loaded: typeof QueuePanel | undefined;

/** Up next and its button: over the button in the bar, at the side in the player, from below on a phone. */
export function UpNextTool({
  state,
  connected,
  run,
  open,
  onOpenChange,
  button,
  finalFocus,
  beside = false,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  button?: RefObject<HTMLButtonElement | null>;
  finalFocus?: ComponentProps<typeof Pane>["finalFocus"];
  /** At the side of what plays, which makes room for it. */
  beside?: boolean;
}) {
  const { credentials, available } = useShell();
  const own = useRef<HTMLButtonElement>(null);
  const anchor = button ?? own;
  const list = useRef<HTMLDivElement>(null);
  // Back from a row's Details finds that row again.
  const cameFrom = useLocation({ select: (location) => location.state.detailFocus });
  const [List, setList] = useState(() => loaded);
  const isNeeded = open || hasUpNext(state);
  useEffect(() => {
    if (List || !isNeeded) return;
    void import("./QueuePanel").then(({ QueuePanel }) => setList(() => (loaded = QueuePanel)));
  }, [List, isNeeded]);
  const isOver = useIsDesktop() || isTvPresentation();
  const panel = {
    title: "Up next",
    open,
    onOpenChange,
    ref: list,
    // On what plays: a TV's Down and OK, pressed quickly, must not start what comes next. Never on what clears it.
    initialFocus: () =>
      (cameFrom &&
        list.current?.querySelectorAll<HTMLElement>(cameFrom.selector)[cameFrom.index]) ??
      list.current?.querySelector<HTMLElement>("[data-plays-now], [data-play]:not(:disabled)") ??
      true,
    finalFocus,
    trigger: <UpNextButton ref={anchor} state={state} />,
    children: List ? (
      <List
        state={state}
        credentials={credentials}
        connected={connected}
        available={available}
        run={run}
        // What comes from below or stands at the side has its name already.
        titled={isOver && !beside}
        onClose={() => onOpenChange(false)}
      />
    ) : (
      <MediaRowsSkeleton count={4} />
    ),
  };
  return beside ? (
    <SidePanel {...panel} />
  ) : (
    <Pane {...panel} anchor={anchor} className="w-[min(28rem,calc(100vw-2rem))] p-4" />
  );
}
