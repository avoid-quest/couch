import { useEffect, useRef, useState, type RefObject } from "react";
import { isInNotice } from "@/toasts";

/** What of the bands shows: nothing, only what plays and where it is, or every control. */
type Stage = "hidden" | "peek" | "full";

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
  const [stage, setStage] = useState<Stage>(peeks ? "peek" : "full");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The controls stay up on the line's button, which Back returns to them, or while one of their Popovers, Sheets or menus
  // is open (Volume, Devices, Stop), as YouTube's stay up under an open menu; off the TV also while the keyboard is in
  // them. On the TV they hide wherever focus is.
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
    setStage("hidden");
  };
  // Back on a TV, and its Info over a picture, hide the controls, handing their focus to the picture.
  const hide = () => {
    clearTimeout(timer.current);
    if (
      document.activeElement instanceof HTMLElement &&
      root.current?.contains(document.activeElement)
    )
      surface()?.focus({ preventScroll: true });
    setStage("hidden");
  };
  const atLeast = (next: Stage) => setStage((now) => (now === "full" || !peeks ? "full" : next));
  /** Shows the bands for a while. One who asks for `controls` gets them all. */
  const wake = (controls = !peeks) => {
    // Info over the picture keeps the controls out of its way until it closes.
    if (covered) return;
    atLeast(controls ? "full" : "peek");
    clearTimeout(timer.current);
    if (hides && !held) timer.current = setTimeout(idle, 4000);
  };
  // Another kind of thing plays: a picture's keys act on it again, music's controls stand.
  useEffect(() => setStage(peeks ? "peek" : "full"), [peeks]);
  useEffect(() => {
    clearTimeout(timer.current);
    if (covered) setStage("hidden");
    else if (!hides || held) atLeast("peek");
    else timer.current = setTimeout(idle, 4000);
    return () => clearTimeout(timer.current);
  }, [peeks, hides, held, covered]);
  return { shown: stage !== "hidden", peek: stage === "peek", hide, wake };
}
