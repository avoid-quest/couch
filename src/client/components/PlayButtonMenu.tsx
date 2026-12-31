import { useEffect, useRef, type RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  Sheet,
  SheetContent,
  SheetTitle,
} from "@avoid.quest/ui";
import { isByKeys } from "@/navigation";
import { MenuLines, menuParts, PlayWays, sheetParts } from "./PlayWays";
import type { MenuAction } from "./RowMenu";

export default function PlayButtonMenu({
  sheet,
  open,
  onOpenChange,
  title,
  anchor,
  trigger,
  ways,
}: {
  sheet: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  anchor: RefObject<HTMLDivElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  ways: MenuAction[];
}) {
  const content = useRef<HTMLDivElement>(null);
  const outside = useRef(false);
  useEffect(() => {
    if (sheet || !open || !isByKeys()) return;
    const frame = requestAnimationFrame(() =>
      content.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [sheet, open]);
  if (sheet)
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="gap-0 rounded-t-lg px-(--gutter) pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
          finalFocus={trigger}
        >
          <SheetTitle className="sr-only">{`Play ${title}`}</SheetTitle>
          <PlayWays
            actions={ways}
            parts={sheetParts}
            act={(run) => {
              onOpenChange(false);
              run();
            }}
          />
        </SheetContent>
      </Sheet>
    );
  return (
    <DropdownMenu
      loopFocus={false}
      modal={false}
      open={open}
      onOpenChange={(next, { reason, event }) => {
        outside.current = reason === "outside-press";
        // Its button closes it by itself: closed here, that press would open it again.
        if (
          outside.current &&
          event.target instanceof Node &&
          trigger.current?.contains(event.target)
        )
          return;
        onOpenChange(next);
      }}
    >
      <DropdownMenuContent
        ref={content}
        anchor={anchor}
        className="w-80"
        finalFocus={() =>
          !outside.current && trigger.current?.isConnected ? trigger.current : false
        }
      >
        <MenuLines>
          <PlayWays actions={ways} parts={menuParts} act={(run) => run()} />
        </MenuLines>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
