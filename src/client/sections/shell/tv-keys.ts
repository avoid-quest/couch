import { useEffect, useEffectEvent } from "react";

export function useTvKeys(
  isTv: boolean,
  { onHome, onInfo }: { onHome: () => void; onInfo: () => void }
) {
  const goHome = useEffectEvent(onHome);
  const showInfo = useEffectEvent(onInfo);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The remote's Home and Info keys arrive as events on the window.
  useEffect(() => {
    if (!isTv) return;
    const home = () => goHome();
    const info = () => showInfo();
    window.addEventListener("couch-home", home);
    window.addEventListener("couch-info", info);
    return () => {
      window.removeEventListener("couch-home", home);
      window.removeEventListener("couch-info", info);
    };
  }, [isTv]);
}
