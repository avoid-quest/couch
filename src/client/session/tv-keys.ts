import { useEffect, useEffectEvent } from "react";

import type { NavigationKey } from "../../shared/protocol";
import { applyTvNavigation } from "../navigation";
import { wakeTvRest } from "../tv-rest";
import { isTvPresentation } from "./presentation";

const tvPresentation = isTvPresentation();
const loadGamepad = () => import("../gamepad");
function dispatchTvRoute(key: "home" | "info") {
  const dispatch = (remaining: number) => {
    const portals =
      '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"]';
    const open = [...document.querySelectorAll<HTMLElement>(portals)].some(
      (element) =>
        !element.matches("[data-closed]") && element.getClientRects().length > 0
    );
    if (open && remaining > 0) {
      applyTvNavigation("back");
      requestAnimationFrame(() => dispatch(remaining - 1));
    } else window.dispatchEvent(new Event(`couch-${key}`));
  };
  dispatch(3);
}

export function handleNavigation(key: NavigationKey) {
  if (!tvPresentation || wakeTvRest()) return;
  document.documentElement.setAttribute("data-keyboard", "");
  if (key !== "home" && key !== "info") {
    requestAnimationFrame(() => applyTvNavigation(key));
    return;
  }
  dispatchTvRoute(key);
}

export function useGamepads() {
  const navigateByGamepad = useEffectEvent((key: NavigationKey) => {
    if (wakeTvRest()) return;
    document.documentElement.setAttribute("data-keyboard", "");
    applyTvNavigation(key, false);
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A TV listens to game controllers, also to one that is plugged in later.
  useEffect(() => {
    if (!isTvPresentation()) return;
    let stop: (() => void) | undefined;
    let isOver = false;
    const load = () =>
      void loadGamepad().then(
        ({ readGamepads }) => {
          if (!isOver) stop = readGamepads(navigateByGamepad);
        },
        () => {
          if (!isOver)
            window.addEventListener("gamepadconnected", load, { once: true });
        }
      );
    load();
    return () => {
      isOver = true;
      window.removeEventListener("gamepadconnected", load);
      stop?.();
    };
  }, []);
}
