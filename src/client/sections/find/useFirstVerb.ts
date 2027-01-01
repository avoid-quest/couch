import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { useLatest } from "@/latest";
import { isTvPresentation } from "@/session/presentation";
import { useStateFor } from "@/state-for";

export function useFirstVerb(
  page: RefObject<HTMLElement | null>,
  ready: boolean,
  shows: string
) {
  const [visit] = useStateFor(shows, () => Symbol(shows));
  const now = useLatest(visit);
  const pressedOn = useRef<symbol>(undefined);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Who has pressed something keeps the focus where it is.
  useEffect(() => {
    const press = () => {
      pressedOn.current = now.current;
    };
    addEventListener("keydown", press, true);
    addEventListener("pointerdown", press, true);
    return () => {
      removeEventListener("keydown", press, true);
      removeEventListener("pointerdown", press, true);
    };
  }, [now]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- On a TV the focus goes to what one can press first.
  useLayoutEffect(() => {
    if (!ready || pressedOn.current === now.current || !isTvPresentation())
      return;
    page.current
      ?.querySelector<HTMLElement>("[data-page-first]")
      ?.focus({ preventScroll: true });
  }, [ready, page, now]);
}
