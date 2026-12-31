import type { ComponentProps, ReactElement, ReactNode, RefObject } from "react";
import { X } from "lucide-react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@avoid.quest/ui";
import { toolPanel } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { isTvPresentation } from "@/session/presentation";
import { useDesktop } from "@/useDesktop";

/**
 * What a tool of the bar or the player opens: over its button, or from below on a phone, whose title and Close stay
 * while the rest scrolls. `trigger` is its Button; what a menu opens has none. It stands over `anchor`.
 */
export function ToolPanel({
  trigger,
  anchor,
  open,
  onOpenChange,
  title,
  children,
  className,
  ...content
}: {
  trigger?: ReactElement;
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: ComponentProps<typeof Popover>["onOpenChange"];
  title: string;
  children: ReactNode;
  className?: string;
} & Pick<ComponentProps<typeof PopoverContent>, "initialFocus" | "finalFocus" | "ref">) {
  const isOver = useDesktop() || isTvPresentation();
  if (isOver)
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        {trigger && <PopoverTrigger render={trigger} />}
        {open && (
          <PopoverContent
            anchor={anchor}
            {...toolPanel(anchor.current)}
            {...content}
            aria-label={title}
            // As high as the room over the bar, or it would open beside the button instead.
            className={cn(
              "max-h-[min(44rem,calc(100dvh/var(--interface-scale)-var(--bottom-bar,6rem)-var(--player-top,0px)-1.5rem))] w-[min(23rem,calc(100vw-2rem))] gap-0 overflow-y-auto overscroll-contain p-3",
              className,
            )}
          >
            {children}
          </PopoverContent>
        )}
      </Popover>
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {trigger && <SheetTrigger render={trigger} />}
      <SheetContent
        side="bottom"
        showCloseButton={false}
        {...content}
        className="items-center gap-0 overflow-y-auto overscroll-contain rounded-t-lg bg-background px-(--gutter) pb-8"
      >
        <div className="grid w-full max-w-xl gap-2">
          <div className="sticky top-0 z-10 flex min-h-14 items-center justify-between bg-background pt-2">
            <SheetTitle>{title}</SheetTitle>
            <SheetClose
              render={<Button variant="ghost" size="icon-lg" className="-mr-2.5" />}
              aria-label="Close"
              title="Close"
            >
              <X aria-hidden="true" />
            </SheetClose>
          </div>
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
