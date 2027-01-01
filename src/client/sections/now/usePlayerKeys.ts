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

export function usePlayerKeys({
  root,
  surface,
  firstTransport,
  shown,
  peek,
  hide,
  wake,
  autoHide,
  panel,
  closePanel,
  queueOpen,
  openQueue,
  closeQueue,
  info,
  infoOverPicture,
  closeInfo,
  fullscreen,
}: {
  root: { current: HTMLElement | null };
  surface: () => HTMLElement | null | undefined;
  firstTransport: () => HTMLElement | null | undefined;
  shown: boolean;
  peek: boolean;
  hide: () => void;
  wake: (controls?: boolean) => void;
  autoHide: boolean;
  panel: boolean;
  closePanel: () => void;
  queueOpen: boolean;
  openQueue: () => void;
  closeQueue: () => void;
  info: boolean;
  infoOverPicture: boolean;
  closeInfo: () => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const shell = useShell();
  const pressOnPicture = usePictureKey();
  const { state, connected, run, tvPresentation, player, osd } = usePlaying();
  const { transportReady, pausable, seekable, canTogglePaused, programme } =
    playbackCapabilities(state, connected);
  const canQueue = hasUpNext(state);
  const playing = player?.status === "playing";
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      if (
        event.key === "Escape" ||
        (tvPresentation && event.key === "BrowserBack")
      ) {
        if (
          event.target instanceof Element &&
          event.target.closest(
            ':is([data-slot="slider"], [data-slot="slider-control"], [data-slot="seek-bar"])[data-dragging]'
          )
        )
          return;
        if (document.querySelector(openLayer)) return;
        if (isInNotice(event.target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (panel) closePanel();
        else if (queueOpen) closeQueue();
        else if (info) closeInfo();
        else if (tvPresentation && shown) hide();
        else if (
          !tvPresentation &&
          event.key === "Escape" &&
          fullscreen.supported &&
          fullscreen.fullscreen
        )
          void fullscreen.toggle();
        else shell.leavePlayer();
        return;
      }
      const inPlayer =
        root.current?.contains(document.activeElement) ||
        document.activeElement === document.body;
      const isOk = event.key === "Enter" || event.key === " ";
      const toControls = (
        others = '[data-player-band] button:not(:disabled, [aria-label="Stop"])'
      ) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        wake(true);
        requestAnimationFrame(() =>
          (
            firstTransport() ?? root.current?.querySelector<HTMLElement>(others)
          )?.focus()
        );
      };
      const at = document.activeElement;
      const onPicture =
        at === surface() ||
        at === document.body ||
        (["ArrowUp", "ArrowDown"].includes(event.key) &&
          !!at?.closest("[data-player-status]"));
      if (
        tvPresentation &&
        osd &&
        !panel &&
        !queueOpen &&
        !infoOverPicture &&
        onPicture
      ) {
        const isSeek = event.key === "ArrowLeft" || event.key === "ArrowRight";
        if (event.key === "ArrowDown" && canQueue) {
          event.preventDefault();
          event.stopImmediatePropagation();
          openQueue();
          return;
        }
        if (
          ["ArrowUp", "ArrowDown", "Tab"].includes(event.key) ||
          (isOk && !programme)
        ) {
          toControls();
          return;
        }
        wake(false);
        if (!isSeek && !isOk) return;
        const acts = transportReady && (isOk ? canTogglePaused : seekable);
        if (event.target === surface() && acts) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (acts) pressOnPicture(event.key);
        const wayOn = acts
          ? null
          : root.current?.querySelector<HTMLElement>(wayOnButton);
        (wayOn ?? surface())?.focus({ preventScroll: true });
        return;
      }
      if (
        tvPresentation &&
        !panel &&
        !infoOverPicture &&
        !osd &&
        (!shown || document.activeElement === surface()) &&
        inPlayer &&
        (isOk ||
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(
            event.key
          ))
      ) {
        toControls(isOk ? wayOnButton : undefined);
        return;
      }
      if (
        tvPresentation &&
        !panel &&
        event.key === " " &&
        inPlayer &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest(
            'button, a, input, select, textarea, [role="slider"]'
          )
        ) &&
        transportReady &&
        pausable &&
        player?.playbackId
      ) {
        event.preventDefault();
        void run({
          type: "pause",
          playbackId: player.playbackId,
          paused: playing,
        });
      }
      if (inPlayer) {
        if (event.key === "Tab" && !shown) flushSync(() => wake());
        else wake();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    tvPresentation,
    osd,
    shown,
    peek,
    canQueue,
    seekable,
    canTogglePaused,
    programme,
    panel,
    queueOpen,
    info,
    infoOverPicture,
    closeQueue,
    playing,
    autoHide,
    transportReady,
    pausable,
    player?.playbackId,
    run,
    shell.leavePlayer,
    fullscreen,
    pressOnPicture,
  ]);
}
