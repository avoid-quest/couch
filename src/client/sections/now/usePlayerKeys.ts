import { useEffect } from "react";
import { flushSync } from "react-dom";
import { openLayer } from "@/navigation";
import { isInNotice } from "@/toasts";
import { useShell } from "@/sections/shell/shell-context";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import type { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlaying } from "./usePlaying";

/** The keys the page itself answers: Back in its order, a TV's first key, and any key that shows the controls. */
export function usePlayerKeys({
  root,
  surface,
  firstTransport,
  shown,
  hide,
  wake,
  autoHide,
  panel,
  closePanel,
  queueOpen,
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
  hide: () => void;
  wake: () => void;
  autoHide: boolean;
  panel: boolean;
  closePanel: () => void;
  queueOpen: boolean;
  closeQueue: () => void;
  info: boolean;
  infoOverPicture: boolean;
  closeInfo: () => void;
  fullscreen: ReturnType<typeof usePlayerFullscreen>;
}) {
  const shell = useShell();
  const { state, connected, run, tvPresentation, player } = usePlaying();
  const { transportReady, pausable } = playbackCapabilities(state, connected);
  const playing = player?.status === "playing";
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" || (tvPresentation && event.key === "BrowserBack")) {
        // Let an active timeline edit cancel before Back hides or leaves the player.
        if (
          event.target instanceof Element &&
          event.target.closest("[data-playback-seek][data-seeking]")
        )
          return;
        if (document.querySelector(openLayer)) return;
        // Back on the line's button only leaves it (navigation.ts).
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
        root.current?.contains(document.activeElement) || document.activeElement === document.body;
      // A TV's first key on the picture brings the controls back on Pause, even before their initial timeout.
      if (
        tvPresentation &&
        !panel &&
        !infoOverPicture &&
        (!shown || document.activeElement === surface()) &&
        inPlayer &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", " ", "Tab"].includes(event.key)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        wake();
        requestAnimationFrame(() =>
          (
            root.current?.querySelector<HTMLElement>("button[data-play-button]:not(:disabled)") ??
            firstTransport()
          )?.focus(),
        );
        return;
      }
      if (
        tvPresentation &&
        !panel &&
        event.key === " " &&
        inPlayer &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest('button, a, input, select, textarea, [role="slider"]')
        ) &&
        transportReady &&
        pausable &&
        player?.playbackId
      ) {
        event.preventDefault();
        void run({ type: "pause", playbackId: player.playbackId, paused: playing });
      }
      // Any other key shows the controls for a while and leaves focus where it is. Hidden bands are inert, so Tab off
      // the TV shows them before the browser moves focus, and enters them in their order.
      if (inPlayer) {
        if (event.key === "Tab" && !shown) flushSync(wake);
        else wake();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    tvPresentation,
    shown,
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
  ]);
}
