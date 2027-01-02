import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  access,
  constants,
  mkdir,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, delimiter, dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { constVoid } from "effect/Function";
import { unzip, type AsyncUnzipOptions, type Unzipped } from "fflate";

import type { HelperUpdate } from "../shared/helper-updates";
import { messageOf } from "../shared/message-of";
import { present } from "../shared/present";
import { readStatus, updateStatus, type SelectedHelper } from "./helper-status";
import { logFailure } from "./log";

export type Helper = "ffmpeg" | "mpv";
type Release = { version: string; url: string; sha256: string };

const names: Helper[] = ["ffmpeg"];
const exe = process.platform === "win32" ? ".exe" : "";
const builds: Record<string, [string, string]> = {
  "darwin-arm64": ["macos/arm64", "macos-14-arm"],
  "darwin-x64": ["macos/amd64", "macos-15-intel"],
  "linux-arm64": ["linux/arm64", ""],
  "linux-x64": ["linux/amd64", ""],
  "win32-arm64": ["winarm64", "aarch64-pc-windows-msvc"],
  "win32-x64": ["win64", "x86_64-pc-windows-msvc"],
};
const assets = builds[`${process.platform}-${process.arch}`];

async function get(url: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": "Couch" },
    signal: AbortSignal.timeout(300_000),
  });
  if (!response.ok)
    throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response;
}

async function github(
  repo: string,
  pick: (name: string) => boolean
): Promise<Release & { name: string }> {
  const response = await get(
    `https://api.github.com/repos/${repo}/releases/latest`
  );
  // oxlint-disable-next-line typescript/consistent-type-assertions -- GitHub's API names these fields, and nothing without the right checksum is kept
  const release = (await response.json()) as {
    tag_name: string;
    assets: Array<{
      name: string;
      browser_download_url: string;
      digest?: string;
    }>;
  };
  const asset = release.assets
    .filter((candidate) => pick(candidate.name))
    .toSorted((a, b) =>
      b.name.localeCompare(a.name, "en", { numeric: true })
    )[0];
  if (!asset?.digest?.startsWith("sha256:"))
    throw new Error(`${repo} has no verifiable build for this system`);
  return {
    name: asset.name,
    version: release.tag_name,
    url: asset.browser_download_url,
    sha256: asset.digest.slice(7),
  };
}

async function latest(name: Helper): Promise<Release> {
  if (!assets) throw new Error(`Couch can't download ${name} for this system`);
  const [ffmpeg, mpv] = assets;
  if (name === "mpv") {
    if (!mpv)
      throw new Error(
        "This channel needs mpv. Install the mpv package on the computer that runs Couch."
      );
    return github("mpv-player/mpv", (asset) =>
      new RegExp(`^mpv-v[\\d.]+-${mpv}\\.zip$`, "u").test(asset)
    );
  }
  if (process.platform === "win32") {
    const build = await github("BtbN/FFmpeg-Builds", (asset) =>
      new RegExp(
        `^ffmpeg-n([\\d.]+)-latest-${ffmpeg}-gpl-\\1\\.zip$`,
        "u"
      ).test(asset)
    );
    return {
      ...build,
      version: present(build.name.split("-")[1], "This build's version"),
    };
  }
  const redirect = await fetch(
    `https://ffmpeg.martin-riedl.de/redirect/latest/${ffmpeg}/release/ffmpeg.zip`,
    { redirect: "manual", signal: AbortSignal.timeout(30_000) }
  );
  const location = redirect.headers.get("location");
  if (!location)
    throw new Error(`ffmpeg.martin-riedl.de answered ${redirect.status}`);
  const url = new URL(location, redirect.url).href;
  const answer = await get(`${url}.sha256`);
  const text = await answer.text();
  return {
    version: /_(?<build>[^/]+)\/ffmpeg\.zip$/u.exec(url)?.[1] ?? "release",
    url,
    sha256: present(text.split(/\s/u)[0], "This build's checksum"),
  };
}

function run(path: string, args: string[]): Promise<string | null> {
  // oxlint-disable-next-line promise/avoid-new -- execFile answers by a callback, and whatever goes wrong is null
  return new Promise((done) => {
    try {
      execFile(path, args, { timeout: 60_000 }, (failure, stdout) =>
        done(failure ? null : (stdout.trim().split("\n")[0] ?? null))
      );
    } catch {
      done(null);
    }
  });
}

