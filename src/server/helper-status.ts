// @effect-diagnostics globalConsole:off globalDate:off nodeBuiltinImport:off -- Core module in plain Node code, outside the Effect runtime. Its one line prints from the status write's promise callback; couch.log keeps Core's stderr as printed (app/main.ts).
import { Predicate } from "effect";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Helper } from "./helpers";

// What Core actually selected for each helper, kept in <data>/helpers/status.json so a
// diagnosis can name the executable that runs. Only Core writes it; reading it never
// checks, downloads or selects a helper.
export type SelectedHelper = {
  origin: "system" | "managed" | "bundled";
  // A managed copy's release; a system or bundled copy's first line of --version.
  version: string;
  path: string;
  // The SHA-256 Couch verified when it downloaded this copy; null for system/bundled copies
  // and copies downloaded before Couch recorded it.
  sha256: string | null;
  // When the selection check last ran this executable.
  verifiedAt: string;
  // The latest release seen by that check; null when offline or not checked.
  latest: string | null;
};
// A managed copy on disk.
type ManagedCopy = { sha256: string | null; installedAt: string | null };
export type HelperStatus = {
  schema: 1;
  selected: Partial<Record<Helper, SelectedHelper>>;
  managed: Partial<Record<Helper, Record<string, ManagedCopy>>>;
};

const empty = (): HelperStatus => ({ schema: 1, selected: {}, managed: {} });
const helpers: Helper[] = ["ffmpeg", "mpv"];
const text = (value: unknown) => (typeof value === "string" ? value : null);

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

// Flushes a rename or removal in this directory to disk. Windows can't open a directory to
// flush it; there NTFS's journal records the rename.
async function syncDirectory(directory: string) {
  if (process.platform === "win32") return;
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Written and flushed beside the file, then renamed over it and the rename flushed, so a
// reader never sees half of it and a power cut after this returns keeps the new version.
async function writeJson(file: string, value: unknown) {
  const temporary = `${file}.${process.pid}.tmp`;
  const created = await mkdir(dirname(file), { recursive: true });
  if (created) await syncDirectory(dirname(created));
  const handle = await open(temporary, "w");
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, file);
  await syncDirectory(dirname(file));
}

// The status as recorded, keeping only entries of the expected shape: a damaged record
// loses its history but never stops Core choosing a helper.
export async function readStatus(directory: string): Promise<HelperStatus> {
  const value = await readJson(join(directory, "status.json"));
  const status = empty();
  if (!Predicate.isObject(value) || value.schema !== 1) return status;
  const { selected, managed } = value;
  for (const name of helpers) {
    const choice = Predicate.isObject(selected) ? selected[name] : null;
    if (
      Predicate.isObject(choice) &&
      (choice.origin === "system" || choice.origin === "managed" || choice.origin === "bundled") &&
      typeof choice.version === "string" &&
      typeof choice.path === "string" &&
      typeof choice.verifiedAt === "string"
    )
      status.selected[name] = {
        origin: choice.origin,
        version: choice.version,
        path: choice.path,
        sha256: text(choice.sha256),
        verifiedAt: choice.verifiedAt,
        latest: text(choice.latest),
      };
    const copies = Predicate.isObject(managed) ? managed[name] : null;
    if (Predicate.isObject(copies))
      status.managed[name] = Object.fromEntries(
        Object.entries(copies).flatMap(([version, copy]): Array<[string, ManagedCopy]> =>
          Predicate.isObject(copy)
            ? [[version, { sha256: text(copy.sha256), installedAt: text(copy.installedAt) }]]
            : [],
        ),
      );
  }
  return status;
}

let writing = Promise.resolve();

// Core's changes one at a time, so concurrent checks don't drop each other's.
export function updateStatus(directory: string, change: (status: HelperStatus) => void) {
  writing = writing
    .then(async () => {
      const status = await readStatus(directory);
      change(status);
      await writeJson(join(directory, "status.json"), status);
    })
    .catch((error: Error) =>
      console.error(`Couch helpers: couldn't record the helpers' status: ${error.message}`),
    );
  return writing;
}
