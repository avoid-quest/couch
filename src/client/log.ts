export function logWarning(...details: unknown[]) {
  // oxlint-disable-next-line no-console -- The page's log is the browser's console, and the app writes that to its own.
  console.warn(...details);
}

export function logFailure(...details: unknown[]) {
  // oxlint-disable-next-line no-console -- The page's log is the browser's console, and the app writes that to its own.
  console.error(...details);
}
