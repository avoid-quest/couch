import { useSyncExternalStore } from "react";

// How far this Device's own media element has loaded ahead of the playhead. The renderer reports it;
// it stays on this Device (Core and other Devices never hear it), so a Playback elsewhere has none.
let loaded: { playbackId: string; end: number } | null = null;
const listeners = new Set<() => void>();

// In whole seconds: the media element reports it on every progress and timeupdate, and each change renders the timeline.
export function setBuffered(next: typeof loaded) {
  if (next) next = { ...next, end: Math.floor(next.end) };
  if (next?.playbackId === loaded?.playbackId && next?.end === loaded?.end) return;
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
    () => null,
  );

/** What this Device plays, whose time the player's controls read. It tells them with `timeupdate`. */
export type LocalMedia = EventTarget & { readonly currentTime: number };
let read: () => { playbackId: string; media: LocalMedia } | null = () => null;
export const setLocalMedia = (next: typeof read) => {
  read = next;
};
export const localMedia = (playbackId: string | null | undefined) => {
  const local = read();
  return playbackId && local?.playbackId === playbackId ? local.media : null;
};
