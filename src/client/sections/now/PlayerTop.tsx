import { Button } from "@avoid.quest/ui";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { DigitalClock } from "@/components/DigitalClock";
import { cn } from "@/lib/utils";
import { SharingInPlayer } from "@/sections/share/ShareControl";
import { useShell } from "@/sections/shell/shell-context";

import { PlayerEndTime } from "./PlayerInfo";
import { PlayingMenu } from "./PlayingMenu";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

const followHeight = (element: HTMLDivElement | null) => {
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
};

type Playing = ReturnType<typeof usePlaying>;

function BackButton({ playing: { playerTarget } }: { playing: Playing }) {
  const { playerBackLabel, leavePlayer } = useShell();
  const label = `Back to ${playerTarget ? "Remote" : playerBackLabel}`;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="-ml-2.5 shrink-0"
      aria-label={label}
      title={label}
      onClick={leavePlayer}
    >
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
}

type Inside = {
  playing: Playing;
  menu: ReactNode;
  options: ReactNode;
  identifyControls: (element: HTMLDivElement | null) => void;
};

function Header({ playing, menu, options, identifyControls }: Inside) {
  const { playerTarget, artworkStage } = playing;
  return (
    <div
      data-player-header
      className={cn(
        "player-header drag-region window-controls-inset flex min-h-11 items-center gap-3 px-(--gutter)",
        playerTarget && "max-sm:flex-wrap max-sm:gap-y-0"
      )}
    >
      <BackButton playing={playing} />
      {playerTarget && (
        <output
          title={playerTarget.status}
          className="bg-background text-muted-foreground block min-w-0 truncate text-sm max-sm:order-last max-sm:w-full"
        >
          {playerTarget.status}
        </output>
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
  );
}

function HeadingOverPicture({
  playing,
  copy: { byline, context, linkedTitle },
  menu,
  options,
  identifyControls,
  peek,
}: Inside & { copy: ReturnType<typeof usePlayerCopy>; peek: boolean }) {
  const { state, title, radio, tvPresentation, sharing } = playing;
  return (
    <div
      data-player-heading
      className="drag-region window-controls-inset flex items-start gap-3 px-(--gutter) max-sm:flex-wrap max-sm:gap-x-0 max-sm:gap-y-1"
    >
      <BackButton playing={playing} />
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
        <span className={cn("[&>span]:mr-0", peek && "invisible")}>{menu}</span>
      </div>
    </div>
  );
}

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
  const playing = usePlaying();
  const copy = usePlayerCopy();
  const { current, osd } = playing;
  const inside = {
    playing,
    menu: current && !current.liveSourceId && (
      <PlayingMenu infoShown={infoShown} onInfo={onInfo} />
    ),
    options,
    identifyControls,
  };
  return (
    <div
      ref={followHeight}
      data-player-top={shown ? "shown" : "hidden"}
      inert={!shown || peek}
      className={cn(
        "player-top absolute inset-x-0 top-0 z-20 grid pt-4 transition-opacity duration-200 motion-reduce:transition-none",
        osd && "player-video-controls",
        !shown && "opacity-0"
      )}
    >
      {osd ? (
        <HeadingOverPicture {...inside} copy={copy} peek={peek} />
      ) : (
        <Header {...inside} />
      )}
    </div>
  );
}
