import { Button, lazyPart } from "@avoid.quest/ui";
import { Square } from "lucide-react";
import { useContext, useRef, useState } from "react";

import { inOrder } from "@/in-order";
import { deviceId } from "@/session/device-id";
import { SessionGateContext } from "@/session/gate-context";
import { leftStands } from "@/session/undo";
import type { stopsHere } from "@/session/where-it-plays";
import { failed } from "@/toasts";

import type { Action } from "../../shared/protocol";
import { LoadBoundary } from "./LoadBoundary";

const StopMenu = lazyPart(() => import("./StopMenu"));

export function StopButton({
  here,
  run,
  className,
  disabled,
}: {
  here: ReturnType<typeof stopsHere>;
  run: (action: Action) => Promise<boolean>;
  className?: string;
  disabled: boolean;
}) {
  const gate = useContext(SessionGateContext);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const stop = () => void run({ type: "stop" });
  if (!here)
    return (
      <Button
        variant="ghost"
        size="icon"
        tone="strong"
        className={className}
        aria-label="Stop"
        title="Stop"
        disabled={disabled}
        onClick={stop}
      >
        <Square aria-hidden="true" className="fill-current" />
      </Button>
    );
  const { stop: leave, undo } = here;
  const stopHere = async () => {
    const playback = gate?.state?.playback;
    if ((await run(leave)) && undo)
      gate?.offerUndo("Stopped here", () => inOrder(undo, gate.command), {
        stands: leftStands(playback, deviceId()),
      });
  };
  const openMenu = () => {
    setMounted(true);
    setOpen(true);
  };
  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        size="icon"
        tone="strong"
        className={className}
        aria-label="Stop"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Stop"
        disabled={disabled}
        onPointerEnter={StopMenu.preload}
        onFocus={StopMenu.preload}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            openMenu();
          }
        }}
      >
        <Square aria-hidden="true" className="fill-current" />
      </Button>
      {mounted && (
        <LoadBoundary
          title="Stop options didn't load"
          onError={(error) => {
            setMounted(false);
            setOpen(false);
            failed("Stop options didn't load", error, { retry: openMenu });
          }}
        >
          <StopMenu
            open={open}
            onOpenChange={setOpen}
            anchor={trigger}
            onStopHere={() => void stopHere()}
            onStopEverywhere={stop}
          />
        </LoadBoundary>
      )}
    </>
  );
}
