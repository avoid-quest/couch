import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { isMissing } from "./is-missing.ts";

const exec = promisify(execFile);
const systems = new Map([
  ["darwin", "darwin"],
  ["linux", "linux"],
  ["win32", "windows"],
]);
const architectures = new Map([
  ["arm64", "arm64"],
  ["x64", "amd64"],
]);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function moduleNotices(entry: string) {
  const [name, version, directory] = entry.split("|");
  if (!name || !version || !directory)
    throw new Error("Could not identify a bundled relay dependency.");
  const files = await readdir(directory, { withFileTypes: true });
  const licenses = files.filter(
    (file) =>
      file.isFile() &&
      /^(?:licen[sc]e|copying)(?:\..*)?$/u.test(file.name.toLowerCase())
  );
  if (!licenses.length)
    throw new Error(`Missing license for bundled relay dependency ${name}.`);
  return Promise.all(
    licenses.map(
      async (file) =>
        `${name} ${version} — ${file.name}\n\n${await readFile(join(directory, file.name), "utf8")}`
    )
  );
}

export async function buildRelay(
  platform: string,
  arch: string,
  destination: string
) {
  const goos = systems.get(platform);
  const goarch = architectures.get(arch);
  if (!goos || !goarch)
    throw new Error(
      `The bundled live relay does not support ${platform}/${arch}.`
    );
  const options = {
    cwd: join(root, "native/live-relay"),
    env: {
      ...process.env,
      CGO_ENABLED: "0",
      GOOS: goos,
      GOARCH: goarch,
      GOTOOLCHAIN: "local",
    },
    maxBuffer: 4 * 1024 * 1024,
  };
  await mkdir(destination, { recursive: true });
  const executable = join(
    destination,
    `couch-relay${platform === "win32" ? ".exe" : ""}`
  );
  try {
    await exec(
      "go",
      [
        "build",
        "-mod=readonly",
        "-trimpath",
        "-buildvcs=false",
        "-ldflags=-s -w",
        "-o",
        executable,
        ".",
      ],
      options
    );
  } catch (error) {
    if (isMissing(error))
      throw new Error(
        "Packaging Couch's live relay requires Go on PATH. Ordinary frontend/Core builds do not require Go.",
        { cause: error }
      );
    throw error;
  }
  const { stdout: modules } = await exec(
    "go",
    [
      "list",
      "-mod=readonly",
      "-deps",
      "-f",
      "{{with .Module}}{{if .Version}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}{{end}}",
      ".",
    ],
    options
  );
  const environment = await exec("go", ["env", "GOROOT"], options);
  const goroot = environment.stdout.trim();
  const runtimeLicense = await readFile(join(goroot, "LICENSE"), "utf8").catch(
    (error: unknown) => {
      if (!isMissing(error) || basename(goroot) !== "libexec") throw error;
      return readFile(join(goroot, "..", "LICENSE"), "utf8");
    }
  );
  const entries = [...new Set(modules.split(/\r?\n/u).filter(Boolean))];
  const licenses = await Promise.all(entries.map(moduleNotices));
  const notices = [`Go runtime\n\n${runtimeLicense}`, ...licenses.flat()];
  await writeFile(
    join(destination, "THIRD-PARTY-NOTICES.txt"),
    notices.join("\n\n--------------------\n\n")
  );
  process.stdout.write(`Built bundled live relay for ${platform}/${arch}\n`);
}

if (import.meta.main)
  await buildRelay(
    process.platform,
    process.arch,
    join(root, "build/live-relay")
  );
