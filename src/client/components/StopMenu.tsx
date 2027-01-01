import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@avoid.quest/ui";
import type { RefObject } from "react";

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
  return (
    <DropdownMenu
      loopFocus={false}
      modal={open && isTouch()}
      open={open}
      opener={anchor}
      isByKeys={isByKeys}
      onOpenChange={onOpenChange}
    >
      <DropdownMenuContent side="top" align="center">
        <DropdownMenuItem onClick={onStopHere}>Stop here</DropdownMenuItem>
        <DropdownMenuItem onClick={onStopEverywhere}>
          Stop everywhere
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
