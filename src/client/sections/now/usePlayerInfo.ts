import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { useCloseOnBack } from "@avoid.quest/ui";
import { usePlaying } from "./usePlaying";

/**
 * Now playing is calm: artwork, title and where it comes from. Info shows the rest in place (a show's genres and host,
 * its broadcast, synopsis and the next show; an item's trail and end). It belongs to what this Playback shows, so
 * another entry or Playback starts calm, while a new programme on the same station keeps it open.
 */
export function usePlayerInfo(surface: () => HTMLElement | null | undefined, wide: boolean) {
  const { state, current, artworkStage, tvPresentation } = usePlaying();
  const location = useLocation();
  const infoKey = current ? `${state?.playback}:${current.id}:${current.source}` : null;
  const [infoFor, setInfoFor] = useState<string | null>(null);
  // Over a picture only the TV has Info, its remote's Info key and the top line's button.
  const info = (artworkStage || tvPresentation) && !!infoKey && infoFor === infoKey;
  useCloseOnBack(info && !wide, () => setInfoFor(null));
  useEffect(() => {
    setInfoFor(null);
  }, [infoKey]);
  const toggle = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLDivElement>(null);
  // What Info hides takes its focus with it (a synopsis' More, the trail's links): Info's button, else the picture, takes it.
  const wasInfo = useRef(info);
  useLayoutEffect(() => {
    const was = wasInfo.current;
    wasInfo.current = info;
    if (
      !was ||
      info ||
      (document.activeElement !== document.body &&
        !region.current?.contains(document.activeElement))
    )
      return;
    const button = toggle.current;
    (button?.getClientRects().length && !button.closest("[inert]") ? button : surface())?.focus({
      preventScroll: true,
    });
  }, [info]);
  // Info pressed away from the player opens it with Info shown (AppShell); the request is that history entry's.
  const infoRequest = location.state.playerInfo ? location.state.__TSR_key : undefined;
  const servedInfo = useRef<string>(undefined);
  useEffect(() => {
    if (!infoRequest || !infoKey || servedInfo.current === infoRequest) return;
    servedInfo.current = infoRequest;
    setInfoFor(infoKey);
  }, [infoRequest, infoKey]);
  return {
    info,
    overPicture: info && !artworkStage,
    toggle,
    region,
    show: (open: boolean) => setInfoFor(open ? infoKey : null),
  };
}
