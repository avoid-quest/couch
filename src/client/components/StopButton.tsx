import { useContext } from "react";
import { Square } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@avoid.quest/ui";
import type { Action } from "../../shared/protocol";
import { deviceId } from "@/session/device-id";
import { isTouch } from "@/session/presentation";
import { leftStands } from "@/session/undo";
import { SessionGateContext } from "@/session/gate-context";
import type { stopsHere } from "@/session/where-it-plays";

/** Stop, beside Pause. While others play along with this device (`here`) it asks right there: here, or everywhere. */
export function StopButton({
  here,
  run,
  pageFirst,
  className,
  disabled,
}: {
  here: ReturnType<typeof stopsHere>;
  run: (action: Action) => Promise<boolean>;
  pageFirst?: boolean;
  className?: string;
  disabled: boolean;
}) {
  const gate = useContext(SessionGateContext);
  const stop = () => void run({ type: "stop" });
  const button = (
    <Button
      data-page-first={pageFirst || undefined}
      variant="ghost"
      size="icon-lg"
      className={className}
      aria-label="Stop"
      title="Stop"
      disabled={disabled}
      onClick={here ? undefined : stop}
    >
      <Square aria-hidden="true" className="fill-current" />
    </Button>
  );
  if (!here) return button;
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
  return (
    <DropdownMenu loopFocus={false} modal={isTouch()}>
      <DropdownMenuTrigger render={button} />
      <DropdownMenuContent side="top" align="center">
        <DropdownMenuItem onClick={() => void stopHere()}>Stop here</DropdownMenuItem>
        <DropdownMenuItem onClick={stop}>Stop everywhere</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
