import { useSyncExternalStore } from "react";

const noop = () => {};
const alwaysFalse = () => false;

function createMediaHook(query: string) {
  let media: MediaQueryList | undefined;
  const list = () => {
    if (!media && typeof window !== "undefined") media = window.matchMedia(query);
    return media;
  };
  const subscribe = (onChange: () => void) => {
    const current = list();
    if (!current) return noop;
    current.addEventListener("change", onChange);
    return () => current.removeEventListener("change", onChange);
  };
  const getSnapshot = () => list()?.matches ?? false;
  return () => useSyncExternalStore(subscribe, getSnapshot, alwaysFalse);
}

// A desktop's pointer and width: there a panel hangs from its button, so the bar and the transport stay usable.
export const useDesktop = createMediaHook("(min-width: 960px) and (pointer: fine)");
/** Wider than a phone held upright. */
export const useRoomForText = createMediaHook("(min-width: 40rem)");
/** A desktop wide enough for a volume beside the bar's other tools. */
export const useWideDesktop = createMediaHook("(min-width: 1280px) and (pointer: fine)");
/** Room for two columns, whatever points at them. */
export const useWide = createMediaHook("(min-width: 1024px)");
