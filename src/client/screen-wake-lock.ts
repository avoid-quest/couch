import { useCallback, useEffect, useMemo, useState } from "react";

import { useStateFor } from "@/state-for";

import type { PlaybackSummary } from "../shared/protocol";
import { ignore } from "./ignore";

const storageKey = "couch.keep-screen-awake";
type LockStatus = "active" | "released" | "blocked";

export const playingOnDevice = (
  playbacks: PlaybackSummary[] | undefined,
  deviceId: string
) =>
  playbacks?.some(
    (playback) =>
      ["loading", "playing"].includes(playback.status) &&
      playback.outputs.some(
        (output) =>
          output.deviceId === deviceId && (output.picture || output.sound)
      )
  ) ?? false;

const readEnabled = () => {
  try {
    return localStorage.getItem(storageKey) !== "false";
  } catch {
    return true;
  }
};

export function keepScreenAwake(
  document: Document,
  onStatus: (status: LockStatus) => void
) {
  const view = document.defaultView;
  if (!view?.isSecureContext || !view.navigator.wakeLock) return ignore;
  let stopped = false;
  let pending = false;
  let visibilityVersion = 0;
  let lock: WakeLockSentinel | null = null;
  const release = () => {
    const previous = lock;
    lock = null;
    void previous?.release().catch(ignore);
  };
  const request = async () => {
    if (stopped || pending || lock || document.visibilityState !== "visible")
      return;
    pending = true;
    const requestedAt = visibilityVersion;
    try {
      const granted = await view.navigator.wakeLock.request("screen");
      if (stopped || document.visibilityState !== "visible") {
        void granted.release().catch(ignore);
        return;
      }
      if (granted.released) {
        onStatus("released");
        return;
      }
      lock = granted;
      granted.addEventListener(
        "release",
        () => {
          if (lock !== granted) return;
          lock = null;
          if (document.visibilityState !== "visible") return;
          onStatus("released");
        },
        { once: true }
      );
      onStatus("active");
    } catch {
      if (!stopped && document.visibilityState === "visible")
        onStatus("blocked");
    } finally {
      pending = false;
      if (requestedAt !== visibilityVersion) void request();
    }
  };
  const visibility = () => {
    visibilityVersion++;
    if (document.visibilityState === "visible") void request();
    else release();
  };
  document.addEventListener("visibilitychange", visibility);
  view.addEventListener("pageshow", visibility);
  void request();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", visibility);
    view.removeEventListener("pageshow", visibility);
    release();
  };
}

export function useScreenWakeLock(playing: boolean) {
  const [enabled, setEnabled] = useState(readEnabled);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const isHeld = enabled && playing;
  const [status, setStatus] = useStateFor<LockStatus | null>(
    `${isHeld} ${attempt}`,
    () => null
  );
  const unavailable = !window.isSecureContext
    ? "This works only where Couch opens over HTTPS."
    : !navigator.wakeLock
      ? "This browser can't keep the screen awake."
      : null;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Another tab of this browser may change the setting.
  useEffect(() => {
    const storage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setEnabled(readEnabled());
        setError(null);
      }
    };
    window.addEventListener("storage", storage);
    return () => window.removeEventListener("storage", storage);
  }, []);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser keeps the screen on while this holds its lock.
  useEffect(
    () => (isHeld ? keepScreenAwake(document, setStatus) : undefined),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again asks for the lock anew.
    [isHeld, attempt, setStatus]
  );
  const save = useCallback((value: boolean) => {
    setEnabled(value);
    try {
      localStorage.setItem(storageKey, String(value));
      setError(null);
    } catch {
      setError("It works for now, but this browser didn't keep it.");
    }
  }, []);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const interrupted = isHeld && (status === "blocked" || status === "released");
  const reason =
    unavailable ??
    (interrupted
      ? "This browser lets the screen sleep. Look in its battery settings."
      : null);
  return useMemo(
    () => ({
      enabled,
      save,
      error,
      reason,
      supported: !unavailable,
      retry,
      retryable: !unavailable && interrupted,
    }),
    [enabled, save, error, reason, unavailable, retry, interrupted]
  );
}
