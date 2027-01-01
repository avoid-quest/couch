import { useCallback, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { DigitalClock } from "@/components/DigitalClock";
import { cn } from "@/lib/utils";
import { SharingInPlayer } from "@/sections/share/ShareControl";
import { useShell } from "@/sections/shell/shell-context";
import { PlayerEndTime } from "./PlayerInfo";
import { PlayingMenu } from "./PlayingMenu";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

/**
 * The top line shows and hides with the band. Over a video it is one line, as in YouTube's and Netflix's fullscreen:
 * Back, the title (opening Details) with its relationship links under it, and at the right the end time, on the TV the
 * clock, and what one can do with it. Beside artwork that sits at the top right too, with Back, a Remote's TV status,
 * and Stop sharing while this device shares (docs/live-inputs.md).
 */
export function PlayerTop({
  shown,
  peek,
  infoShown,
  onInfo,
  identifyControls,
  options,
}: {
  shown: boolean;
  /** A TV's keys act on the picture: the line only says what plays. */
  peek: boolean;
  infoShown: boolean;
  onInfo: () => void;
  /** Where Identify song puts its button over a picture. */
  identifyControls: (element: HTMLDivElement | null) => void;
  /** Options, where the row at the bottom has no room for them. */
  options?: ReactNode;
}) {
  const shell = useShell();
  const { state, current, title, radio, tvPresentation, playerTarget, artworkStage, osd, sharing } =
    usePlaying();
  const { byline, context, linkedTitle } = usePlayerCopy();
  // Up next opened over a video (index.css) starts below the top band, so it publishes its height.
  const topBand = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(([entry]) =>
      root.setProperty("--player-top", `${Math.round(entry!.borderBoxSize[0]!.blockSize)}px`),
    );
    observer.observe(element, { box: "border-box" });
    return () => {
      observer.disconnect();
      root.removeProperty("--player-top");
    };
  }, []);
  // Back leads the top line on every screen: a pointer has no Back key, and on the TV a controller reaches it too.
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
  // What a device shares can't be saved or listed, and a Live's listeners ask Couch for nothing they don't need.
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
        !shown && "opacity-0",
      )}
    >
      {!osd && (
        <div
          data-player-header
          className={cn(
            "player-header drag-region window-controls-inset flex min-h-11 items-center gap-3 px-(--gutter)",
            playerTarget && "max-sm:flex-wrap max-sm:gap-y-0",
          )}
        >
          {back}
          {playerTarget && (
            <p
              role="status"
              title={playerTarget.status}
              className="min-w-0 truncate bg-background text-sm text-muted-foreground max-sm:order-last max-sm:w-full"
            >
              {playerTarget.status}
            </p>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-3">
            <SharingInPlayer />
            {artworkStage && <div ref={identifyControls} className="-mr-2 empty:hidden" />}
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
              className="line-clamp-2 min-w-0 text-heading leading-tight font-semibold break-words"
            >
              {linkedTitle}
            </h1>
            {(byline || context) && (
              <div className="flex min-w-0 items-baseline gap-x-3 text-body text-muted-foreground [&_[data-media-context]]:text-body">
                {context}
                {byline && <p className="min-w-0 truncate max-sm:hidden">{byline}</p>}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1 text-body text-soft tabular-nums max-sm:ml-auto">
            {sharing && <SharingInPlayer />}
            {!radio && <PlayerEndTime state={state} className="mr-1 max-sm:hidden" />}
            {tvPresentation && <DigitalClock />}
            {/* A phone's line has room for what a film needs: a song in one is found from the "…". */}
            <div
              ref={identifyControls}
              className={cn("empty:hidden max-sm:hidden", peek && "invisible")}
            />
            {options}
            <span className={cn("[&>span]:mr-0", peek && "invisible")}>{menu}</span>
          </div>
        </div>
      )}
    </div>
  );
}
