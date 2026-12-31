import { useSyncExternalStore } from "react";

function useMedia(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
// A desktop's pointer and width: there a panel hangs from its button, so the bar and the transport stay usable.
export const useDesktop = () => useMedia("(min-width: 960px) and (pointer: fine)");
/** Wider than a phone held upright. */
export const useRoomForText = () => useMedia("(min-width: 40rem)");
/** A desktop wide enough for a volume beside the bar's other tools. */
export const useWideDesktop = () => useMedia("(min-width: 1280px) and (pointer: fine)");
/** Room for two columns, whatever points at them. */
export const useWide = () => useMedia("(min-width: 1024px)");
