import { useCloseOnBack } from "@avoid.quest/ui";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { usePlaying } from "./usePlaying";

export function usePlayerInfo(surface: () => HTMLElement | null | undefined) {
  const { state, current, artworkStage } = usePlaying();
  const location = useLocation();
  const infoKey = current
    ? `${state?.playback}:${current.id}:${current.source}`
    : null;
  const [infoFor, setInfoFor] = useState<string | null>(null);
  const info = !!infoKey && infoFor === infoKey;
  useCloseOnBack(info, () => setInfoFor(null));
  useEffect(() => {
    setInfoFor(null);
  }, [infoKey]);
  const region = useRef<HTMLDivElement>(null);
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
  const infoRequest = location.state.playerInfo
    ? location.state.__TSR_key
    : undefined;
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
