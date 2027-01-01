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
import { cn } from "@/lib/utils";
import { isTvPresentation } from "@/session/presentation";
import { useDesktop } from "@/useDesktop";

/**
 * Where the band's and the now-playing bar's panels open (Volume, Devices, the gear's menu): above the whole row,
 * clear of its timeline, and ending at the tools' right edge (the gutter, as Up next does) whichever tool opened them,
 * so they line up as one family. Elsewhere a panel just sits above its trigger. The row is what the panel follows: with
 * Couch's line in it the bar is higher.
 */
export function toolPanel(trigger: HTMLElement | null): {
  side: "top";
  align: "end";
  sideOffset?: number;
  alignOffset?: number;
  anchor?: { getBoundingClientRect: () => DOMRect; contextElement: HTMLElement };
} {
  const controls = trigger?.closest<HTMLElement>('[data-slot="player-controls"]'),
    row = controls?.closest<HTMLElement>("[data-player-band], [data-now-playing]");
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
    alignOffset: trigger.getBoundingClientRect().right - controls.getBoundingClientRect().right,
  };
}

/**
 * Pane: glass that floats. It opens over its button (`anchor`, as the bar's and the player's do) or under it (`trigger`
 * alone), and from below on a phone, where its title and Close stay while the rest scrolls.
 */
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
  /**
   * What stays above the rest on a phone in the title's place, with a Close of its own. "own" for what names itself: Close
   * stands in the corner.
   */
  head?: ReactElement | "own";
  children: ReactNode;
  className?: string;
  "data-tv-local-only"?: boolean;
} & Pick<ComponentProps<typeof PopoverContent>, "initialFocus" | "finalFocus" | "ref">) {
  const isOver = useDesktop() || isTvPresentation();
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
              // As high as the room over the bar, or it would open beside the button instead.
              anchor
                ? "max-h-[min(44rem,calc(100dvh/var(--interface-scale)-var(--bottom-bar,6rem)-var(--player-top,0px)-1.5rem))]"
                : "max-h-(--available-height)",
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
        showCloseButton={head === "own"}
        {...content}
        className="mx-auto w-full max-w-xl gap-0 overflow-hidden rounded-t-lg"
      >
        {head ? (
          <>
            <SheetTitle className="sr-only">{title}</SheetTitle>
            {head !== "own" && <div className="shrink-0 px-(--gutter)">{head}</div>}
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
            head === "own" && "pt-3",
          )}
        >
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
