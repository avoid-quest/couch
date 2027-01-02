const now = () => new Date().toISOString();

export function logLine(line: string) {
  // oxlint-disable-next-line no-console -- Core's log is what it prints, and the app writes that to couch.log
  console.log(`${now()} ${line}`);
}

export function logWarning(line: string) {
  // oxlint-disable-next-line no-console -- Core's log is what it prints, and the app writes that to couch.log
  console.warn(`${now()} ${line}`);
}

export function logFailure(what: string, ...details: unknown[]) {
  // oxlint-disable-next-line no-console -- Core's log is what it prints, and the app writes that to couch.log
  console.error(what, ...details);
}
