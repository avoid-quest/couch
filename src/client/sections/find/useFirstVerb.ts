import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { isTvPresentation } from "@/session/presentation";

/**
 * On the TV the page's first verb (the hero's Play, a list's Play all) takes the focus once it shows and can be pressed,
 * unless the person already pressed something since what it shows (`shows`: the search, the link) began.
 */
export function useFirstVerb(page: RefObject<HTMLElement | null>, ready: boolean, shows: string) {
  const pressed = useRef(false);
  // Before the focus below, so a search that shows its verb at once still takes it.
  useLayoutEffect(() => {
    pressed.current = false;
  }, [shows]);
  useEffect(() => {
    const press = () => {
      pressed.current = true;
    };
    addEventListener("keydown", press, true);
    addEventListener("pointerdown", press, true);
    return () => {
      removeEventListener("keydown", press, true);
      removeEventListener("pointerdown", press, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!ready || pressed.current || !isTvPresentation()) return;
    page.current?.querySelector<HTMLElement>("[data-page-first]")?.focus({ preventScroll: true });
  }, [ready]);
}
