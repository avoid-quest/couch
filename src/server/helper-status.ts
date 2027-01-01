import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";

import { Predicate } from "effect";

import { messageOf } from "../shared/message-of";
import type { Helper } from "./helpers";
import { logFailure } from "./log";

export type SelectedHelper = {
  origin: "system" | "managed" | "bundled";
  version: string;
  path: string;
  sha256: string | null;
  verifiedAt: string;
  latest: string | null;
};
type ManagedCopy = { sha256: string | null; installedAt: string | null };
export type HelperStatus = {
  schema: 1;
  selected: Partial<Record<Helper, SelectedHelper>>;
  managed: Partial<Record<Helper, Record<string, ManagedCopy>>>;
};

const empty = (): HelperStatus => ({ schema: 1, selected: {}, managed: {} });
export const helpers: Helper[] = ["ffmpeg", "mpv"];
const text = (value: unknown) => (typeof value === "string" ? value : null);

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function syncDirectory(directory: string) {
  if (process.platform === "win32") return;
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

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

export async function readStatus(directory: string): Promise<HelperStatus> {
  const value = await readJson(join(directory, "status.json"));
  const status = empty();
  if (!Predicate.isObject(value) || value.schema !== 1) return status;
  const { selected, managed } = value;
  for (const name of helpers) {
    const choice = Predicate.isObject(selected) ? selected[name] : null;
    if (
      Predicate.isObject(choice) &&
      (choice.origin === "system" ||
        choice.origin === "managed" ||
        choice.origin === "bundled") &&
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
        Object.entries(copies).flatMap(
          ([version, copy]): Array<[string, ManagedCopy]> =>
            Predicate.isObject(copy)
              ? [
                  [
                    version,
                    {
                      sha256: text(copy.sha256),
                      installedAt: text(copy.installedAt),
                    },
                  ],
                ]
              : []
        )
      );
  }
  return status;
}

async function record(
  directory: string,
  change: (status: HelperStatus) => void
) {
  try {
    const status = await readStatus(directory);
    change(status);
    await writeJson(join(directory, "status.json"), status);
  } catch (error) {
    logFailure(
      `Couch helpers: couldn't record the helpers' status: ${messageOf(error)}`
    );
  }
}

let writing = Promise.resolve();

export function updateStatus(
  directory: string,
  change: (status: HelperStatus) => void
) {
  writing = writing.then(() => record(directory, change));
  return writing;
}
