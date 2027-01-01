import {
  DropdownMenu,
  DropdownMenuContent,
  Sheet,
  SheetContent,
  SheetTitle,
} from "@avoid.quest/ui";
import type { RefObject } from "react";

import { isByKeys } from "@/navigation";

import { MenuLines, menuParts, PlayWays, sheetParts } from "./PlayWays";
import type { MenuAction } from "./RowMenu";

export default function PlayButtonMenu({
  sheet,
  open,
  onOpenChange,
  title,
  trigger,
  ways,
}: {
  sheet: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  trigger: RefObject<HTMLButtonElement | null>;
  ways: MenuAction[];
}) {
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
      opener={trigger}
      isByKeys={isByKeys}
      onOpenChange={onOpenChange}
    >
      <DropdownMenuContent className="w-80">
        <MenuLines>
          <PlayWays actions={ways} parts={menuParts} act={(run) => run()} />
        </MenuLines>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
