import { useEffect } from "react";

export function useIdleCursor(enabled: boolean, idleMs = 4_000) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer hides the pointer that rests.
  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      clearTimeout(timer);
      root.toggleAttribute("data-cursor-hidden", false);
      timer = setTimeout(
        () => root.toggleAttribute("data-cursor-hidden", true),
        idleMs
      );
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      clearTimeout(timer);
      root.toggleAttribute("data-cursor-hidden", false);
    };
  }, [enabled, idleMs]);
}
