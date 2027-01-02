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
  useIsDesktop,
} from "@avoid.quest/ui";
import { X } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode, RefObject } from "react";

import { cn } from "@/lib/utils";
import { isTvPresentation } from "@/session/presentation";

export function toolPanel(trigger: HTMLElement | null): {
  side: "top";
  align: "end";
  sideOffset?: number;
  alignOffset?: number;
  anchor?: {
    getBoundingClientRect: () => DOMRect;
    contextElement: HTMLElement;
  };
} {
  const controls = trigger?.closest<HTMLElement>(
      '[data-slot="player-controls"]'
    ),
    row = controls?.closest<HTMLElement>(
      "[data-player-band], [data-now-playing]"
    );
  if (!trigger || !controls || !row) return { side: "top", align: "end" };
  return {
    side: "top",
    align: "end",
    anchor: {
      contextElement: row,
      getBoundingClientRect: () => {
        const { x, width } = trigger.getBoundingClientRect();
        return new DOMRect(x, row.getBoundingClientRect().top, width, 0);
      },
    },
    sideOffset: 8,
    alignOffset:
      trigger.getBoundingClientRect().right -
      controls.getBoundingClientRect().right,
  };
}

export function Pane({
  trigger,
  anchor,
  open,
  onOpenChange,
  title,
  head,
  children,
  className,
  ...content
}: {
  trigger?: ReactElement;
  anchor?: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: ComponentProps<typeof Popover>["onOpenChange"];
  title: string;
  head?: ReactElement | "own";
  children: ReactNode;
  className?: string;
  "data-tv-local-only"?: boolean;
} & Pick<
  ComponentProps<typeof PopoverContent>,
  "initialFocus" | "finalFocus" | "ref"
>) {
  const isOver = useIsDesktop() || isTvPresentation();
  if (isOver)
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        {trigger && <PopoverTrigger render={trigger} />}
        {open && (
          <PopoverContent
            {...(anchor
              ? { anchor, ...toolPanel(anchor.current) }
              : { align: "end", sideOffset: 10, collisionPadding: 16 })}
            {...content}
            aria-label={title}
            className={cn(
              "w-[min(27.5rem,calc(100vw-2rem))] gap-0 overflow-y-auto overscroll-contain p-3",
              anchor
                ? "max-h-[min(44rem,calc(100dvh/var(--interface-scale)-var(--bottom-bar,6rem)-var(--player-top,0px)-1.5rem))]"
                : "max-h-(--available-height)",
              className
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
        showCloseButton={head === "own"}
        {...content}
        className="mx-auto w-full max-w-xl overflow-hidden rounded-t-lg"
      >
        <div className="flex min-h-0 flex-col">
          {head ? (
            <>
              <SheetTitle className="sr-only">{title}</SheetTitle>
              {head !== "own" && (
                <div className="shrink-0 px-(--gutter)">{head}</div>
              )}
            </>
          ) : (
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
          )}
          <div
            className={cn(
              "min-h-0 overflow-y-auto overscroll-contain px-(--gutter) pb-8",
              head === "own" && "pt-3"
            )}
          >
            {children}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
