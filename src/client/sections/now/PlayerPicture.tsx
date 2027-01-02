import { PlayerPicture as Picture } from "@avoid.quest/ui/video";
import { useCallback, useRef } from "react";

import { playbackCapabilities } from "@/components/PlaybackTransport";
import { ignore } from "@/ignore";
import { renderInto } from "@/session/parts";
import { playbackControls } from "@/session/playback-controls";

import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";

export function PlayerPicture({
  shown,
  autoHide,
  hide,
  wake,
  panel,
  closeInfo,
  fullscreen,
}: {
  shown: boolean;
  autoHide: boolean;
  hide: () => void;
  wake: () => void;
  panel: boolean;
  closeInfo?: () => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const {
    state,
    connected,
    available,
    active,
    current,
    player,
    title,
    tvPresentation,
    picture,
    artworkStage,
    osd,
    radio,
  } = usePlaying();
  const { audioReady, transportReady, pausable, canTogglePaused, seekable } =
    playbackCapabilities(state, connected);
  const controls = playbackControls(state);
  const showPicture = useCallback(
    (element: HTMLDivElement | null) =>
      picture ? renderInto(element) : undefined,
    [picture]
  );
  const shownAtTouch = useRef(shown);
  const seeks = transportReady && seekable;
  return (
    <Picture
      ref={showPicture}
      data-player-surface
      aria-label={title ? `Player: ${title}` : "Player"}
      className="player-video absolute inset-0"
      signClassName="bg-(--player-surface) text-base text-white"
      keys={tvPresentation ? (osd ? "remote" : "letters") : "keyboard"}
      canPause={canTogglePaused}
      canSeek={seeks}
      canSetVolume={available && audioReady}
      canSetSpeed={
        !tvPresentation &&
        !panel &&
        seeks &&
        controls.speed &&
        !current?.endless &&
        !radio
      }
      canShowSubtitles={
        transportReady &&
        controls.programme &&
        !!player?.tracks?.some((track) => track.kind === "subtitle")
      }
      clickPauses={!artworkStage && active && transportReady && pausable}
      isTouchable={!tvPresentation && !panel && osd}
      onPointerDown={() => void (shownAtTouch.current = shown)}
      onTap={() => {
        if (closeInfo) closeInfo();
        else if (shownAtTouch.current && autoHide) hide();
        else wake();
      }}
      onPress={closeInfo ?? (panel ? ignore : undefined)}
      onFullscreen={
        fullscreen.supported ? () => void fullscreen.toggle() : undefined
      }
    />
  );
}
