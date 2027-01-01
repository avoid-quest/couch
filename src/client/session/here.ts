import { useSyncExternalStore } from "react";

export type Here = {
  playbackId: string;
  unaligned: boolean;
  cantRunFx: boolean;
  throughWebAudio: boolean;
};
const nothing: Omit<Here, "playbackId"> = {
  unaligned: false,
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
export const useHere = (playbackId: string | null | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => (playbackId && here?.playbackId === playbackId ? here : nothing),
    () => nothing,
  );
