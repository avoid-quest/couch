import { useSyncExternalStore } from "react";

/**
 * What this Device's own player says of what plays here, for the rest of the page: the player writes it, and loads
 * only on a Device that plays (parts.ts).
 */
export type Here = {
  playbackId: string;
  /** Its picture can't be aligned with the shared sound: a capability, not a measured display synchronization. */
  unaligned: boolean;
  /** The browser or the media's server keeps its sound from the compressor and FX, known once the player has tried. */
  cantCompress: boolean;
  /** openDAW can't run in this browser, or on an address with plain http. */
  cantRunFx: boolean;
  /** It plays through Web Audio, where the compressor and FX need it and it then stays, also without them. */
  throughWebAudio: boolean;
};
const nothing: Omit<Here, "playbackId"> = {
  unaligned: false,
  cantCompress: false,
  cantRunFx: false,
  throughWebAudio: false,
};
let here: Here | null = null;
const listeners = new Set<() => void>();
export function setHere(next: Here | null) {
  if (JSON.stringify(next) === JSON.stringify(here)) return;
  here = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
/** The same for a Playback that plays elsewhere: nothing stands in its way here. */
export const useHere = (playbackId: string | null | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => (playbackId && here?.playbackId === playbackId ? here : nothing),
    () => nothing,
  );
