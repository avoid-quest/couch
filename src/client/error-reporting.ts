import { useSyncExternalStore, type ErrorInfo } from "react";

import { sentryDsn } from "../shared/sentry";
import { logFailure } from "./log";
import { couchApp } from "./session/native-context";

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

export const canSetReporting = couchApp
  ? !!couchApp.errorReporting
  : !!sentryDsn;
const answered = couchApp
  ?.errorReporting?.()
  .then(applyReporting)
  .catch(() => applyReporting(false));
if (!couchApp && typeof window !== "undefined") {
  applyReporting(readBrowserPreference());
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null)
      applyReporting(readBrowserPreference());
  });
}

export async function saveReporting(value: boolean) {
  if (couchApp) {
    if (couchApp.errorReporting)
      applyReporting(await couchApp.errorReporting(value));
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

let sentry: typeof import("./sentry") | undefined;
export async function loadReporting() {
  if (!sentryDsn) return;
  await answered;
  if (enabled) sentry ??= await import("./sentry").catch(() => undefined);
}
subscribeReporting(() => void loadReporting());

const reportReactError = (error: unknown, info: ErrorInfo) =>
  (sentry?.reportReactError ?? logFailure)(error, info);
export const reactErrorOptions = sentryDsn
  ? {
      onCaughtError: reportReactError,
      onRecoverableError: reportReactError,
      onUncaughtError: reportReactError,
    }
  : undefined;

export const useErrorReporting = () =>
  useSyncExternalStore(subscribeReporting, isReportingEnabled, () => false);
