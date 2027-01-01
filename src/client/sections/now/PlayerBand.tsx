import { PlayerControl, PlayerControls } from "@avoid.quest/ui";
import { CaptionsButton, FullscreenButton } from "@avoid.quest/ui/video";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useRef, type RefObject } from "react";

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
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { useBottomBar } from "@/sections/shell/bottom-bar";
import { usePlaybackClock } from "@/session/playback-clock";
import { useRoomForText } from "@/useRoom";

import { ChaptersTool } from "./ChaptersTool";
import { chapterAt, comesNext } from "./player-presentation";
import { PlayerEndTime } from "./PlayerInfo";
import { hasUpNext } from "./UpNextButton";
import { UpNextTool } from "./UpNextTool";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";

const opened = '[aria-expanded="true"]';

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
  peek: boolean;
  clickOpened: RefObject<Element | null>;
  queueTrigger: RefObject<HTMLButtonElement | null>;
  queueOpen: boolean;
  setQueueOpen: (open: boolean) => void;
  queueFocus: () => HTMLElement | boolean;
  chaptersFocus: () => HTMLElement | boolean;
  panel: boolean;
  setPanel: (open: boolean) => void;
  chaptersOpen: boolean;
  setChaptersOpen: (open: boolean) => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const {
    state,
    connected,
    run,
    tvPresentation,
    playerTarget,
    osd,
    show,
    player,
  } = usePlaying();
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
              (!tvPresentation &&
                document.querySelector(`.player-band ${opened}`)) ||
              null;
            if (at && band.current?.contains(at) && !at.matches(opened))
              surface()?.focus({ preventScroll: true });
          });
        else clickOpened.current = null;
      }}
      onFocus={(event) => {
        if (
          event.target !== clickOpened.current ||
          event.target.matches(opened)
        )
          return;
        clickOpened.current = null;
        surface()?.focus({ preventScroll: true });
      }}
      className={cn(
        "player-band z-20 pt-1 transition-opacity duration-200 motion-reduce:transition-none",
        osd && "player-video-controls",
        !shown && "opacity-0"
      )}
    >
      {state && (
        <div className="grid gap-1">
          <div className="relative empty:hidden">
            <PlaybackTimeline
              state={state}
              connected={connected}
              picture="max-w-56 sm:max-w-72 outline-2 outline-white"
              times={isPhone || peek ? "beside" : undefined}
              timesClassName="text-sm"
              tellsSeeks={tvPresentation && osd}
            />
            {isPhone && (
              <PlayerEndTime
                state={state}
                className="text-muted-foreground pointer-events-none absolute right-0 -bottom-1 text-xs tabular-nums"
              />
            )}
          </div>
          {!player?.seekable && (
            <RadioProgress show={show} className="h-6 max-w-none" />
          )}
          {peek && <PeekKeys queueOpen={queueOpen} />}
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
                  <CaptionsButton disabled={!transportReady} />
                  {!isPhone && (
                    <PlaybackGear
                      state={state}
                      connected={connected}
                      run={run}
                      open={panel}
                      onOpenChange={setPanel}
                    />
                  )}
                  {!isPhone && fullscreen.supported && (
                    <FullscreenButton fullscreen={fullscreen} />
                  )}
                </>
              }
            >
              <PlayerControl onPhone={3}>
                <PlayButton
                  state={state}
                  connected={connected}
                  pageFirst
                  iconClassName="size-7"
                />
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
              <PlayerClock
                state={state}
                connected={connected}
                className="ml-2"
              />
              {!osd && (
                <PlayerEndTime
                  state={state}
                  className="text-muted-foreground ml-2 text-sm whitespace-nowrap tabular-nums"
                />
              )}
              <ChaptersTool
                state={state}
                run={run}
                open={chaptersOpen}
                onOpenChange={setChaptersOpen}
                finalFocus={chaptersFocus}
              />
            </PlayerControls>
          </div>
        </div>
      )}
    </div>
  );
}

function PeekKeys({ queueOpen }: { queueOpen: boolean }) {
  const { state, player } = usePlaying();
  const next = comesNext(state);
  const { position } = usePlaybackClock();
  const { name: chapter } = chapterAt(player?.chapters, position);
  return (
    <p
      aria-hidden="true"
      className={cn(
        "text-body flex min-h-11 items-center gap-6",
        queueOpen && "invisible"
      )}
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
      {chapter && (
        <span className="text-soft ml-auto min-w-0 truncate">{chapter}</span>
      )}
      {player?.status === "paused" && (
        <span className={cn("shrink-0 font-medium", !chapter && "ml-auto")}>
          Paused
        </span>
      )}
    </p>
  );
}
