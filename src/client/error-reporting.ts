import { useSyncExternalStore, type ErrorInfo } from "react";
import { couchApp } from "./session/native-context";
import { sentryDsn } from "../shared/sentry";

const key = "couch.error-reporting";
const changes = new EventTarget();
let enabled = false;

function applyReporting(value: boolean) {
  if (enabled === value) return;
  enabled = value;
  changes.dispatchEvent(new Event("change"));
}

function readBrowserPreference() {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

// Older desktop shells cannot grant consent for this installation.
export const canSetReporting = couchApp ? !!couchApp.errorReporting : !!sentryDsn;
/** The desktop app's answer. A browser knows at once. */
const answered = couchApp
  ?.errorReporting?.()
  .then(applyReporting)
  .catch(() => applyReporting(false));
if (!couchApp && typeof window !== "undefined") {
  applyReporting(readBrowserPreference());
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) applyReporting(readBrowserPreference());
  });
}

export async function saveReporting(value: boolean) {
  if (couchApp) {
    if (couchApp.errorReporting) applyReporting(await couchApp.errorReporting(value));
  } else {
    localStorage.setItem(key, String(value));
    applyReporting(value);
  }
}

export function subscribeReporting(listener: () => void) {
  changes.addEventListener("change", listener);
  return () => changes.removeEventListener("change", listener);
}

export const isReportingEnabled = () => enabled;

// Reports are off until somebody turns them on, so most Devices never load Sentry.
let sentry: typeof import("./sentry") | undefined;
/** Loads what reports errors, if they are to be reported. Without it Couch works on, and tries again at the next start. */
export async function loadReporting() {
  if (!sentryDsn) return;
  await answered;
  if (enabled) sentry ??= await import("./sentry").catch(() => undefined);
}
subscribeReporting(() => void loadReporting());

const reportReactError = (error: unknown, info: ErrorInfo) =>
  (sentry?.reportReactError ?? console.error)(error, info);
export const reactErrorOptions = sentryDsn
  ? {
      onCaughtError: reportReactError,
      onRecoverableError: reportReactError,
      onUncaughtError: reportReactError,
    }
  : undefined;

export const useErrorReporting = () =>
  useSyncExternalStore(subscribeReporting, isReportingEnabled, () => false);
