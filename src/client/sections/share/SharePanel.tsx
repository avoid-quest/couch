import type { ReactElement, ReactNode } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@avoid.quest/ui";
import { useDesktop } from "@/useDesktop";

/**
 * Sharing's panel, over its button, or from below on a phone. It answers only to the device in hand, never to another
 * device's Remote. Without `children` it is still loading.
 */
export function SharePanel({
  label,
  trigger,
  tv,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  trigger: ReactElement;
  tv: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children?: ReactNode;
}) {
  const isDesktop = useDesktop();
  if (isDesktop || tv)
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger render={trigger} />
        {children && (
          <PopoverContent
            data-tv-local-only
            align="end"
            sideOffset={10}
            collisionPadding={16}
            aria-label={label}
            className="max-h-(--available-height) w-[min(23rem,calc(100vw-2rem))] gap-0 overflow-y-auto overscroll-contain p-3"
          >
            {children}
          </PopoverContent>
        )}
      </Popover>
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger render={trigger} />
      {children && (
        <SheetContent
          data-tv-local-only
          side="bottom"
          className="items-center gap-0 overflow-y-auto rounded-t-lg bg-background px-(--gutter) pt-3 pb-8 [&_[data-share-head]]:pr-11"
        >
          <SheetTitle className="sr-only">{label}</SheetTitle>
          <div className="grid w-full max-w-xl">{children}</div>
        </SheetContent>
      )}
    </Sheet>
  );
}
