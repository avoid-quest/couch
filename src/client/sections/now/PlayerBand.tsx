import { useRef, type RefObject } from "react";
import { CaptionsButton } from "@videojs/react";
import {
  CaptionsIcon,
  CaptionsOffIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Maximize,
  Minimize,
} from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { PlaybackGear } from "@/components/PlaybackGear";
import {
  PlaybackTimeline,
  PlaybackTransport,
  playbackCapabilities,
  ToolVolume,
} from "@/components/PlaybackTransport";
import { RadioProgress } from "@/components/RadioSchedule";
import { cn } from "@/lib/utils";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { useBottomBar } from "@/sections/shell/NowPlayingBar";
import { comesNext } from "./player-presentation";
import { SoughtFrame } from "./SoughtFrame";
import { hasUpNext } from "./UpNextButton";
import { UpNextTool } from "./UpNextTool";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";

// The band's controls that open something to take focus (Popovers, Up next).
const opened = '[aria-expanded="true"]';

/**
 * A pointer leaves the keys to the shortcuts: once a click in the band has done its job, focus returns to the
 * picture; what it opened returns focus to the picture once it closes, off the TV. A keyboard's click (detail 0)
 * keeps focus where the keyboard put it, and what it opened returns focus to its control.
 */
export function PlayerBand({
  surface,
  shown,
  peek,
  clickOpened,
  queueTrigger,
  queueOpen,
  setQueueOpen,
  queueFocus,
  panel,
  setPanel,
  fullscreen,
}: {
  surface: () => HTMLElement | null | undefined;
  shown: boolean;
  /** Only what plays and where it is: a TV's keys act on the picture, and Up asks for the controls. */
  peek: boolean;
  /** The band's control a click opened (a Popover, Up next), whose return of focus hands it to the picture. */
  clickOpened: RefObject<Element | null>;
  queueTrigger: RefObject<HTMLButtonElement | null>;
  queueOpen: boolean;
  setQueueOpen: (open: boolean) => void;
  /** What has the focus once Up next closes; true for its button. */
  queueFocus: () => HTMLElement | true;
  panel: boolean;
  setPanel: (open: boolean) => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const {
    state,
    connected,
    run,
    tvPresentation,
    playerTarget,
    artworkStage,
    osd,
    live,
    show,
    player,
  } = usePlaying();
  const { transportReady } = playbackCapabilities(state, connected);
  const band = useRef<HTMLDivElement>(null);
  useBottomBar(band, shown);
  return (
    <div
      ref={band}
      data-player-band={shown ? "shown" : "hidden"}
      inert={!shown || peek}
      onClick={(event) => {
        if (event.detail)
          requestAnimationFrame(() => {
            const at = document.activeElement;
            clickOpened.current =
              (!tvPresentation && document.querySelector(`.player-band ${opened}`)) || null;
            if (at && band.current?.contains(at) && !at.matches(opened))
              surface()?.focus({ preventScroll: true });
          });
        else clickOpened.current = null;
      }}
      onFocus={(event) => {
        if (event.target !== clickOpened.current || event.target.matches(opened)) return;
        clickOpened.current = null;
        surface()?.focus({ preventScroll: true });
      }}
      className={cn(
        "player-band z-20 pt-1 transition-opacity duration-200 motion-reduce:transition-none",
        osd && "player-video-controls",
        !shown && "opacity-0",
      )}
    >
      {/* The timeline, then the now-playing bar's own row: Play/Pause, Stop and Next in the middle, and at the right the
        bar's tools in its order, sound first, then content, then view: Volume, Devices, Up next and the Playback
        gear, then the last slot: fullscreen here, bottom right as on every player, where the bar has Open player. So
        each sits at the bar's x. Every control is a ghost icon (icon-lg) at the band's target (--player-target); those
        at the row's ends pull back (-2.5) so their glyphs line up with the timeline's times. */}
      <div className="grid gap-1">
        {state && (
          <PlaybackTimeline state={state} connected={connected} pageFirst compact>
            {tvPresentation && osd && <SoughtFrame />}
          </PlaybackTimeline>
        )}
        {/* On air there is nothing to seek: how far the show got stands in the timeline's place. */}
        {!player?.seekable && <RadioProgress show={show} className="h-6 max-w-none" />}
        {peek && <PeekKeys queueOpen={queueOpen} />}
        <div
          hidden={peek}
          className="player-controls-scroll"
          // A menu's focus arrives here too, and the menu isn't in this row.
          onFocusCapture={(event) =>
            event.currentTarget.contains(event.target) &&
            event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
          }
        >
          <div className="player-control-row [&_[data-size=icon-lg]]:size-(--player-target)">
            {state && (
              <PlaybackTransport
                state={state}
                connected={connected}
                run={run}
                pageFirst
                asksHere={!playerTarget}
                seeks
                className="player-transport"
              />
            )}
            <div data-player-tools className="-mr-2.5 flex shrink-0 items-center gap-0.5">
              {state && <ToolVolume state={state} connected={connected} run={run} />}
              {state && !live && (
                <DevicesButton
                  elsewhere
                  named
                  isRemote={!!playerTarget}
                  state={state}
                  connected={connected}
                  run={run}
                />
              )}
              {state && (
                <UpNextTool
                  button={queueTrigger}
                  state={state}
                  connected={connected}
                  run={run}
                  open={queueOpen}
                  onOpenChange={setQueueOpen}
                  finalFocus={queueFocus}
                />
              )}
              {/* One press for subtitles, where there are any; which ones is in Options. */}
              <CaptionsButton
                disabled={!transportReady}
                label={({ subtitlesShowing }) =>
                  subtitlesShowing ? "Turn subtitles off" : "Turn subtitles on"
                }
                render={(props, { subtitlesShowing }) => (
                  <Button
                    {...props}
                    variant="ghost"
                    size="icon-lg"
                    title="Subtitles"
                    disabled={!transportReady}
                  >
                    {subtitlesShowing ? (
                      <CaptionsIcon aria-hidden="true" />
                    ) : (
                      <CaptionsOffIcon aria-hidden="true" />
                    )}
                  </Button>
                )}
              />
              {state && (
                <PlaybackGear
                  state={state}
                  connected={connected}
                  run={run}
                  open={panel}
                  onOpenChange={setPanel}
                />
              )}
              {/* Fullscreen stays bottom right for audio and video, directly under Info beside artwork; an iPhone's
                pages can't have it. The TV is already fullscreen; only its picture keeps an empty slot so the tools
                stay in place. */}
              {fullscreen.supported ? (
                <Button
                  data-player-last
                  variant="ghost"
                  size="icon-lg"
                  aria-label={fullscreen.fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                  title={fullscreen.fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                  onClick={() => void fullscreen.toggle()}
                >
                  {fullscreen.fullscreen ? (
                    <Minimize aria-hidden="true" />
                  ) : (
                    <Maximize aria-hidden="true" />
                  )}
                </Button>
              ) : (
                tvPresentation &&
                !artworkStage && (
                  <span
                    data-player-last
                    aria-hidden="true"
                    className="size-(--player-target) shrink-0"
                  />
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** On a TV with its keys on the picture: what the two that open something are for. */
function PeekKeys({ queueOpen }: { queueOpen: boolean }) {
  const { state, player } = usePlaying();
  const next = comesNext(state);
  return (
    <p
      aria-hidden="true"
      className={cn("flex min-h-11 items-center gap-6 text-body", queueOpen && "invisible")}
    >
      <span className="flex items-center gap-1.5">
        <ChevronUpIcon className="size-5" />
        Controls
      </span>
      {hasUpNext(state) && (
        <span className="flex min-w-0 items-center gap-1.5">
          <ChevronDownIcon className="size-5 shrink-0" />
          <span className="truncate">Up next{next && `, ${next.title}`}</span>
        </span>
      )}
      {player?.status === "paused" && <span className="ml-auto font-medium">Paused</span>}
    </p>
  );
}
