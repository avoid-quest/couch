import { useCallback, type RefObject } from "react";
import { ArrowLeft, Info } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { DigitalClock } from "@/components/DigitalClock";
import { cn } from "@/lib/utils";
import { SharingInPlayer } from "@/sections/share/ShareControl";
import { useShell } from "@/sections/shell/shell-context";
import { PlayerEndTime } from "./PlayerInfo";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

/**
 * The top line shows and hides with the band. Over a video it is one line, as in YouTube's and Netflix's fullscreen:
 * Back, the title (opening Details) with its relationship links under it, and at the right the end time and, on the
 * TV, the clock and Info. Beside artwork Info sits at the top right, with Back, a Remote's TV status, and Stop
 * sharing while this device shares (docs/live-inputs.md).
 */
export function PlayerTop({
  shown,
  peek,
  info,
  infoToggle,
  onInfo,
  identifyControls,
}: {
  shown: boolean;
  /** A TV's keys act on the picture: the line only says what plays. */
  peek: boolean;
  info: boolean;
  infoToggle: RefObject<HTMLButtonElement | null>;
  onInfo: (byPointer: boolean) => void;
  /** Where Identify song puts its button. */
  identifyControls: (element: HTMLDivElement | null) => void;
}) {
  const shell = useShell();
  const { state, current, title, radio, tvPresentation, playerTarget, artworkStage, osd, sharing } =
    usePlaying();
  const { byline, context, trail, linkedTitle } = usePlayerCopy();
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
      size="icon-lg"
      className="-ml-2.5 size-(--player-target) shrink-0"
      aria-label={backLabel}
      title={backLabel}
      onClick={shell.leavePlayer}
    >
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
  const infoButton = (
    <Button
      ref={infoToggle}
      data-info-toggle
      variant="ghost"
      size="icon-lg"
      className="-mr-2.5 size-(--player-target) shrink-0 text-foreground"
      aria-label="Info"
      title="Info"
      aria-expanded={info}
      aria-controls="player-info"
      onClick={(event) => onInfo(event.detail > 0)}
    >
      <Info aria-hidden="true" />
    </Button>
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
            <div ref={identifyControls} className="empty:hidden" />
            {current && artworkStage && infoButton}
          </div>
        </div>
      )}
      {osd && (
        <div
          data-player-heading
          className="drag-region window-controls-inset grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-(--gutter)"
        >
          {trail && <div className="col-start-2 col-end-4 min-w-0">{trail}</div>}
          <div className="row-start-2">{back}</div>
          <h1
            title={title}
            className="row-start-2 min-w-0 line-clamp-2 text-2xl leading-tight font-semibold tracking-[-.02em] break-words md:text-3xl"
          >
            {linkedTitle}
          </h1>
          <div className="row-start-2 flex shrink-0 items-baseline gap-4 text-base text-muted-foreground tabular-nums">
            {sharing && <SharingInPlayer />}
            {!radio && <PlayerEndTime state={state} />}
            {tvPresentation && <DigitalClock />}
            <div
              ref={identifyControls}
              className={cn("self-center empty:hidden", peek && "invisible")}
            />
            {tvPresentation && (
              <span className={cn("self-center", peek && "invisible")}>{infoButton}</span>
            )}
          </div>
          {(byline || context) && (
            <div className="col-start-2 col-end-4 flex min-w-0 items-baseline gap-x-3 text-base text-muted-foreground [&_[data-media-context]]:text-base">
              {byline && <p className="min-w-0 truncate">{byline}</p>}
              {context}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