const version = (name: Helper, path: string) =>
  run(path, [name === "ffmpeg" ? "-version" : "--version"]);
const tar = (file: string, directory: string) =>
  promisify(execFile)("tar", ["-xzf", file, "-C", directory]);

function recentEnough(name: Helper, found: string) {
  if (name === "mpv")
    return Number(/^mpv v?0\.(?<minor>\d+)/u.exec(found)?.[1] ?? 99) >= 35;
  return Number(/^ffmpeg version n?(?<major>\d+)\./u.exec(found)?.[1]) >= 7;
}

async function onPath(name: Helper) {
  for (const directory of (process.env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)) {
    const path = join(directory, name + exe);
    if (
      // oxlint-disable-next-line no-await-in-loop -- the first folder on PATH that has it ends the search
      await access(path, constants.X_OK).then(
        () => true,
        () => false
      )
    )
      return path;
  }
  return null;
}

async function executable(directory: string, name: Helper) {
  if (name === "mpv") {
    const path = join(
      directory,
      process.platform === "darwin" ? "mpv.app/Contents/MacOS/mpv" : "mpv.exe"
    );
    return await access(path).then(
      () => path,
      () => null
    );
  }
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    () => []
  );
  const file = entries.find((entry) => entry.isFile());
  return file ? join(directory, file.name) : null;
}

let root = "";
const inUse = new Map<string, number>();
type Copy = { version: string; path: string };
type Choice = Copy & {
  origin: SelectedHelper["origin"];
  sha256?: string;
  latest?: string;
  error?: string;
};
const newestFirst = (a: string, b: string) =>
  b.localeCompare(a, "en", { numeric: true });
const unfinished = (entry: string) => entry.endsWith(".partial");

async function remove(name: Helper, entry: string) {
  const directory = join(root, name, entry);
  if ([...inUse.keys()].some((path) => path.startsWith(directory + sep)))
    return false;
  await rm(directory, { recursive: true, force: true }).catch(constVoid);
  return true;
}

async function installed(name: Helper) {
  if (!root) return [];
  const directory = join(root, name);
  const copies: Copy[] = [];
  const entries = await readdir(directory).catch(() => []);
  for (const entry of entries.toSorted(newestFirst)) {
    const path =
      // oxlint-disable-next-line no-await-in-loop -- looks at one version at a time
      !unfinished(entry) && (await executable(join(directory, entry), name));
    // oxlint-disable-next-line no-await-in-loop -- looks at one version at a time
    if (path && (await version(name, path)))
      copies.push({ version: entry, path });
    // oxlint-disable-next-line no-await-in-loop -- looks at one version at a time
    else await remove(name, entry);
  }
  return copies;
}

async function verify(name: Helper, path: string) {
  if (!(await version(name, path)))
    throw new Error(`the downloaded ${name} doesn't run`);
  if (
    process.platform === "darwin" &&
    name === "ffmpeg" &&
    (await run("/usr/bin/codesign", [
      "--verify",
      '-R=anchor apple generic and certificate leaf[subject.OU] = "KU3N25YGLU"',
      path,
    ])) === null
  )
    throw new Error("the downloaded ffmpeg isn't signed by Martin Riedl");
}

