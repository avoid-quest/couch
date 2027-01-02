import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { sampleSound } from "../src/server/identify-song";

void test(
  "who stops or waits too long while Couch listens is told that, not that the sound can't be heard",
  { skip: process.platform === "win32" },
  async (t) => {
    const scratch = await mkdtemp(join(tmpdir(), "couch-listen-"));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const slow = join(scratch, "ffmpeg");
    await writeFile(slow, "#!/bin/sh\nexec sleep 5\n", { mode: 0o755 });
    let released = 0;
    const stop = new AbortController();
    const reason = new Error("The request was canceled.");
    setTimeout(() => stop.abort(reason), 300);
    const relay = "http://127.0.0.1:9/api/relay/room/bytes/sound.mp3";
    await assert.rejects(
      sampleSound({ source: relay }, stop.signal, {
        helper: () =>
          Promise.resolve({
            path: slow,
            release() {
              released++;
            },
          }),
      }),
      reason
    );
    assert.equal(released, 1);
  }
);
