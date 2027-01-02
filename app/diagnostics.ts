import { host, redact } from "../packaging/tv/redact.js";
import { scrub } from "../src/shared/sentry";

export const diagnosticHost: (source: string) => string = host;

export function appDiagnostic(
  component: "main" | "renderer" | "update",
  level: "info" | "warning" | "error",
  message: unknown
) {
  return `${new Date().toISOString()} ${component} ${level}: ${redact(message)}`;
}

const streams = { info: "log", warning: "warn", error: "error" } as const;

export function printDiagnostic(
  component: "main" | "renderer" | "update",
  level: keyof typeof streams,
  message: unknown
) {
  console[streams[level]](appDiagnostic(component, level, message));
}

let report:
  | ((component: "main" | "update", message: string) => void)
  | undefined;
export const reportAppErrors = (reporter: typeof report) => {
  report = reporter;
};

export function logAppError(
  component: "main" | "renderer" | "update",
  message: unknown
) {
  printDiagnostic(component, "error", message);
  if (component !== "renderer") report?.(component, scrub(message));
}
