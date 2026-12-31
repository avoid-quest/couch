import { useRef, useState } from "react";
import { ChevronDown, Play, X } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { failed } from "@/toasts";
import { lazyPart, LoadBoundary } from "./LazyPart";
import type { MenuAction } from "./RowMenu";
import { usePlayOn, waysOf } from "./PlayOn";

const PlayButtonMenu = lazyPart(() => import("./PlayButtonMenu"));

/**
 * Play, wherever it stands as a word: the page's one white button plays where it says ("Play on Kitchen speaker + 1"; only
 * the verb when that's here), and "Play on…" beside it opens every other way: a menu, or a sheet from below on a phone.
 */
export function PlayButton({
  title,
  label,
  what = title,
  disabled,
  onPlay,
  actions,
  besideMenu = false,
  pageFirst,
}: {
  title: string;
  /** Play, Play all, Continue or "Continue S1 E1". */
  label: string;
  /** What it plays when that isn't the title (a station's show). */
  what?: string;
  disabled?: boolean;
  onPlay: () => void;
  /** The item's verbs; "Play on…" holds the ways to play among them. */
  actions: MenuAction[];
  /** A "…" beside it holds the ways as well, so without another device there is no second button. */
  besideMenu?: boolean;
  pageFirst?: boolean;
}) {
  const { devices, on, queueAllowed, missing, forgetPlace } = usePlayOn();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const waysTrigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const ways = waysOf(actions).filter((way) =>
    way.playOn ? devices.length > 0 : way.label.startsWith("Play from") || queueAllowed !== false,
  );
  const hasDevices = ways.some((way) => way.playOn);
  const sheet = isTouch() && !isTvPresentation();
  const openWays = () => {
    setMounted(true);
    setOpen(true);
  };
  return (
    <>
      <Button
        data-page-first={pageFirst || undefined}
        data-play
        className="min-w-0"
        aria-label={on(`${label} ${what}`.trim())}
        disabled={disabled}
        onClick={onPlay}
      >
        <Play aria-hidden="true" className="fill-current" />
        <span className="truncate">{on(label)}</span>
      </Button>
      {(besideMenu ? hasDevices : ways.length > 0) && (
        <Button
          ref={waysTrigger}
          variant="secondary"
          size={hasDevices ? "default" : "icon"}
          aria-label={hasDevices ? `Play ${title} on…` : `More ways to play ${title}`}
          aria-haspopup={sheet ? "dialog" : "menu"}
          aria-expanded={open}
          title={hasDevices ? undefined : "More ways to play"}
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
          {hasDevices ? "Play on…" : <ChevronDown aria-hidden="true" />}
        </Button>
      )}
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
            trigger={waysTrigger}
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
              size="icon"
              className="shrink-0"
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
