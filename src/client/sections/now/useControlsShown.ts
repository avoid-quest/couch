import { useControlsShown as useShown } from "@avoid.quest/ui/video";
import type { RefObject } from "react";

import { isInNotice } from "@/toasts";

const opened =
  ':is([data-slot="popover-content"], [data-slot="sheet-content"], [data-slot="dropdown-menu-content"])[data-open]';

export function useControlsShown({
  root,
  surface,
  tvPresentation,
  peeks,
  hides,
  held,
  covered,
}: {
  root: RefObject<HTMLElement | null>;
  surface: () => HTMLElement | null | undefined;
  tvPresentation: boolean;
  peeks: boolean;
  hides: boolean;
  held: boolean;
  covered: boolean;
}) {
  return useShown({
    peeks,
    canHide: hides,
    isHeld: held,
    isCovered: covered,
    staysShown: () =>
      !!document.querySelector(opened) ||
      (!tvPresentation &&
        !!root.current?.querySelector(
          ":focus-visible:not([data-player-surface])"
        )) ||
      isInNotice(document.activeElement),
    onHide: (isIdle) => {
      const at = document.activeElement;
      if (
        isIdle
          ? at?.closest("[data-player-band], [data-player-top]")
          : root.current?.contains(at)
      )
        surface()?.focus({ preventScroll: true });
    },
  });
}
