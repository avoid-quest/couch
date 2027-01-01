import { useSyncExternalStore } from "react";

let loaded: { playbackId: string; end: number } | null = null;
const listeners = new Set<() => void>();

export function setBuffered(buffered: typeof loaded) {
  const next = buffered && { ...buffered, end: Math.floor(buffered.end) };
  if (next?.playbackId === loaded?.playbackId && next?.end === loaded?.end)
    return;
  loaded = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const useBufferedEnd = (playbackId: string | null | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => (playbackId && loaded?.playbackId === playbackId ? loaded.end : null),
    () => null
  );

export type LocalMedia = EventTarget & { readonly currentTime: number };
let read: () => { playbackId: string; media: LocalMedia } | null = () => null;
export const setLocalMedia = (next: typeof read) => {
  read = next;
};
export const localMedia = (playbackId: string | null | undefined) => {
  const local = read();
  return playbackId && local?.playbackId === playbackId ? local.media : null;
};
