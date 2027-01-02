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

import { createForwarder } from "../src/server/live-forward";
import { runHelperScript } from "./helper-script.fixture";
import { jsonIn } from "./values.fixture";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const helper = () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-forward-"));
  directories.push(directory);
  const executable = join(directory, "couch-relay.cjs");
  const log = join(directory, "commands");
  writeFileSync(
    executable,
    `const { appendFileSync } = require("node:fs");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  appendFileSync(${JSON.stringify(log)}, line + "\\n");
  const command = JSON.parse(line);
  if (command.op === "downlink" && command.peer === "failing")
    console.log(JSON.stringify({ op: "failed", peer: command.peer, error: "refused" }));
});
`
  );
  const commands = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .slice(0, -1)
          .map((line) => jsonIn<{ op: string; peer: string }>(line))
      : [];
  return { executable, commands };
};

test("a peer the helper fails is closed in the helper when Core drops it", async () => {
  const { executable, commands } = helper();
  using _script = runHelperScript(executable);
  const failed: string[] = [];
  const forwarder = createForwarder({
    executable,
    iceServers: () => [],
    signal: () => {},
    failed: (peerId) => {
      failed.push(peerId);
      forwarder.close(peerId);
    },
  });
  forwarder.uplink("uplink", "share", true, true);
  forwarder.downlink("staying", "share", true, true);
  forwarder.downlink("failing", "share", true, true);
  for (
    let tries = 0;
    tries < 200 && !commands().some(({ op }) => op === "close");
    tries++
  )
    await Bun.sleep(10);
  forwarder.stop();
  expect(failed).toEqual(["failing"]);
  expect(commands()).toContainEqual({ op: "close", peer: "failing" });
});
