import { useCallback, useEffect, useRef, useState } from "react";
import { Container, DEFAULT_SEEK_STEP, Hotkey } from "@videojs/react";
import { useCouchPlayer } from "@/components/CouchPlayer";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { renderInto } from "@/session/parts";
import { playbackControls } from "@/session/playback-controls";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import { useHoldSpeed } from "./useHoldSpeed";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";
import { useTouchTaps, type TapSide } from "./useTouchTaps";

const feedback =
  "pointer-events-none absolute z-10 rounded-full bg-black/70 px-3 py-1 text-sm font-medium text-white tabular-nums";

/** The picture and what a finger, a pointer and the keys do on it. Beside artwork it is an empty ground that only takes focus. */
export function PlayerPicture({
  surface,
  shown,
  autoHide,
  hide,
  wake,
  panel,
  queueOpen,
  queueBeside,
  closeQueue,
  fullscreen,
}: {
  surface: () => HTMLElement | null | undefined;
  shown: boolean;
  autoHide: boolean;
  hide: () => void;
  wake: () => void;
  panel: boolean;
  queueOpen: boolean;
  queueBeside: boolean;
  closeQueue: () => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const {
    state,
    connected,
    run,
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
    live,
  } = usePlaying();
  const {
    audioReady,
    transportReady,
    pausable,
    playing: underway,
    canTogglePaused,
    seekable,
  } = playbackCapabilities(state, connected);
  const showPicture = useCallback(
    (element: HTMLDivElement | null) => (picture ? renderInto(element) : undefined),
    [picture],
  );
  // iPhone Safari fills the window with the Player but has no document fullscreen.
  const gesturesEnabled = !tvPresentation && !queueOpen && !panel;
  const playerKeys = !tvPresentation && !live;
  const seekKeys = playerKeys && transportReady && seekable;
  const volumeKeys = playerKeys && available && audioReady;
  const touchGestures = gesturesEnabled && osd && (fullscreen.fullscreen || !fullscreen.supported);
  const dismissQueue = queueOpen && (osd || queueBeside);
  const shownAtTouch = useRef(shown);
  // The last press's pointer: a tap shows or hides the controls, a click plays or pauses.
  const pointer = useRef<string | null>(null);
  // What the picture's last click asked for, so a double-click's second click can undo it.
  const clicked = useRef(false);
  const transport = useCouchPlayer();
  const [seekShown, setSeekShown] = useState<{ side: TapSide; seconds: number } | null>(null);
  const seekShownTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(seekShownTimer.current), []);
  const seekByTap = (side: TapSide) => {
    const step = side === "left" ? -DEFAULT_SEEK_STEP : DEFAULT_SEEK_STEP;
    void transport.state.seek(transport.state.currentTime + step);
    setSeekShown((last) => ({
      side,
      seconds: (last?.side === side ? last.seconds : 0) + DEFAULT_SEEK_STEP,
    }));
    clearTimeout(seekShownTimer.current);
    // As long as Video.js's own indicators stay.
    seekShownTimer.current = setTimeout(() => setSeekShown(null), 800);
  };
  const touchTaps = useTouchTaps(
    () => {
      if (dismissQueue) closeQueue();
      else if (shownAtTouch.current && autoHide) hide();
      else wake();
    },
    touchGestures && transportReady && seekable ? seekByTap : undefined,
  );

  const speed =
    gesturesEnabled &&
    transportReady &&
    seekable &&
    playbackControls(state).speed &&
    !current?.endless &&
    !radio;
  const playbackId = player?.playbackId;
  const hold = useHoldSpeed({
    playbackId,
    enabled: speed && underway,
    touchGestures,
    run,
    // Returning focus to a control cancels the press.
    onPress: () => surface()?.focus({ preventScroll: true }),
  });
  const { press } = hold;
  useCouchHotkeys([
    {
      hotkey: "Space",
      enabled: playerKeys && canTogglePaused,
      backgroundOnly: true,
      action: () => {
        if (hold.canHold) hold.begin();
        else if (transport.state.paused) void transport.state.play();
        else transport.state.pause();
      },
    },
  ]);
  return (
    <Container
      ref={showPicture}
      data-player-surface
      tabIndex={-1}
      role="group"
      aria-label={title ? `Player: ${title}` : "Player"}
      className={cn(
        "player-video absolute inset-0 outline-none",
        touchGestures && "touch-manipulation select-none [-webkit-touch-callout:none]",
      )}
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
        if (event.pointerType !== "touch") return;
        shownAtTouch.current = shown;
        touchTaps.down(event);
        if (!event.isPrimary) press.current?.end();
        else if (touchGestures) hold.begin({ x: event.clientX, y: event.clientY });
      }}
      onPointerMove={(event) => {
        if (event.pointerType !== "touch") return;
        touchTaps.move(event);
        const origin = press.current?.touch;
        // As on row menus, allow a resting finger to move slightly.
        if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10)
          press.current?.end();
      }}
      onPointerUp={(event) => {
        if (event.pointerType !== "touch") return;
        if (press.current?.touch) press.current.end();
        touchTaps.up(event);
      }}
      onPointerCancel={() => {
        touchTaps.cancel();
        if (press.current?.touch) press.current.end();
      }}
      onLostPointerCapture={() => {
        if (press.current?.touch) press.current.end();
      }}
      onContextMenu={(event) => {
        if (press.current?.touch) event.preventDefault();
      }}
      onBlur={() => press.current?.end()}
      onClick={(event) => {
        if (pointer.current === "touch") return;
        if (dismissQueue) {
          closeQueue();
          return;
        }
        // Beside artwork there is no picture to press: a film may play on another device or in mpv's own window.
        if (artworkStage || !active || !playbackId || !transportReady || !pausable) return;
        // A double-click's second click undoes its first, so the double-click only toggles fullscreen.
        clicked.current = event.detail % 2 ? underway : !clicked.current;
        void run({ type: "pause", playbackId, paused: clicked.current });
      }}
      onDoubleClick={() => {
        if (pointer.current !== "touch" && fullscreen.supported && !dismissQueue)
          void fullscreen.toggle();
      }}
    >
      <Hotkey keys="ArrowLeft" action="seekStep" value={-5} disabled={!seekKeys} />
      <Hotkey keys="ArrowRight" action="seekStep" value={5} disabled={!seekKeys} />
      <Hotkey keys="ArrowUp" action="volumeStep" disabled={!volumeKeys} />
      <Hotkey keys="ArrowDown" action="volumeStep" disabled={!volumeKeys} />
      <Hotkey keys="<" action="speedDown" disabled={!speed} />
      <Hotkey keys=">" action="speedUp" disabled={!speed} />
      {seekShown && (
        <span
          aria-hidden="true"
          className={cn(
            feedback,
            "top-1/2 -translate-1/2",
            seekShown.side === "left" ? "left-1/4" : "left-3/4",
          )}
        >
          {`${seekShown.side === "left" ? "−" : "+"}${seekShown.seconds}s`}
        </span>
      )}
      {hold.isFast && player?.speed === 2 && (
        <span role="status" className={cn(feedback, "top-1/4 left-1/2 -translate-x-1/2")}>
          2×
        </span>
      )}
    </Container>
  );
}
