import { Button } from "@avoid.quest/ui";
import { ArrowLeft } from "lucide-react";
import { useCallback, type ReactNode } from "react";

import { DigitalClock } from "@/components/DigitalClock";
import { cn } from "@/lib/utils";
import { SharingInPlayer } from "@/sections/share/ShareControl";
import { useShell } from "@/sections/shell/shell-context";

import { PlayerEndTime } from "./PlayerInfo";
import { PlayingMenu } from "./PlayingMenu";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

export function PlayerTop({
  shown,
  peek,
  infoShown,
  onInfo,
  identifyControls,
  options,
}: {
  shown: boolean;
  peek: boolean;
  infoShown: boolean;
  onInfo: () => void;
  identifyControls: (element: HTMLDivElement | null) => void;
  options?: ReactNode;
}) {
  const shell = useShell();
  const {
    state,
    current,
    title,
    radio,
    tvPresentation,
    playerTarget,
    artworkStage,
    osd,
    sharing,
  } = usePlaying();
  const { byline, context, linkedTitle } = usePlayerCopy();
  const topBand = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(([entry]) =>
      root.setProperty(
        "--player-top",
        `${Math.round(entry?.borderBoxSize[0]?.blockSize ?? element.offsetHeight)}px`
      )
    );
    observer.observe(element, { box: "border-box" });
    return () => {
      observer.disconnect();
      root.removeProperty("--player-top");
    };
  }, []);
  const backLabel = `Back to ${playerTarget ? "Remote" : shell.playerBackLabel}`;
  const back = (
    <Button
      variant="ghost"
      size="icon"
      className="-ml-2.5 shrink-0"
      aria-label={backLabel}
      title={backLabel}
      onClick={shell.leavePlayer}
    >
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
  const menu = current && !current.liveSourceId && (
    <PlayingMenu infoShown={infoShown} onInfo={onInfo} />
  );
  return (
    <div
      ref={topBand}
      data-player-top={shown ? "shown" : "hidden"}
      inert={!shown || peek}
      className={cn(
        "player-top absolute inset-x-0 top-0 z-20 grid pt-4 transition-opacity duration-200 motion-reduce:transition-none",
        osd && "player-video-controls",
        !shown && "opacity-0"
      )}
    >
      {!osd && (
        <div
          data-player-header
          className={cn(
            "player-header drag-region window-controls-inset flex min-h-11 items-center gap-3 px-(--gutter)",
            playerTarget && "max-sm:flex-wrap max-sm:gap-y-0"
          )}
        >
          {back}
          {playerTarget && (
            <p
              role="status"
              title={playerTarget.status}
              className="bg-background text-muted-foreground min-w-0 truncate text-sm max-sm:order-last max-sm:w-full"
            >
              {playerTarget.status}
            </p>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-3">
            <SharingInPlayer />
            {artworkStage && (
              <div ref={identifyControls} className="-mr-2 empty:hidden" />
            )}
            {options}
            {artworkStage && menu}
          </div>
        </div>
      )}
      {osd && (
        <div
          data-player-heading
          className="drag-region window-controls-inset flex items-start gap-3 px-(--gutter) max-sm:flex-wrap max-sm:gap-x-0 max-sm:gap-y-1"
        >
          {back}
          <div className="grid min-w-0 flex-1 gap-0.5 pt-2 max-sm:order-last max-sm:basis-full max-sm:pt-0">
            <h1
              title={title}
              className="text-heading line-clamp-2 min-w-0 leading-tight font-semibold break-words"
            >
              {linkedTitle}
            </h1>
            {(byline || context) && (
              <div className="text-body text-muted-foreground [&_[data-media-context]]:text-body flex min-w-0 items-baseline gap-x-3">
                {context}
                {byline && (
                  <p className="min-w-0 truncate max-sm:hidden">{byline}</p>
                )}
              </div>
            )}
          </div>
          <div className="text-body text-soft flex shrink-0 items-center gap-1 tabular-nums max-sm:ml-auto">
            {sharing && <SharingInPlayer />}
            {!radio && (
              <PlayerEndTime state={state} className="mr-1 max-sm:hidden" />
            )}
            {tvPresentation && <DigitalClock />}
            <div
              ref={identifyControls}
              className={cn("empty:hidden max-sm:hidden", peek && "invisible")}
            />
            {options}
            <span className={cn("[&>span]:mr-0", peek && "invisible")}>
              {menu}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
