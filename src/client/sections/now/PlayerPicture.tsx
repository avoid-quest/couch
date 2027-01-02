import { PlayerPicture as Picture } from "@avoid.quest/ui/video";
import { useCallback, useRef } from "react";

import { playbackCapabilities } from "@/components/PlaybackTransport";
import { ignore } from "@/ignore";
import { renderInto } from "@/session/parts";
import { playbackControls } from "@/session/playback-controls";

import { hasSubtitles, isEndless } from "./player-presentation";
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
  const isBare = !tvPresentation && !panel;
  return (
    <Picture
      ref={showPicture}
      data-player-surface
      aria-label={title ? `Player: ${title}` : "Player"}
      className="absolute inset-0"
      // oxlint-disable-next-line shadcn/no-restyle -- A sign over the picture has the ground of everything else there.
      signClassName="bg-(--player-surface) text-on-media"
      keys={tvPresentation ? (osd ? "remote" : "letters") : "keyboard"}
      canPause={canTogglePaused}
      canSeek={seeks}
      canSetVolume={available && audioReady}
      canSetSpeed={isBare && seeks && controls.speed && !isEndless(current)}
      canShowSubtitles={
        transportReady && controls.programme && hasSubtitles(player?.tracks)
      }
      clickPauses={!artworkStage && active && transportReady && pausable}
      isTouchable={isBare && osd}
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
