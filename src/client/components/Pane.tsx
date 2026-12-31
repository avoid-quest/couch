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
 * Pane: glass that floats. It opens over its button (`trigger`, or `anchor` for what a menu opens), or from below on a
 * phone, where its title and Close stay while the rest scrolls.
 */
export function Pane({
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
              "max-h-[min(44rem,calc(100dvh/var(--interface-scale)-var(--bottom-bar,6rem)-var(--player-top,0px)-1.5rem))] w-[min(27.5rem,calc(100vw-2rem))] gap-0 overflow-y-auto overscroll-contain p-3",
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
        className="mx-auto w-full max-w-xl gap-0 overflow-hidden rounded-t-lg"
      >
        <div className="flex min-h-14 shrink-0 items-center justify-between pt-2 pr-2 pl-(--gutter)">
          <SheetTitle>{title}</SheetTitle>
          <SheetClose
            render={<Button variant="ghost" size="icon" />}
            aria-label="Close"
            title="Close"
          >
            <X aria-hidden="true" />
          </SheetClose>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-(--gutter) pb-8">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
