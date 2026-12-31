import { useEffect, type RefObject } from "react";
import { useLocation } from "@tanstack/react-router";
import { isTouch } from "@/session/presentation";

// While a page still loads, its rows move. Core answers what they ask well within this.
const settlesWithin = 3_000;

/** Brings the row that the search led to into view, lights it up for a moment and puts the focus on it. */
export function useFoundSetting(content: RefObject<HTMLElement | null>) {
  const { setting, __TSR_key: visit } = useLocation({ select: ({ state }) => state });
  useEffect(() => {
    const page = content.current;
    if (!setting || !page) return;
    let isFound = false;
    const show = () => {
      const row = page.querySelector<HTMLElement>(`[data-setting="${CSS.escape(setting.label)}"]`);
      if (!row) return;
      const isTall = row.offsetHeight > innerHeight / 2;
      row.scrollIntoView({ block: isTall ? "start" : "center" });
      if (isFound) return;
      isFound = true;
      // Of a section with a title, its first row.
      const lit = row.matches("fieldset")
        ? (row.querySelector<HTMLElement>('[data-slot="field"]') ?? row)
        : row;
      const control = lit.matches("a")
        ? lit
        : lit.querySelector<HTMLElement>("button, a[href], input");
      // A finger that only looks for a setting doesn't want the keyboard over it.
      if (!isTouch() || !control?.matches("input")) control?.focus({ preventScroll: true });
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const light = "var(--secondary-hover)";
      lit.animate(
        [
          { background: light, boxShadow: `0 0 0 0.5rem ${light}` },
          { background: "transparent", boxShadow: "0 0 0 0.5rem transparent" },
        ],
        { duration: 1_500, easing: "ease-in" },
      );
    };
    // What loads, and Advanced as it unfolds, moves the row.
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
    // After the page's own scroll.
    const frame = requestAnimationFrame(() => {
      show();
      if (!isFound) page.querySelector("h1")?.focus();
      grows.observe(page);
    });
    return stop;
  }, [visit]);
}
