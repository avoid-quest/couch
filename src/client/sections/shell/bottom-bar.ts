import type { AnyRouter } from "@tanstack/react-router";
import { useLayoutEffect, type RefObject } from "react";

import { focusPageControl } from "@/navigation";

const bars = new Map<HTMLElement, number>();
function publishBars() {
  const height = Math.max(0, ...bars.values());
  if (height)
    document.documentElement.style.setProperty("--bottom-bar", `${height}px`);
  else document.documentElement.style.removeProperty("--bottom-bar");
}

export function useBottomBar(
  ref: RefObject<HTMLElement | null>,
  shown: boolean
) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The page leaves as much room at its foot as the bar takes.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !shown) return;
    const measure = () => {
      bars.set(element, element.offsetHeight);
      publishBars();
    };
    const observer = new ResizeObserver(([entry]) => {
      bars.set(
        element,
        Math.round(entry?.borderBoxSize[0]?.blockSize ?? element.offsetHeight)
      );
      publishBars();
    });
    observer.observe(element, { box: "border-box" });
    measure();
    return () => {
      observer.disconnect();
      bars.delete(element);
      publishBars();
    };
  }, [ref, shown]);
}

function recoverPageFocus(page: HTMLElement, router: AnyRouter) {
  let provisional: Element | null = document.body;
  let restoring = false;
  const restore = () => {
    if (
      !page.isConnected ||
      (document.activeElement !== document.body &&
        document.activeElement !== provisional)
    ) {
      stop();
      return;
    }
    restoring = true;
    focusPageControl(page);
    provisional = document.activeElement;
    restoring = false;
    if (provisional?.matches("[data-page-first]")) stop();
  };
  const observer = new MutationObserver(restore);
  const chosen = () => {
    if (!restoring) stop();
  };
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    unsubscribe();
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("focusin", chosen, true);
  };
  const timer = setTimeout(stop, 15_000);
  const unsubscribe = router.subscribe("onBeforeNavigate", stop);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled", "inert"],
  });
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("focusin", chosen, true);
  restore();
}

export function returnLostFocus(router: AnyRouter) {
  const page = document.querySelector<HTMLElement>("[data-page]");
  const location = router.state.location;
  queueMicrotask(() => {
    if (
      page?.isConnected &&
      !page.matches('[data-page="Now"]') &&
      router.state.location === location &&
      document.activeElement === document.body
    )
      recoverPageFocus(page, router);
  });
}
