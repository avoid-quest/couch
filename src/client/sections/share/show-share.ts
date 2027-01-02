import { useSyncExternalStore } from "react";

import { useSessionGate } from "@/session/session-context";

const storageKey = "couch.show-share";
const listeners = new Set<() => void>();
const read = () => {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

const save = (value: boolean) => {
  try {
    localStorage.setItem(storageKey, String(value));
  } catch {
    return;
  }
  for (const listener of listeners) listener();
};

export function useShowShare() {
  const { tvPresentation } = useSessionGate();
  const stored = useSyncExternalStore(subscribe, read, () => null);
  const shown = stored === null ? !tvPresentation : stored === "true";
  return { shown, save };
}
