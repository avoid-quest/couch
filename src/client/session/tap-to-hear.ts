import { playAgain } from "./now-playing";

// "Tap to hear": whether this browser waits for a gesture before it plays sound. The player says it of its own sound;
// synced sound has a player of its own, which needs to be told of the tap.
const listeners = new Set<(blocked: boolean) => void>();
let isPlayerBlocked = false;
let unlockSound: (() => void) | null = null;
let isBlocked = false;
const tell = () => {
  const blocked = isPlayerBlocked || !!unlockSound;
  if (blocked === isBlocked) return;
  isBlocked = blocked;
  for (const listener of listeners) listener(blocked);
};

export function onBlocked(listener: (blocked: boolean) => void) {
  listeners.add(listener);
  listener(isBlocked);
  return () => {
    listeners.delete(listener);
  };
}
export function setPlayerBlocked(blocked: boolean) {
  isPlayerBlocked = blocked;
  tell();
}
export function waitForTap(unlock: (() => void) | null) {
  unlockSound = unlock;
  tell();
}
/** The player hears every tap itself. */
export function hear() {
  const unlock = unlockSound;
  waitForTap(null);
  if (!unlock) return;
  unlock();
  playAgain();
}
