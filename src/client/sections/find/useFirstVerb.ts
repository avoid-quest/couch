import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { isTvPresentation } from "@/session/presentation";

export function useFirstVerb(
  page: RefObject<HTMLElement | null>,
  ready: boolean,
  shows: string
) {
  const pressed = useRef(false);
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
    page.current
      ?.querySelector<HTMLElement>("[data-page-first]")
      ?.focus({ preventScroll: true });
  }, [ready]);
}
