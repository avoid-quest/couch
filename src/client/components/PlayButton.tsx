import {
  Button,
  ButtonGroup,
  ButtonGroupSeparator,
  lazyPart,
} from "@avoid.quest/ui";
import { ChevronDown, Play, X } from "lucide-react";
import { useRef, useState } from "react";

import { isTouch, isTvPresentation } from "@/session/presentation";
import { failed } from "@/toasts";

import { LoadBoundary } from "./LoadBoundary";
import { usePlayOn, waysOf } from "./PlayOn";
import type { MenuAction } from "./RowMenu";

const PlayButtonMenu = lazyPart(() => import("./PlayButtonMenu"));

export function PlayButton({
  title,
  label,
  what = title,
  disabled,
  onPlay,
  actions,
  pageFirst,
}: {
  title: string;
  label: string;
  what?: string;
  disabled?: boolean;
  onPlay: () => void;
  actions: MenuAction[];
  pageFirst?: boolean;
}) {
  const { devices, on, queueAllowed, missing, forgetPlace } = usePlayOn();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const waysTrigger = useRef<HTMLButtonElement>(null);
  const ways = waysOf(actions).filter((way) =>
    way.playOn
      ? devices.length > 0
      : way.label.startsWith("Play from") || queueAllowed !== false
  );
  const sheet = isTouch() && !isTvPresentation();
  const openWays = () => {
    setMounted(true);
    setOpen(true);
  };
  return (
    <>
      <ButtonGroup data-play-group className="max-w-full min-w-0">
        <Button
          data-page-first={pageFirst || undefined}
          data-play
          className="min-w-0 flex-1"
          aria-label={on(`${label} ${what}`.trim())}
          disabled={disabled}
          onClick={onPlay}
        >
          <Play aria-hidden="true" className="fill-current" />
          <span className="truncate">{on(label)}</span>
        </Button>
        {ways.length > 0 && (
          // oxlint-disable-next-line shadcn/no-restyle -- Between two white buttons the line is dark; kit draws it for dark ones.
          <ButtonGroupSeparator className="bg-primary-foreground/20" />
        )}
        {ways.length > 0 && (
          <Button
            ref={waysTrigger}
            size="icon"
            className="shrink-0"
            aria-label={`More ways to play ${title}`}
            aria-haspopup={sheet ? "dialog" : "menu"}
            aria-expanded={open}
            title="More ways to play"
            disabled={ways.every((way) => way.disabled)}
            onPointerEnter={PlayButtonMenu.preload}
            onFocus={PlayButtonMenu.preload}
            onClick={() => (open ? setOpen(false) : openWays())}
            onKeyDown={(event) => {
              if (
                !sheet &&
                !open &&
                (event.key === "ArrowDown" || event.key === "ArrowUp")
              ) {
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
            trigger={waysTrigger}
            ways={ways}
          />
        </LoadBoundary>
      )}
      {missing && (
        <p className="text-meta text-muted-foreground flex basis-full items-center gap-1 md:order-last">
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
