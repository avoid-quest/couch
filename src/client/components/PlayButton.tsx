import { useRef, useState } from "react";
import { ChevronDown, Play, X } from "lucide-react";
import { Button, ButtonGroup, ButtonGroupSeparator } from "@avoid.quest/ui";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { cn } from "@/lib/utils";
import { failed } from "@/toasts";
import { lazyPart, LoadBoundary } from "./LazyPart";
import type { MenuAction } from "./RowMenu";
import { usePlayOn, waysOf } from "./PlayOn";

const PlayButtonMenu = lazyPart(() => import("./PlayButtonMenu"));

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
  const [mounted, setMounted] = useState(false);
  const button = useRef<HTMLDivElement>(null);
  const arrowTrigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const ways = waysOf(actions).filter((way) =>
    way.playOn ? devices.length > 0 : way.label.startsWith("Play from") || queueAllowed !== false,
  );
  const sheet = isTouch() && !isTvPresentation();
  const openWays = () => {
    setMounted(true);
    setOpen(true);
  };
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
        {ways.length > 0 && (
          <Button
            ref={arrowTrigger}
            size={size}
            className="shrink-0 px-3"
            aria-label={`More ways to play ${title}`}
            aria-haspopup={sheet ? "dialog" : "menu"}
            aria-expanded={open}
            title="More ways to play"
            disabled={ways.every((way) => way.disabled)}
            onPointerEnter={PlayButtonMenu.preload}
            onFocus={PlayButtonMenu.preload}
            onPointerDown={() => {
              wasOpen.current = open;
            }}
            onClick={() => {
              if (wasOpen.current) {
                wasOpen.current = false;
                setOpen(false);
                return;
              }
              openWays();
            }}
            onKeyDown={(event) => {
              if (!sheet && !open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                openWays();
              }
            }}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        )}
      </ButtonGroup>
      {ways.length > 0 && mounted && (
        <LoadBoundary
          title="More ways to play didn't load"
          onError={(error) => {
            setMounted(false);
            setOpen(false);
            failed("More ways to play didn't load", error, { retry: openWays });
          }}
        >
          <PlayButtonMenu
            sheet={sheet}
            open={open}
            onOpenChange={setOpen}
            title={title}
            anchor={button}
            trigger={arrowTrigger}
            ways={ways}
          />
        </LoadBoundary>
      )}
      {missing && (
        <p className="flex basis-full items-center gap-1 text-meta text-muted-foreground md:order-last">
          {missing}
          {forgetPlace && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 touch:size-11"
              aria-label="Close"
              title="Close"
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
