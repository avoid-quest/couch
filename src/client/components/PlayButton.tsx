import { useRef, useState } from "react";
import { ChevronDown, Play, X } from "lucide-react";
import {
  Button,
  ButtonGroup,
  ButtonGroupSeparator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@avoid.quest/ui";
import type { MenuAction } from "./RowMenu";
import { usePlayOn, waysOf } from "./PlayOn";
import { MenuLines, menuParts, PlayWays, sheetParts } from "./PlayWays";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { cn } from "@/lib/utils";

/**
 * Play, wherever it stands as a word. Its main part plays where it says ("Play on Kitchen speaker + 1"; only the verb
 * when that's here), and its arrow opens every other way to play the item: a menu, or a sheet from below on a phone.
 */
export function PlayButton({
  title,
  label,
  what = title,
  disabled,
  onPlay,
  actions,
  size = "lg",
  pageFirst,
}: {
  title: string;
  /** Play, Play all, Resume or "Resume S1 E1". */
  label: string;
  /** What it plays when that isn't the title (a station's show). */
  what?: string;
  disabled?: boolean;
  onPlay: () => void;
  /** The item's verbs; the arrow holds the ways to play among them. */
  actions: MenuAction[];
  size?: "default" | "lg";
  pageFirst?: boolean;
}) {
  const { devices, on, queueAllowed, missing, forgetPlace } = usePlayOn();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLDivElement>(null);
  const ways = waysOf(actions).filter((way) =>
    way.playOn ? devices.length > 0 : way.label.startsWith("Play from") || queueAllowed !== false,
  );
  const sheet = isTouch() && !isTvPresentation();
  const arrow = (
    <Button
      size={size}
      className="shrink-0 px-3"
      aria-label={`More ways to play ${title}`}
      title="More ways to play"
      disabled={ways.every((way) => way.disabled)}
    >
      <ChevronDown aria-hidden="true" />
    </Button>
  );
  return (
    <>
      <ButtonGroup ref={button} data-size={size} className="max-w-full min-w-0">
        <Button
          data-page-first={pageFirst || undefined}
          data-play
          size={size}
          className={cn("min-w-0", sheet && "flex-1")}
          aria-label={on(`${label} ${what}`.trim())}
          disabled={disabled}
          onClick={onPlay}
        >
          <Play aria-hidden="true" className="fill-current" />
          <span className="truncate">{on(label)}</span>
        </Button>
        {ways.length > 0 && <ButtonGroupSeparator className="bg-primary-foreground/25" />}
        {ways.length > 0 &&
          (sheet ? (
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger render={arrow} />
              <SheetContent
                side="bottom"
                className="gap-0 rounded-t-lg px-(--gutter) pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
              >
                <SheetTitle className="sr-only">{`Play ${title}`}</SheetTitle>
                <PlayWays
                  actions={ways}
                  parts={sheetParts}
                  act={(run) => {
                    setOpen(false);
                    run();
                  }}
                />
              </SheetContent>
            </Sheet>
          ) : (
            <DropdownMenu loopFocus={false} modal={false}>
              <DropdownMenuTrigger render={arrow} />
              <DropdownMenuContent anchor={button} className="w-80">
                <MenuLines>
                  <PlayWays actions={ways} parts={menuParts} act={(run) => run()} />
                </MenuLines>
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
      </ButtonGroup>
      {missing && (
        <p className="flex basis-full items-center gap-1 text-meta text-muted-foreground md:order-last">
          {missing}
          {forgetPlace && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 touch:size-11"
              aria-label="Dismiss"
              title="Dismiss"
              onClick={forgetPlace}
            >
              <X aria-hidden="true" />
            </Button>
          )}
        </p>
      )}
    </>
  );
}
