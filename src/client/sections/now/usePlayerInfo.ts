import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { useCloseOnBack } from "@avoid.quest/ui";
import { usePlaying } from "./usePlaying";

/**
 * Now playing is calm: artwork, title and where it comes from. Info shows what else is known of it (its description, a
 * show's genres and host), in place beside artwork and over the foot of a picture. It belongs to what this Playback
 * shows, so another entry or Playback starts calm, while a new programme on the same station keeps it open.
 */
export function usePlayerInfo(surface: () => HTMLElement | null | undefined, wide: boolean) {
  const { state, current, artworkStage } = usePlaying();
  const location = useLocation();
  const infoKey = current ? `${state?.playback}:${current.id}:${current.source}` : null;
  const [infoFor, setInfoFor] = useState<string | null>(null);
  const info = !!infoKey && infoFor === infoKey;
  useCloseOnBack(info && !wide, () => setInfoFor(null));
  useEffect(() => {
    setInfoFor(null);
  }, [infoKey]);
  const region = useRef<HTMLDivElement>(null);
  // What Info hides takes its focus with it (a synopsis' More, its Details): the picture takes it.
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
    surface()?.focus({ preventScroll: true });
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
    region,
    show: (open: boolean) => setInfoFor(open ? infoKey : null),
  };
}
