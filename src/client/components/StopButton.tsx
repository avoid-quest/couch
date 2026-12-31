import { useContext, useRef, useState } from "react";
import { Square } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import type { Action } from "../../shared/protocol";
import { deviceId } from "@/session/device-id";
import { leftStands } from "@/session/undo";
import { SessionGateContext } from "@/session/gate-context";
import type { stopsHere } from "@/session/where-it-plays";
import { failed } from "@/toasts";
import { lazyPart, LoadBoundary } from "./LazyPart";

const StopMenu = lazyPart(() => import("./StopMenu"));

/** Stop, beside Pause. While others play along with this device (`here`) it asks right there: here, or everywhere. */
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
  const wasOpen = useRef(false);
  const stop = () => void run({ type: "stop" });
  if (!here)
    return (
      <Button
        variant="ghost"
        size="icon-lg"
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
    const { state } = gate ?? {};
    const left = state?.queue.find((entry) => entry.id === state.currentEntryId);
    if ((await run(leave)) && undo)
      gate?.offerUndo(
        "Stopped here",
        async () => {
          for (const action of undo) await gate.command(action);
        },
        left,
        { stands: leftStands(state?.playback, deviceId()) },
      );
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
        size="icon-lg"
        className={className}
        aria-label="Stop"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Stop"
        disabled={disabled}
        onPointerEnter={StopMenu.preload}
        onFocus={StopMenu.preload}
        onPointerDown={() => {
          wasOpen.current = open;
        }}
        onClick={() => {
          if (wasOpen.current) {
            wasOpen.current = false;
            setOpen(false);
            return;
          }
          openMenu();
        }}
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
