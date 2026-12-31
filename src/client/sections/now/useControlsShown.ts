import { useEffect, useRef, useState, type RefObject } from "react";
import { isInNotice } from "@/toasts";

/**
 * The bands over a picture hide once nobody touches anything for 4 s. `hides` says whether they do now, `held` keeps them
 * while a panel is open, and `covered` keeps them away under Info over the picture.
 */
export function useControlsShown({
  root,
  surface,
  tvPresentation,
  hides,
  held,
  covered,
}: {
  root: RefObject<HTMLElement | null>;
  surface: () => HTMLElement | null | undefined;
  tvPresentation: boolean;
  hides: boolean;
  held: boolean;
  covered: boolean;
}) {
  const [shown, setShown] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The controls stay up on the line's button, which Back returns to them, or while one of their Popovers, Sheets or menus
  // is open (Volume, Devices, Stop), as YouTube's stay up under an open menu; off the TV also while the keyboard is in
  // them. On the TV they hide wherever focus is, and the next key brings them back on Pause.
  const idle = () => {
    const opened = document.querySelector(
      ':is([data-slot="popover-content"], [data-slot="sheet-content"], [data-slot="dropdown-menu-content"])[data-open]',
    );
    if (
      opened ||
      (!tvPresentation &&
        root.current?.querySelector(":focus-visible:not([data-player-surface])")) ||
      isInNotice(document.activeElement)
    )
      return;
    // Hidden bands are inert; their focus goes to the picture rather than to the page.
    if (document.activeElement?.closest("[data-player-band], [data-player-top]"))
      surface()?.focus({ preventScroll: true });
    setShown(false);
  };
  // Back on a TV, and its Info over a picture, hide the controls, handing their focus to the picture.
  const hide = () => {
    clearTimeout(timer.current);
    if (
      document.activeElement instanceof HTMLElement &&
      root.current?.contains(document.activeElement)
    )
      surface()?.focus({ preventScroll: true });
    setShown(false);
  };
  const wake = () => {
    // Info over the picture keeps the controls out of its way until it closes.
    if (covered) return;
    setShown(true);
    clearTimeout(timer.current);
    if (hides && !held) timer.current = setTimeout(idle, 4000);
  };
  useEffect(() => {
    clearTimeout(timer.current);
    if (covered) setShown(false);
    else if (!hides || held) setShown(true);
    else timer.current = setTimeout(idle, 4000);
    return () => clearTimeout(timer.current);
  }, [hides, held, covered]);
  return { shown, setShown, hide, wake };
}
