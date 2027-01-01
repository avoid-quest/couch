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
import { Button, PlayerControl, PlayerControls } from "@avoid.quest/ui";
import { PlaybackGear } from "@/components/PlaybackGear";
import {
  NextButton,
  PlaybackTimeline,
  PlayButton,
  PlayerClock,
  playbackCapabilities,
  StopPlayback,
  ToolVolume,
} from "@/components/PlaybackTransport";
import { RadioProgress } from "@/components/RadioSchedule";
import { cn } from "@/lib/utils";
import { usePlaybackClock } from "@/session/playback-clock";
import { useRoomForText } from "@/useDesktop";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { useBottomBar } from "@/sections/shell/bottom-bar";
import { chapterAt, comesNext } from "./player-presentation";
import { ChaptersTool } from "./ChaptersTool";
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
  chaptersFocus,
  panel,
  setPanel,
  chaptersOpen,
  setChaptersOpen,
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
  queueFocus: () => HTMLElement | boolean;
  chaptersFocus: () => HTMLElement | boolean;
  panel: boolean;
  setPanel: (open: boolean) => void;
  chaptersOpen: boolean;
  setChaptersOpen: (open: boolean) => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const { state, connected, run, tvPresentation, playerTarget, osd, show, player } = usePlaying();
  const { transportReady } = playbackCapabilities(state, connected);
  const band = useRef<HTMLDivElement>(null);
  const isPhone = !useRoomForText();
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
      {/* The timeline over one row, as on YouTube: what plays at the left (Pause, Stop, loudness, time, chapter), what one
        can choose at the right (Next, its list, devices, subtitles, options, full screen). A phone's row has five. */}
      {state && (
        <div className="grid gap-1">
          <PlaybackTimeline
            state={state}
            connected={connected}
            picture="w-72 outline-2 outline-white"
            times={isPhone || peek ? "beside" : undefined}
            timesClassName="text-sm"
          >
            {tvPresentation && osd && <SoughtFrame />}
          </PlaybackTimeline>
          {/* On air there is nothing to seek: how far the show got stands in the timeline's place. */}
          {!player?.seekable && <RadioProgress show={show} className="h-6 max-w-none" />}
          {peek && <PeekKeys queueOpen={queueOpen} />}
          {/* It stays while it is hidden: Core may ask from its devices button where something plays. */}
          <div hidden={peek}>
            <PlayerControls
              choices={
                <>
                  <PlayerControl onPhone={4}>
                    <NextButton state={state} connected={connected} run={run} />
                  </PlayerControl>
                  <PlayerControl onPhone={5}>
                    <UpNextTool
                      beside
                      button={queueTrigger}
                      state={state}
                      connected={connected}
                      run={run}
                      open={queueOpen}
                      onOpenChange={setQueueOpen}
                      finalFocus={queueFocus}
                    />
                  </PlayerControl>
                  <PlayerControl onPhone={1}>
                    <DevicesButton
                      elsewhere
                      named
                      isRemote={!!playerTarget}
                      state={state}
                      connected={connected}
                      run={run}
                    />
                  </PlayerControl>
                  <SubtitlesButton disabled={!transportReady} />
                  {/* A phone has them at the top. */}
                  {!isPhone && (
                    <PlaybackGear
                      state={state}
                      connected={connected}
                      run={run}
                      open={panel}
                      onOpenChange={setPanel}
                    />
                  )}
                  {!isPhone && fullscreen.supported && <FullscreenButton fullscreen={fullscreen} />}
                </>
              }
            >
              <PlayerControl onPhone={3}>
                <PlayButton state={state} connected={connected} pageFirst iconClassName="size-7" />
              </PlayerControl>
              <PlayerControl onPhone={2}>
                <StopPlayback
                  state={state}
                  connected={connected}
                  run={run}
                  asksHere={!playerTarget}
                />
              </PlayerControl>
              <ToolVolume state={state} connected={connected} run={run} />
              <PlayerClock state={state} className="ml-2" />
              {osd && (
                <ChaptersTool
                  state={state}
                  run={run}
                  open={chaptersOpen}
                  onOpenChange={setChaptersOpen}
                  finalFocus={chaptersFocus}
                />
              )}
            </PlayerControls>
          </div>
        </div>
      )}
    </div>
  );
}

/** One press for subtitles, where there are any; which ones is in Options. */
function SubtitlesButton({ disabled }: { disabled: boolean }) {
  return (
    <CaptionsButton
      disabled={disabled}
      label={({ subtitlesShowing }) =>
        subtitlesShowing ? "Turn subtitles off" : "Turn subtitles on"
      }
      render={(props, { subtitlesShowing }) => (
        <Button {...props} variant="ghost" size="icon" title="Subtitles" disabled={disabled}>
          {subtitlesShowing ? (
            <CaptionsIcon aria-hidden="true" />
          ) : (
            <CaptionsOffIcon aria-hidden="true" />
          )}
        </Button>
      )}
    />
  );
}

/** On a TV with its keys on the picture: what the two that open something are for. */
function PeekKeys({ queueOpen }: { queueOpen: boolean }) {
  const { state, player } = usePlaying();
  const next = comesNext(state);
  const { position } = usePlaybackClock();
  const { name: chapter } = chapterAt(player?.chapters, position);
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
      {chapter && <span className="ml-auto min-w-0 truncate text-soft">{chapter}</span>}
      {player?.status === "paused" && (
        <span className={cn("shrink-0 font-medium", !chapter && "ml-auto")}>Paused</span>
      )}
    </p>
  );
}

export function FullscreenButton({
  fullscreen,
}: {
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const label = fullscreen.fullscreen ? "Exit fullscreen" : "Enter fullscreen";
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => void fullscreen.toggle()}
    >
      {fullscreen.fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
    </Button>
  );
}
