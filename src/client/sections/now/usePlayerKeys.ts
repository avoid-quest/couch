import { usePictureKey } from "@avoid.quest/ui/video";
import { useEffect } from "react";
import { flushSync } from "react-dom";

import { playbackCapabilities } from "@/components/PlaybackTransport";
import { openLayer } from "@/navigation";
import { useShell } from "@/sections/shell/shell-context";
import { isInNotice } from "@/toasts";

import { hasUpNext } from "./UpNextButton";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";

export const wayOnButton = "[data-player-status] button:not(:disabled)";

const dragged =
  ':is([data-slot="slider"], [data-slot="slider-control"], [data-slot="seek-bar"])[data-dragging]';
const pressable = 'button, a, input, select, textarea, [role="slider"]';
const bandButton =
  '[data-player-band] button:not(:disabled, [aria-label="Stop"])';

type Parts = {
  root: { current: HTMLElement | null };
  surface: () => HTMLElement | null | undefined;
  firstTransport: () => HTMLElement | null | undefined;
  shown: boolean;
  hide: () => void;
  wake: (controls?: boolean) => void;
  panel: boolean;
  closePanel: () => void;
  queueOpen: boolean;
  openQueue: () => void;
  closeQueue: () => void;
  info: boolean;
  infoOverPicture: boolean;
  closeInfo: () => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
};
type Player = Parts &
  ReturnType<typeof usePlaying> & {
    can: ReturnType<typeof playbackCapabilities>;
    leavePlayer: () => void;
    pressOnPicture: ReturnType<typeof usePictureKey>;
  };

const isOk = ({ key }: KeyboardEvent) => key === "Enter" || key === " ";
const isArrow = ({ key }: KeyboardEvent) => key.startsWith("Arrow");
const isIn = (target: EventTarget | null, selector: string) =>
  target instanceof Element && !!target.closest(selector);
const keep = (event: KeyboardEvent) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

function leave(event: KeyboardEvent, player: Player) {
  const { tvPresentation, fullscreen } = player;
  const isBack = tvPresentation && event.key === "BrowserBack";
  if (event.key !== "Escape" && !isBack) return false;
  const isTaken =
    isIn(event.target, dragged) ||
    !!document.querySelector(openLayer) ||
    isInNotice(event.target);
  if (isTaken) return true;
  keep(event);
  if (player.panel) player.closePanel();
  else if (player.queueOpen) player.closeQueue();
  else if (player.info) player.closeInfo();
  else if (tvPresentation && player.shown) player.hide();
  else if (!tvPresentation && fullscreen.supported && fullscreen.fullscreen)
    void fullscreen.toggle();
  else player.leavePlayer();
  return true;
}

function focusControls(
  event: KeyboardEvent,
  { root, firstTransport, wake }: Player,
  others: string
) {
  keep(event);
  wake(true);
  requestAnimationFrame(() =>
    (
      firstTransport() ?? root.current?.querySelector<HTMLElement>(others)
    )?.focus()
  );
}

function isOnPicture({ key }: KeyboardEvent, { surface }: Player) {
  const at = document.activeElement;
  const isVertical = key === "ArrowUp" || key === "ArrowDown";
  return (
    at === surface() ||
    at === document.body ||
    (isVertical && isIn(at, "[data-player-status]"))
  );
}

function pressPicture(event: KeyboardEvent, player: Player) {
  const { root, surface, can, pressOnPicture } = player;
  const acts =
    can.transportReady && (isOk(event) ? can.canTogglePaused : can.seekable);
  if (event.target === surface() && acts) return;
  keep(event);
  if (acts) pressOnPicture(event.key);
  const wayOn = acts
    ? null
    : root.current?.querySelector<HTMLElement>(wayOnButton);
  (wayOn ?? surface())?.focus({ preventScroll: true });
}

function steerPicture(event: KeyboardEvent, player: Player) {
  const { tvPresentation, osd, panel, queueOpen, infoOverPicture } = player;
  const isCovered = panel || queueOpen || infoOverPicture;
  if (!tvPresentation || !osd || isCovered || !isOnPicture(event, player))
    return false;
  const isSideways = event.key === "ArrowLeft" || event.key === "ArrowRight";
  if (event.key === "ArrowDown" && hasUpNext(player.state)) {
    keep(event);
    player.openQueue();
  } else if (
    event.key === "Tab" ||
    (isArrow(event) && !isSideways) ||
    (isOk(event) && !player.can.programme)
  )
    focusControls(event, player, bandButton);
  else {
    player.wake(false);
    if (isSideways || isOk(event)) pressPicture(event, player);
  }
  return true;
}

const isInPlayer = ({ root }: Player) =>
  !!root.current?.contains(document.activeElement) ||
  document.activeElement === document.body;

function bringControls(event: KeyboardEvent, player: Player) {
  const { tvPresentation, osd, panel, infoOverPicture, shown, surface } =
    player;
  const isHidden = !shown || document.activeElement === surface();
  const isStep = isOk(event) || isArrow(event) || event.key === "Tab";
  const isCovered = panel || infoOverPicture;
  if (!tvPresentation || osd || isCovered || !isHidden || !isStep) return false;
  if (!isInPlayer(player)) return false;
  focusControls(event, player, isOk(event) ? wayOnButton : bandButton);
  return true;
}

function pauseBySpace(
  event: KeyboardEvent,
  { tvPresentation, panel, can, player, run }: Player
) {
  if (!tvPresentation || panel || event.key !== " ") return;
  if (isIn(event.target, pressable) || !can.transportReady || !can.pausable)
    return;
  if (!player?.playbackId) return;
  event.preventDefault();
  void run({
    type: "pause",
    playbackId: player.playbackId,
    paused: player.status === "playing",
  });
}

export function usePlayerKeys(parts: Parts) {
  const { leavePlayer } = useShell();
  const pressOnPicture = usePictureKey();
  const playing = usePlaying();
  const can = playbackCapabilities(playing.state, playing.connected);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Keys reach the player as events on the window, after the shell has had them: the handler goes on again behind the shell's with each draw.
  useEffect(() => {
    const player = { ...parts, ...playing, can, leavePlayer, pressOnPicture };
    const onKey = (event: KeyboardEvent) => {
      const { defaultPrevented, altKey, ctrlKey, metaKey } = event;
      if (defaultPrevented || altKey || ctrlKey || metaKey) return;
      if (
        leave(event, player) ||
        steerPicture(event, player) ||
        bringControls(event, player) ||
        !isInPlayer(player)
      )
        return;
      pauseBySpace(event, player);
      if (event.key === "Tab" && !player.shown) flushSync(() => player.wake());
      else player.wake();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
}
