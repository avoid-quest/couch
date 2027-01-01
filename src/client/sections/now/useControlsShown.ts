import type { RefObject } from "react";
import { useControlsShown as useShown } from "@avoid.quest/ui/video";
import { isInNotice } from "@/toasts";

const opened =
  ':is([data-slot="popover-content"], [data-slot="sheet-content"], [data-slot="dropdown-menu-content"])[data-open]';

/**
 * The bands over a picture hide once nobody touches anything for 4 s. `hides` says whether they do now, `held` keeps them
 * while a panel is open, and `covered` keeps them away under Info over the picture. With `peeks` (a TV, whose keys act on
 * its picture) they come without the controls, until somebody asks for these.
 */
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
    // The controls stay up on the line's button, which Back returns to them, or while one of their Popovers, Sheets or menus
    // is open (Volume, Devices, Stop), as YouTube's stay up under an open menu; off the TV also while the keyboard is in
    // them. On the TV they hide wherever focus is.
    staysShown: () =>
      !!document.querySelector(opened) ||
      (!tvPresentation &&
        !!root.current?.querySelector(":focus-visible:not([data-player-surface])")) ||
      isInNotice(document.activeElement),
    // Hidden bands are inert; their focus goes to the picture rather than to the page.
    onHide: (isIdle) => {
      const at = document.activeElement;
      if (
        isIdle ? at?.closest("[data-player-band], [data-player-top]") : root.current?.contains(at)
      )
        surface()?.focus({ preventScroll: true });
    },
  });
}
