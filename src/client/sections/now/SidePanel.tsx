import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@avoid.quest/ui";
import { isTvPresentation } from "@/session/presentation";
import { useDesktop } from "@/useDesktop";

/**
 * A list at the player's right side, from top to bottom: the player (`beside-sheet`) makes room, so nothing of the picture
 * is covered and its controls go on working. From below where a finger holds the screen.
 */
export function SidePanel({
  title,
  trigger,
  open,
  onOpenChange,
  children,
  ...content
}: {
  title: string;
  trigger: ReactElement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
} & Pick<ComponentProps<typeof SheetContent>, "initialFocus" | "finalFocus" | "ref">) {
  const hasRoom = useDesktop() || isTvPresentation();
  return (
    <Sheet beside={hasRoom} open={open} onOpenChange={(next) => onOpenChange(next)}>
      <SheetTrigger render={trigger} />
      <SheetContent
        side="bottom"
        {...content}
        className="mx-auto max-w-xl gap-3 overflow-hidden rounded-t-xl"
      >
        <SheetTitle className="px-4.5 pt-4.5">{title}</SheetTitle>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4.5 pb-4.5">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
