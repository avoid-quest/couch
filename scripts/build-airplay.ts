import { execFile } from "node:child_process";
import { access, copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { arch as hostArch } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { isMissing } from "./is-missing.ts";

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/*! UxPlay 1.74 (GPL-3.0-or-later). */
export const uxplay = {
  repository: "https://github.com/FDH2/UxPlay",
  commit: "d9e293da6d5276315af6820d10542a859bbc3424",
  version: "1.74",
};
const patches = ["uxplay-sender-address.patch", "uxplay-sender-time.patch"];
const cmakeFlags = [
  "-DCMAKE_BUILD_TYPE=Release",
  "-DNO_X11_DEPS=ON",
  "-DNO_MARCH_NATIVE=ON",
];
export const uxplayBuildPackages = [
  "cmake",
  "pkg-config",
  "libssl-dev",
  "libplist-dev",
  "libgstreamer1.0-dev",
  "libgstreamer-plugins-base1.0-dev",
];

const output = (error: unknown) =>
  error instanceof Error &&
  "stderr" in error &&
  typeof error.stderr === "string"
    ? error.stderr
    : String(error);
async function run(command: string, args: string[], cwd: string) {
  try {
    return await exec(command, args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    if (isMissing(error))
      throw new Error(
        `Packaging Couch's AirPlay receiver on Linux requires ${command}. Install ${uxplayBuildPackages.join(" ")} and git.`,
        { cause: error }
      );
    throw new Error(`${command} ${args.join(" ")} failed:\n${output(error)}`, {
      cause: error,
    });
  }
}

export async function buildAirPlay(
  platform: string,
  arch: string,
  destination: string
) {
  if (platform !== "linux") return;
  if (arch !== hostArch())
    throw new Error(
      `The AirPlay receiver is built natively; package ${arch} on a ${arch} Linux machine.`
    );
  const work = join(root, ".artifacts", "uxplay", uxplay.commit),
    source = join(work, "source"),
    build = join(work, "build");
  await mkdir(work, { recursive: true });
  if (
    await access(join(source, ".git")).then(
      () => false,
      () => true
    )
  ) {
    await rm(source, { recursive: true, force: true });
    await mkdir(source);
    await run("git", ["init", "--quiet"], source);
    await run(
      "git",
      ["fetch", "--quiet", "--depth", "1", uxplay.repository, uxplay.commit],
      source
    );
    await run("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], source);
  }
  const changed = () =>
    new Error(
      `${source} is not UxPlay ${uxplay.commit} as published. Remove it and package again.`
    );
  const head = await run("git", ["rev-parse", "HEAD"], source);
  if (head.stdout.trim() !== uxplay.commit) throw changed();
  const status = await run("git", ["status", "--porcelain"], source);
  if (status.stdout.trim()) throw changed();
  await rm(build, { recursive: true, force: true });
  for (const patch of patches)
    // oxlint-disable-next-line no-await-in-loop -- the second patch applies on top of the first
    await run("git", ["apply", join(root, "native", "airplay", patch)], source);
  try {
    await run("cmake", ["-S", source, "-B", build, ...cmakeFlags], work);
    await run(
      "cmake",
      ["--build", build, "--target", "uxplay", "--parallel"],
      work
    );
  } finally {
    await run("git", ["checkout", "--quiet", "--", "."], source);
  }
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  await copyFile(join(build, "uxplay"), join(destination, "uxplay"));
  await run("strip", [join(destination, "uxplay")], work).catch(() => null);
  const archive = `UxPlay-${uxplay.commit}.tar.gz`;
  await run(
    "git",
    [
      "archive",
      "--format=tar.gz",
      `--prefix=UxPlay-${uxplay.commit}/`,
      "-o",
      join(destination, archive),
      "HEAD",
    ],
    source
  );
  await copyFile(join(source, "LICENSE"), join(destination, "LICENSE"));
  await Promise.all(
    patches.map((patch) =>
      copyFile(join(root, "native", "airplay", patch), join(destination, patch))
    )
  );
  const dynamic = await run(
    "readelf",
    ["--dynamic", join(destination, "uxplay")],
    work
  );
  const libraries = [
    ...dynamic.stdout.matchAll(
      /\(NEEDED\)\s+Shared library: \[(?<library>.+)\]/gu
    ),
  ].flatMap((match) => match.groups?.library ?? []);
  await writeFile(
    join(destination, "NOTICE.txt"),
    `Couch's AirPlay receiver is UxPlay ${uxplay.version}, an independent program that Couch runs as a separate process.

UxPlay is free software under the GNU General Public License, version 3 or later (LICENSE).
Couch modified it with two patches, which this package includes: uxplay-sender-address.patch makes
it accept a sender's audio and control packets only from that sender's address, and
uxplay-sender-time.patch keeps the sender's timing in the audio it exports (-artp). Its complete
corresponding source is ${archive}, the unmodified UxPlay, also at
${uxplay.repository}/tree/${uxplay.commit}
with those patches applied in that order (git apply ${patches.join(", then git apply ")}).
It includes llhttp (MIT, lib/llhttp/LICENSE-MIT), playfair (GPL-3.0, lib/playfair/LICENSE.md)
and files under the LGPL, version 2.1 or later, as each file states.

Built with the patches applied, with CMake: ${cmakeFlags.join(" ")}.
It uses these libraries of the system it runs on, which are not part of this package:
${libraries.join("\n")}

Copyright notices for UxPlay and its contributors are in its source files.
`
  );
  process.stdout.write(
    `Built UxPlay ${uxplay.version} (${uxplay.commit.slice(0, 7)}) for AirPlay\n`
  );
}

if (import.meta.main)
  await buildAirPlay(
    process.platform,
    process.arch,
    join(root, "build/airplay")
  );
