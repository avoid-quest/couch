import { useEffect, useRef, type RefObject } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@avoid.quest/ui";
import { isByKeys } from "@/navigation";
import { isTouch } from "@/session/presentation";

export default function StopMenu({
  open,
  onOpenChange,
  anchor,
  onStopHere,
  onStopEverywhere,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RefObject<HTMLButtonElement | null>;
  onStopHere: () => void;
  onStopEverywhere: () => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  const outside = useRef(false);
  useEffect(() => {
    if (!open || !isByKeys()) return;
    const frame = requestAnimationFrame(() =>
      content.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return (
    <DropdownMenu
      loopFocus={false}
      modal={open && isTouch()}
      open={open}
      onOpenChange={(next, { reason, event }) => {
        outside.current = reason === "outside-press";
        // Its button closes it by itself: closed here, that press would open it again.
        if (
          outside.current &&
          event.target instanceof Node &&
          anchor.current?.contains(event.target)
        )
          return;
        onOpenChange(next);
      }}
    >
      <DropdownMenuContent
        ref={content}
        side="top"
        align="center"
        anchor={anchor}
        finalFocus={() =>
          !outside.current && anchor.current?.isConnected ? anchor.current : false
        }
      >
        <DropdownMenuItem onClick={onStopHere}>Stop here</DropdownMenuItem>
        <DropdownMenuItem onClick={onStopEverywhere}>Stop everywhere</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
