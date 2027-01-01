import { useIsDesktop } from "@avoid.quest/ui";
import { useLocation } from "@tanstack/react-router";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";

import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { Pane } from "@/components/Pane";
import { useShell } from "@/sections/shell/shell-context";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";

import type { Action } from "../../../shared/protocol";
import type { QueuePanel } from "./QueuePanel";
import { SidePanel } from "./SidePanel";
import { hasUpNext, UpNextButton } from "./UpNextButton";

let loaded: typeof QueuePanel | undefined;
const load = () => import("./QueuePanel");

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
  beside?: boolean;
}) {
  const { credentials, available } = useShell();
  const own = useRef<HTMLButtonElement>(null);
  const anchor = button ?? own;
  const body = useRef<HTMLDivElement>(null);
  const cameFrom = useLocation({
    select: (location) => location.state.detailFocus,
  });
  const [list, setList] = useState(() => loaded);
  const List = list;
  const isNeeded = open || hasUpNext(state);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The list is a part of its own, and loads before somebody opens it.
  useEffect(() => {
    if (list || !isNeeded) return;
    void load().then(({ QueuePanel }) => setList(() => (loaded = QueuePanel)));
  }, [list, isNeeded]);
  const isOver = useIsDesktop() || isTvPresentation();
  const panel = {
    title: "Up next",
    open,
    onOpenChange,
    ref: body,
    initialFocus: () =>
      (cameFrom &&
        body.current?.querySelectorAll<HTMLElement>(cameFrom.selector)[
          cameFrom.index
        ]) ??
      body.current?.querySelector<HTMLElement>(
        "[data-plays-now], [data-play]:not(:disabled)"
      ) ??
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
    <Pane
      {...panel}
      anchor={anchor}
      className="w-[min(28rem,calc(100vw-2rem))] p-4"
    />
  );
}
