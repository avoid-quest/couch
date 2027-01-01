import { useCallback, useRef } from "react";
import { PlayerPicture as Picture } from "@avoid.quest/ui/video";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { renderInto } from "@/session/parts";
import { playbackControls } from "@/session/playback-controls";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";

/** Beside artwork it is an empty ground that only takes focus. */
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
  /** Options is open: a press beside it only closes it. */
  panel: boolean;
  /** While Info covers the picture, a press beside it only closes it. */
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
  const { audioReady, transportReady, pausable, canTogglePaused, seekable } = playbackCapabilities(
    state,
    connected,
  );
  const controls = playbackControls(state);
  const showPicture = useCallback(
    (element: HTMLDivElement | null) => (picture ? renderInto(element) : undefined),
    [picture],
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
        !tvPresentation && !panel && seeks && controls.speed && !current?.endless && !radio
      }
      canShowSubtitles={
        transportReady &&
        controls.programme &&
        !!player?.tracks?.some((track) => track.kind === "subtitle")
      }
      // Beside artwork there is no picture to press: a film may play on another device or in mpv's own window.
      clickPauses={!artworkStage && active && transportReady && pausable}
      isTouchable={!tvPresentation && !panel && osd}
      onPointerDown={() => void (shownAtTouch.current = shown)}
      onTap={() => {
        if (closeInfo) closeInfo();
        else if (shownAtTouch.current && autoHide) hide();
        else wake();
      }}
      onPress={closeInfo ?? (panel ? () => {} : undefined)}
      onFullscreen={fullscreen.supported ? () => void fullscreen.toggle() : undefined}
    />
  );
}
