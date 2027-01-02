import type { SpawnOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { once, type EventEmitter } from "node:events";
import { createReadStream, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

import {
  appUpdateName,
  isAppManifest,
  type AppManifest,
} from "../src/shared/updates";

const releases = "https://github.com/avoid-quest/couch/releases/download";
export type Fetch = (url: string) => Promise<Response>;
export type Start = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => EventEmitter & { unref: () => void };
const next = () => join(process.resourcesPath, "app.next");

const sha256 = async (path: string) => {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
};

export async function findAppUpdate(
  version: string,
  fetch: Fetch
): Promise<AppManifest | null> {
  const response = await fetch(
    `${releases}/v${version}/${appUpdateName(version)}.json`
  );
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(`Couldn't read the update manifest (${response.status}).`);
  const manifest: unknown = await response.json();
  if (!isAppManifest(manifest)) return null;
  if (manifest.version !== version)
    throw new Error("The update manifest names another version.");
  const installed = dirname(process.execPath);
  for (const [file, hash] of Object.entries(manifest.files)) {
    const path = join(installed, file);
    // oxlint-disable-next-line no-await-in-loop -- the first file that differs ends the comparison
    if (!existsSync(path) || (await sha256(path)) !== hash) return null;
  }
  return manifest;
}

export async function downloadAppUpdate(
  { version, asar }: AppManifest,
  fetch: Fetch
) {
  const response = await fetch(
    `${releases}/v${version}/${appUpdateName(version)}.asar`
  );
  if (!response.ok)
    throw new Error(`Couldn't download the update (${response.status}).`);
  const data = Buffer.from(await response.arrayBuffer());
  if (
    data.length !== asar.size ||
    createHash("sha256").update(data).digest("hex") !== asar.sha256
  )
    throw new Error("The downloaded update is damaged.");
  writeFileSync(next(), data, { flush: true });
}

export const appUpdateLeftOver = () => existsSync(next());
export const discardAppUpdate = () => rmSync(next(), { force: true });

export const swapScript = `
process.noAsar = true;
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const [pid, resources, relaunch] = process.argv.slice(1);
const asar = path.join(resources, "app.asar"), next = path.join(resources, "app.next");
const alive = () => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };
let deadline;
const attempt = () => {
  // Once Couch has exited, its pid may belong to another process.
  if (!deadline && alive()) return setTimeout(attempt, 250);
  deadline ??= Date.now() + 60000;
  try { fs.renameSync(next, asar); } catch { if (Date.now() < deadline) return setTimeout(attempt, 250); }
  // Couch itself must start as Electron, not as Node like this script.
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  if (relaunch) spawn(relaunch, [], { detached: true, stdio: "ignore", env }).unref();
};
attempt();
`;

export async function swapAppOnExit(relaunch: boolean, start: Start) {
  const helper = start(
    process.execPath,
    [
      "-e",
      swapScript,
      String(process.pid),
      process.resourcesPath,
      relaunch ? process.execPath : "",
    ],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }
  );
  helper.unref();
  await once(helper, "spawn");
}
