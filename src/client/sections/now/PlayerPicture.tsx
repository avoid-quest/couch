import { useCallback, useRef, type KeyboardEvent } from "react";
import { Container, Hotkey, useHotkey, useMedia } from "@videojs/react";
import { muted, playbackCapabilities } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { CouchMedia } from "@/session/couch-media";
import { renderInto } from "@/session/parts";
import { playbackControls } from "@/session/playback-controls";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import { PlayerSigns } from "./PlayerSigns";
import { pressOnPicture } from "./picture-keys";
import { useHoldSpeed } from "./useHoldSpeed";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";
import { useTouchTaps } from "./useTouchTaps";

// The keys that seek by a step, which can be held.
const seekSteps = ["ArrowLeft", "ArrowRight", "j", "l"];

/** The picture and what a finger, a pointer and the keys do on it. Beside artwork it is an empty ground that only takes focus. */
export function PlayerPicture({
  surface,
  shown,
  autoHide,
  hide,
  wake,
  panel,
  queueOpen,
  closeQueue,
  closeInfo,
  fullscreen,
}: {
  surface: () => HTMLElement | null | undefined;
  shown: boolean;
  autoHide: boolean;
  hide: () => void;
  wake: () => void;
  panel: boolean;
  queueOpen: boolean;
  closeQueue: () => void;
  /** While Info covers the picture, a press beside it only closes it. */
  closeInfo?: () => void;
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
  const playerKeys = !live;
  // A TV has no other keys: its arrows and OK act on what fills the screen, beside artwork they move between controls.
  const remoteKeys = playerKeys && tvPresentation && osd;
  const arrowKeys = playerKeys && !tvPresentation;
  const seekKeys = playerKeys && transportReady && seekable;
  const volumeKeys = playerKeys && available && audioReady;
  const hasSubtitles =
    playerKeys &&
    transportReady &&
    playbackControls(state).programme &&
    !!player?.tracks?.some((track) => track.kind === "subtitle");
  const touchGestures = gesturesEnabled && osd && (fullscreen.fullscreen || !fullscreen.supported);
  // A press beside what is open only closes it.
  const layerAtPress = useRef(false);
  const shownAtTouch = useRef(shown);
  // The last press's pointer: a tap shows or hides the controls, a click plays or pauses.
  const pointer = useRef<string | null>(null);
  // What the picture's last click asked for, so a double-click's second click can undo it.
  const clicked = useRef(false);
  const media = useMedia();
  const gatherSeeks = ({ key }: KeyboardEvent) => {
    if (seekSteps.includes(key) && media instanceof CouchMedia) media.seekKey();
  };
  const touchTaps = useTouchTaps(
    () => {
      if (closeInfo) closeInfo();
      else if (queueOpen) closeQueue();
      else if (shownAtTouch.current && autoHide) hide();
      else wake();
    },
    touchGestures && seekKeys ? (side) => pressOnPicture(side === "left" ? "j" : "l") : undefined,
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
    onTap: () => pressOnPicture("k"),
    // Returning focus to a control cancels the press.
    onPress: () => surface()?.focus({ preventScroll: true }),
  });
  const { press } = hold;
  useCouchHotkeys([
    {
      hotkey: "Space",
      enabled: arrowKeys && canTogglePaused,
      backgroundOnly: true,
      action: () => {
        if (hold.canHold) hold.begin();
        else pressOnPicture("k");
      },
    },
  ]);
  // Video.js's own turns the sound up at volume 0. Couch's Mute leaves the volume as it is.
  useHotkey({
    keys: "m",
    action: "mute",
    repeatable: false,
    disabled: !volumeKeys,
    onActivate: () => void run({ type: "mute", muted: !muted(state) }),
  });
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
      onKeyDownCapture={gatherSeeks}
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
        layerAtPress.current = queueOpen || panel;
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
        if (closeInfo) return closeInfo();
        if (layerAtPress.current) return;
        // Beside artwork there is no picture to press: a film may play on another device or in mpv's own window.
        if (artworkStage || !active || !playbackId || !transportReady || !pausable) return;
        // A double-click's second click undoes its first, so the double-click only toggles fullscreen.
        clicked.current = event.detail % 2 ? underway : !clicked.current;
        void run({ type: "pause", playbackId, paused: clicked.current });
      }}
      onDoubleClick={() => {
        if (pointer.current !== "touch" && fullscreen.supported && !layerAtPress.current)
          void fullscreen.toggle();
      }}
    >
      {/* Every key goes through Video.js, which shows what it did; KeyboardShortcuts lists them. */}
      <Hotkey keys="k" action="togglePaused" disabled={!playerKeys || !canTogglePaused} />
      <Hotkey keys="j" action="seekStep" value={-10} disabled={!seekKeys} />
      <Hotkey keys="l" action="seekStep" value={10} disabled={!seekKeys} />
      <Hotkey keys="0-9" action="seekToPercent" disabled={!seekKeys} />
      <Hotkey keys="c" action="toggleSubtitles" disabled={!hasSubtitles} />
      <Hotkey keys="ArrowLeft" action="seekStep" value={-5} disabled={!seekKeys || !arrowKeys} />
      <Hotkey keys="ArrowRight" action="seekStep" value={5} disabled={!seekKeys || !arrowKeys} />
      <Hotkey keys="ArrowUp" action="volumeStep" disabled={!volumeKeys || !arrowKeys} />
      <Hotkey keys="ArrowDown" action="volumeStep" disabled={!volumeKeys || !arrowKeys} />
      <Hotkey keys="ArrowLeft" action="seekStep" value={-10} disabled={!seekKeys || !remoteKeys} />
      <Hotkey keys="ArrowRight" action="seekStep" value={10} disabled={!seekKeys || !remoteKeys} />
      <Hotkey keys="Enter" action="togglePaused" disabled={!canTogglePaused || !remoteKeys} />
      <Hotkey keys="Space" action="togglePaused" disabled={!canTogglePaused || !remoteKeys} />
      <Hotkey keys="<" action="speedDown" disabled={!speed} />
      <Hotkey keys=">" action="speedUp" disabled={!speed} />
      <PlayerSigns />
      {hold.isFast && player?.speed === 2 && (
        <span
          role="status"
          className="pointer-events-none absolute top-1/4 left-1/2 z-10 -translate-x-1/2 rounded-full bg-(--player-surface) px-3 py-1 text-sm font-medium text-white"
        >
          2×
        </span>
      )}
    </Container>
  );
}
