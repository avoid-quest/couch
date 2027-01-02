import { appendFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export function startLog(
  path: string,
  maxBytes: number,
  header: (file: number) => string
) {
  const previous = path.replace(/\.log$/u, ".1.log");
  for (const [from, to] of [
    [path, previous],
    [`${path}.1`, `${previous}.1`],
  ] as const) {
    rmSync(to, { force: true });
    try {
      renameSync(from, to);
    } catch {}
  }
  let writable = true,
    size = 0,
    count = 0;
  const open = () => {
    const text = header(++count);
    writeFileSync(path, text);
    size = Buffer.byteLength(text);
  };
  try {
    open();
  } catch {
    writable = false;
  }
  return (chunk: unknown) => {
    if (
      !writable ||
      !(typeof chunk === "string" || chunk instanceof Uint8Array)
    )
      return;
    const bytes =
      typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.byteLength;
    try {
      if (size + bytes > maxBytes) {
        renameSync(path, `${path}.1`);
        open();
      }
      appendFileSync(path, chunk);
      size += bytes;
    } catch {
      writable = false;
    }
  };
}
