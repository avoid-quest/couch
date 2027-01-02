import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRepacks } from "../src/server/ts-repack";
import { runHelperScript } from "./helper-script.fixture";
import { jsonIn, nothing } from "./values.fixture";

const directory = mkdtempSync(join(tmpdir(), "couch-ts-repack-test-"));
const startedFile = join(directory, "started.json");
const childInfo = () =>
  jsonIn<{ pid: number; cwd: string; args: string[] }>(
    readFileSync(startedFile, "utf8")
  );
const ffmpeg = join(directory, "ffmpeg.cjs");
writeFileSync(
  ffmpeg,
  `const fs = require("node:fs");
const file = ${JSON.stringify(startedFile)};
fs.writeFileSync(file + ".tmp", JSON.stringify({ pid: process.pid, cwd: process.cwd(), args: process.argv.slice(2) }));
fs.renameSync(file + ".tmp", file);
setInterval(() => {}, 1000);
`
);
const helper = (name: string) => {
  expect(name).toBe("ffmpeg");
  return Promise.resolve({ path: ffmpeg, release: nothing });
};

afterEach(() => {
  if (existsSync(startedFile)) {
    const { pid } = childInfo();
    if (alive(pid)) process.kill(pid, "SIGKILL");
  }
  rmSync(directory, { recursive: true, force: true });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (predicate: () => boolean) => {
  for (let tries = 0; tries < 300 && !predicate(); tries++) await Bun.sleep(10);
  return predicate();
};

test("a load that stops waiting for its playlist stops FFmpeg and removes its folder", async () => {
  using _script = runHelperScript(ffmpeg);
  const repacks = createRepacks(() => true, helper);
  const controller = new AbortController();
  const playlist = repacks.playlist(
    "load",
    "http://127.0.0.1:9/channel.ts",
    controller.signal
  );
  playlist.catch(() => {});
  expect(await until(() => existsSync(startedFile))).toBe(true);
  const { pid, cwd, args } = childInfo();
  expect(args.join(" ")).toEndWith(
    "-i http://127.0.0.1:9/channel.ts -map 0:v? -map 0:a? -c copy -f hls -hls_flags delete_segments -hls_segment_filename segment-%09d.ts stream.m3u8"
  );
  expect(existsSync(cwd)).toBe(true);
  controller.abort(new Error("Playback changed."));
  await expect(playlist).rejects.toThrow("Playback changed.");
  expect(await until(() => !alive(pid))).toBe(true);
  expect(await until(() => !existsSync(cwd))).toBe(true);
  await repacks.close();
});
