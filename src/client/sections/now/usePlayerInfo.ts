import { useCloseOnBack } from "@avoid.quest/ui";
import { useLocation } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState, useEffectEvent } from "react";

import { useStateFor } from "@/state-for";

import { usePlaying } from "./usePlaying";

export function usePlayerInfo(surface: () => HTMLElement | null | undefined) {
  const { state, current, artworkStage } = usePlaying();
  const location = useLocation();
  const infoKey = current
    ? `${state?.playback}:${current.id}:${current.source}`
    : null;
  const [isShown, setIsShown] = useStateFor(infoKey, () => false);
  const infoRequest = location.state.playerInfo
    ? location.state.__TSR_key
    : undefined;
  const [served, setServed] = useState<string>();
  if (infoRequest && infoKey && served !== infoRequest) {
    setServed(infoRequest);
    setIsShown(true);
  }
  const info = !!infoKey && isShown;
  useCloseOnBack(info, () => setIsShown(false));
  const region = useRef<HTMLDivElement>(null);
  const wasInfo = useRef(info);
  const focusSurface = useEffectEvent(() =>
    surface()?.focus({ preventScroll: true })
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The picture takes the focus back from the words that go.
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
    focusSurface();
  }, [info]);
  return {
    info,
    overPicture: info && !artworkStage,
    region,
    show: setIsShown,
  };
}