const unpack = promisify<Uint8Array, AsyncUnzipOptions, Unzipped>(unzip);
async function install(name: Helper, release: Release) {
  if (!root)
    throw new Error(
      "Couch's helpers aren't set up, so nothing can be downloaded."
    );
  logFailure(`Couch helpers: downloading ${name} ${release.version}`);
  const { body, headers } = await get(release.url),
    hash = createHash("sha256"),
    length = headers.has("content-encoding")
      ? 0
      : Number(headers.get("content-length")),
    data = new Uint8Array(length || 2 ** 29);
  let size = 0;
  for await (const part of present(body, "What the website sent")) {
    hash.update(part);
    data.set(part, size);
    size += part.length;
  }
  if (hash.digest("hex") !== release.sha256)
    throw new Error(`the ${name} download doesn't match its SHA-256`);
  const target = join(root, name, release.version);
  const partial = `${target}.partial`;
  await rm(partial, { recursive: true, force: true });
  const files = await unpack(data.subarray(0, size), {
    filter: (file) =>
      name !== "ffmpeg" || basename(file.name) === `ffmpeg${exe}`,
  });
  for (const [entry, content] of Object.entries(files)) {
    if (entry.endsWith("/")) continue;
    if (entry.split("/").includes(".."))
      throw new Error(`the ${name} download has an unsafe path`);
    const file = join(partial, name === "ffmpeg" ? basename(entry) : entry);
    // oxlint-disable-next-line no-await-in-loop -- writes one file at a time, each after its folder
    await mkdir(dirname(file), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- writes one file at a time, each after its folder
    await writeFile(file, content, { mode: 0o755 });
  }
  if (name === "mpv" && files["mpv.tar.gz"]) {
    await tar(join(partial, "mpv.tar.gz"), partial);
    await rm(join(partial, "mpv.tar.gz"));
  }
  const path = await executable(partial, name);
  if (!path) throw new Error(`the ${name} download has no program`);
  await verify(name, path);
  if ([...inUse.keys()].some((busy) => busy.startsWith(target + sep)))
    throw new Error(
      `${name} ${release.version} is still in use. Try again when nothing plays.`
    );
  await rm(target, { recursive: true, force: true });
  await rename(partial, target);
  logFailure(
    `Couch helpers: installed ${name} ${release.version} (SHA-256 verified)`
  );
  return {
    version: release.version,
    path: join(target, path.slice(partial.length + 1)),
    sha256: release.sha256,
  };
}

async function select(name: Helper, choice: Choice, copies: Copy[] | null) {
  if (!root) return choice;
  const kept = new Set(choice.origin === "managed" ? [choice.version] : []);
  for (const copy of copies ?? [])
    // oxlint-disable-next-line no-await-in-loop -- removes one old version at a time
    if (copy.path !== choice.path && !(await remove(name, copy.version)))
      kept.add(copy.version);
  const now = new Date().toISOString();
  await updateStatus(root, (status) => {
    const copiesOf = (status.managed[name] ??= {});
    if (copies)
      for (const old of Object.keys(copiesOf))
        if (!kept.has(old)) delete copiesOf[old];
    const copy =
      choice.origin === "managed"
        ? (copiesOf[choice.version] ??= { sha256: null, installedAt: null })
        : null;
    if (copy && choice.sha256)
      Object.assign(copy, { sha256: choice.sha256, installedAt: now });
    status.selected[name] = {
      origin: choice.origin,
      version: choice.version,
      path: choice.path,
      sha256: copy?.sha256 ?? null,
      verifiedAt: now,
      latest: choice.latest ?? null,
    };
  });
  return choice;
}

// oxlint-disable-next-line complexity -- its steps belong together, and their order is the point
async function check(name: Helper, update = false): Promise<Choice> {
  let copies: Copy[] | null = null;
  const managed = async () => (copies ??= await installed(name));
  const system = await onPath(name);
  const systemVersion = system && (await version(name, system));
  if (system && systemVersion && recentEnough(name, systemVersion))
    return select(
      name,
      { origin: "system", path: system, version: systemVersion },
      copies
    );
  const [copy] = await managed();
  if (
    name === "mpv" &&
    process.platform === "darwin" &&
    process.arch === "x64" &&
    !(
      Number.parseInt(
        (await run("/usr/bin/sw_vers", ["-productVersion"])) ?? "",
        10
      ) >= 15
    )
  ) {
    for (const cached of await managed()) {
      // oxlint-disable-next-line no-await-in-loop -- the first version that works ends the search
      const found = await version(name, cached.path);
      if (found && recentEnough(name, found))
        return select(name, { ...cached, origin: "managed" }, copies);
    }
    throw new Error(
      "This channel needs mpv. Automatic Intel mpv downloads require macOS 15 or later. Install a compatible mpv 0.35 or later on PATH, then try this channel again."
    );
  }
  let error: string | undefined;
  const current = update
    ? await latest(name).catch((failure: unknown) => {
        error = messageOf(failure);
        return null;
      })
    : null;
  if (copy && (!current || newestFirst(copy.version, current.version) <= 0))
    return select(
      name,
      { ...copy, origin: "managed", latest: current?.version, error },
      copies
    );
  try {
    if (error !== undefined) throw new Error(error);
    const target = current ?? (await latest(name));
    return await select(
      name,
      {
        ...(await install(name, target)),
        origin: "managed",
        latest: target.version,
      },
      copies
    );
  } catch (reason) {
    const failure = {
      latest: current?.version,
      error: messageOf(reason),
    };
    const fallback: Choice | null = copy
      ? { ...copy, origin: "managed", ...failure }
      : system && systemVersion
        ? { origin: "system", path: system, version: systemVersion, ...failure }
        : null;
    logFailure(
      `Couch helpers: couldn't download ${name}: ${messageOf(reason)}${fallback ? `; using ${fallback.path}` : ""}`
    );
    if (fallback) return select(name, fallback, copies);
    if (update || (name === "mpv" && !assets?.[1])) throw reason;
    throw new Error(
      `Couch couldn't download ${name}. Check the internet connection and try again.`,
      { cause: reason }
    );
  }
}

const chosen = new Map<Helper, Promise<string>>();

function queueCheck(name: Helper, look: () => Promise<string>) {
  const previous =
    chosen.get(name)?.then(
      (path) => path,
      () => ""
    ) ?? Promise.resolve("");
  const next = previous.then((before) =>
    look().then((path) => {
      if (path !== before) logFailure(`Couch helpers: ${name} is ${path}`);
      return path;
    })
  );
  next.catch((reason: unknown) => {
    if (chosen.get(name) === next) chosen.delete(name);
    logFailure(`Couch helpers: ${messageOf(reason)}`);
  });
  chosen.set(name, next);
  return next;
}

export function checkHelper(name: Helper) {
  return queueCheck(name, () => check(name).then((choice) => choice.path));
}

export async function helpersToUpdate(directory: string): Promise<Helper[]> {
  const { selected } = await readStatus(directory);
  const needed =
    root && resolve(root) === resolve(directory) && chosen.has("mpv");
  let mpv = !!(selected.mpv || needed || (await onPath("mpv")));
  if (!mpv) {
    const entries = await readdir(join(directory, "mpv")).catch(() => []);
    mpv = entries.some((entry) => !unfinished(entry));
  }
  return [...names, ...(mpv ? ["mpv" as const] : [])];
}

// oxlint-disable-next-line complexity -- its steps belong together, and their order is the point
export async function updateHelper(
  directory: string,
  name: Helper
): Promise<HelperUpdate> {
  let choice: Choice | undefined,
    error: string | null = null,
    before: string | undefined;
  try {
    if (!root || resolve(root) !== resolve(directory))
      throw new Error(
        "Couch's media helpers have not been started for this directory."
      );
    await queueCheck(name, async () => {
      const earlier = await readStatus(directory);
      before = earlier.selected[name]?.version;
      choice = await check(name, true);
      return choice.path;
    });
  } catch (failure) {
    error =
      failure instanceof Error
        ? failure.message
        : "Couldn't update this tool. Try again.";
  }
  let selected: Choice | SelectedHelper | undefined = choice;
  if (!selected) {
    const status = await readStatus(directory);
    selected = status.selected[name];
  }
  error ??= choice?.error ?? null;
  return {
    name,
    version: selected?.version ?? null,
    origin: selected?.origin ?? null,
    error,
    status: error
      ? "error"
      : choice?.origin === "system" || choice?.origin === "bundled"
        ? name === "mpv"
          ? "system"
          : "compatible"
        : choice?.version !== before
          ? "updated"
          : "current",
  };
}

const checkAll = () => {
  for (const name of names) void checkHelper(name);
};

export function startHelpers(directory: string) {
  root = directory;
  for (const entry of ["yt-dlp", "hold.json", "pins"])
    void rm(join(directory, entry), { recursive: true, force: true }).catch(
      constVoid
    );
  const certificates = [
    "/etc/ssl/cert.pem",
    "/etc/ssl/certs/ca-certificates.crt",
  ].find((file) => existsSync(file));
  if (certificates) process.env.SSL_CERT_FILE ??= certificates;
  checkAll();
  setInterval(checkAll, 24 * 60 * 60 * 1000).unref();
}

function hold(path: string) {
  let released = false;
  inUse.set(path, (inUse.get(path) ?? 0) + 1);
  return {
    path,
    release(this: void) {
      if (released) return;
      released = true;
      const count = present(inUse.get(path), "The count of who uses it") - 1;
      if (count) inUse.set(path, count);
      else inUse.delete(path);
    },
  };
}

export async function takeHelper(name: Helper) {
  const selected = hold(await (chosen.get(name) ?? checkHelper(name)));
  if (
    await access(selected.path, constants.X_OK).then(
      () => true,
      () => false
    )
  )
    return selected;
  selected.release();
  return hold(await checkHelper(name));
}

export async function helper(name: Helper): Promise<string> {
  const { path, release } = await takeHelper(name);
  release();
  return path;
}
