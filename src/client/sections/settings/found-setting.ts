import { useLocation } from "@tanstack/react-router";
import { useEffect, type RefObject } from "react";

import { isTouch } from "@/session/presentation";

const settlesWithin = 3_000;

export function useFoundSetting(content: RefObject<HTMLElement | null>) {
  const { setting, __TSR_key: visit } = useLocation({
    select: ({ state }) => state,
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The page scrolls to the setting somebody looked for, and lights it.
  useEffect(() => {
    const page = content.current;
    if (!setting || !page) return;
    let isFound = false;
    const show = () => {
      const row = page.querySelector<HTMLElement>(
        `[data-setting="${CSS.escape(setting.label)}"]`
      );
      if (!row) return;
      const isTall = row.offsetHeight > innerHeight / 2;
      row.scrollIntoView({ block: isTall ? "start" : "center" });
      if (isFound) return;
      isFound = true;
      const lit = row.matches('[data-slot="field-set"]')
        ? (row.querySelector<HTMLElement>('[data-slot="field"]') ?? row)
        : row;
      const control = lit.matches("a")
        ? lit
        : lit.querySelector<HTMLElement>("button, a[href], input");
      if (!isTouch() || !control?.matches("input"))
        control?.focus({ preventScroll: true });
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const light = "var(--secondary-hover)";
      lit.animate(
        [
          { background: light, boxShadow: `0 0 0 0.5rem ${light}` },
          { background: "transparent", boxShadow: "0 0 0 0.5rem transparent" },
        ],
        { duration: 1_500, easing: "ease-in" }
      );
    };
    const grows = new ResizeObserver(show);
    const inputs = ["keydown", "pointerdown", "wheel"];
    const stop = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      grows.disconnect();
      for (const input of inputs) window.removeEventListener(input, stop, true);
    };
    const timer = setTimeout(stop, settlesWithin);
    for (const input of inputs) window.addEventListener(input, stop, true);
    const frame = requestAnimationFrame(() => {
      show();
      if (!isFound) page.querySelector("h1")?.focus();
      grows.observe(page);
    });
    return stop;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Who looks for the same setting twice finds it twice.
  }, [content, setting, visit]);
}
