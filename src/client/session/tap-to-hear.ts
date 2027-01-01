import { playAgain } from "./now-playing";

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
export function hear() {
  const unlock = unlockSound;
  waitForTap(null);
  unlock?.();
  playAgain();
}
