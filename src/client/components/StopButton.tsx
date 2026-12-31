import { Square } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@avoid.quest/ui";
import type { Action } from "../../shared/protocol";
import { isTouch } from "@/session/presentation";

/** Stop, beside Pause. With the `playback` this device plays along in, it asks right there: here, or everywhere. */
export function StopButton({
  playback,
  run,
  pageFirst,
  className,
  disabled,
}: {
  playback?: string | null;
  run: (action: Action) => Promise<boolean>;
  pageFirst?: boolean;
  className?: string;
  disabled: boolean;
}) {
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
      onClick={playback ? undefined : stop}
    >
      <Square aria-hidden="true" className="fill-current" />
    </Button>
  );
  if (!playback) return button;
  return (
    <DropdownMenu loopFocus={false} modal={isTouch()}>
      <DropdownMenuTrigger render={button} />
      <DropdownMenuContent side="top" align="center">
        <DropdownMenuItem onClick={() => void run({ type: "leave", playbackId: playback })}>
          Stop here
        </DropdownMenuItem>
        <DropdownMenuItem onClick={stop}>Stop everywhere</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
