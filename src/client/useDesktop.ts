import { useSyncExternalStore } from "react";

// A desktop's pointer and width: there a panel hangs from its button, so the bar and the transport stay usable.
const query = "(min-width: 960px) and (pointer: fine)";
const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
export const useDesktop = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
