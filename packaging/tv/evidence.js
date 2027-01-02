import { readFile, readdir, readlink } from "node:fs/promises";
import os from "node:os";
import { basename } from "node:path";

import { redact } from "./redact.js";

export const schema = "couch-evidence/1";
export const physical = [
  "decoded picture on the TV",
  "audible output",
  "HDMI hotplug",
  "standby resume",
  "physical remote input",
  "speaker and screen alignment",
];

export const record = (kind, fields) => ({
  schema,
  kind,
  at: new Date().toISOString(),
  ...fields,
});

class TimeoutError extends Error {
  name = "TimeoutError";
}
export async function observe(timeout, read) {
  const started = performance.now();
  const late = Promise.withResolvers();
  let timer;
  const ms = () => Math.round(performance.now() - started);
  try {
    const reading = read();
    timer = setTimeout(() => late.reject(new TimeoutError()), timeout);
    const value = await Promise.race([reading, late.promise]);
    return { status: "observed", ms: ms(), value };
  } catch (error) {
    return error instanceof TimeoutError
      ? { status: "timeout", ms: ms() }
      : { status: "unavailable", ms: ms(), reason: redact(error, 200) };
  } finally {
    clearTimeout(timer);
  }
}

export async function environment(root = "") {
  const system = await readFile(`${root}/etc/os-release`, "utf8").catch(
    () => ""
  );
  const release = Object.fromEntries(
    system
      .split("\n")
      .map((line) =>
        /^(?<key>ID|VERSION_ID|PRETTY_NAME)=(?<quote>"?)(?<value>.*)\k<quote>$/u.exec(
          line
        )
      )
      .filter(Boolean)
      .map(({ groups }) => [groups.key, groups.value.slice(0, 80)])
  );
  const outputs = await readdir(`${root}/sys/class/drm`).catch(() => []);
  const cards = outputs.filter((name) => /^card\d+$/u.test(name));
  const gpus = await Promise.all(
    cards.map(async (card) => {
      const read = (name) =>
        readFile(`${root}/sys/class/drm/${card}/device/${name}`, "utf8").then(
          (text) => text.trim().replace(/^0x/u, ""),
          () => null
        );
      return {
        vendor: await read("vendor"),
        device: await read("device"),
        driver: await readlink(
          `${root}/sys/class/drm/${card}/device/driver`
        ).then(basename, () => null),
      };
    })
  );
  const cpus = os.cpus();
  return {
    os: {
      id: release.ID ?? null,
      version: release.VERSION_ID ?? null,
      name: release.PRETTY_NAME ?? null,
    },
    kernel: os.release(),
    arch: process.arch,
    cpu: { model: cpus[0]?.model.trim() ?? null, count: cpus.length },
    memoryMiB: Math.round(os.totalmem() / 2 ** 20),
    gpus: gpus.filter(
      (gpu, index) =>
        gpus.findIndex(
          (other) => JSON.stringify(other) === JSON.stringify(gpu)
        ) === index
    ),
  };
}
