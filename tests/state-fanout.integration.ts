import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { openStore } from "../src/server/store";
import { aliveMessage } from "../src/shared/protocol";
import { resultOk, resultRefused } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { textIn } from "./values.fixture";

async function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "couch-state-fanout-")),
    cwd = process.cwd();
  const previous = {
    COUCH_DATA_DIR: process.env.COUCH_DATA_DIR,
    COUCH_PORT: process.env.COUCH_PORT,
  };
  process.chdir(directory);
  process.env.COUCH_DATA_DIR = directory;
  process.env.COUCH_PORT = "0";
  let f: Awaited<ReturnType<typeof liveFixture>> | undefined,
    saved: ReturnType<typeof openStore> | undefined;
  t.after(async () => {
    try {
      saved?.close();
      await f?.close();
    } finally {
      process.chdir(cwd);
      for (const [key, value] of Object.entries(previous))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      rmSync(directory, { recursive: true, force: true });
    }
  });
  f = await liveFixture();
  const first = f.receiver,
    second = await f.connect(2, "&audio=1&video=1");
  resultOk(
    await first.command({
      type: "sharing",
      sharing: { audio: true, video: true },
    })
  );
  await f.publish("event", "microphone");
  for (const receiver of [first, second])
    resultOk(await receiver.command({ type: "playLive", sourceId: "event" }));
  await until(() =>
    [first, second].every(
      (receiver) =>
        !!receiver.load()?.livePeerId && receiver.state.outputs?.length === 2
    )
  );
  saved = openStore(f.databasePath);
  return { ...f, first, second, saved };
}

void test(
  "later flushes preserve private controls, zero volume and fresh delays",
  { timeout: 10_000 },
  async (t) => {
    const { first, second, saved } = await fixture(t);
    saved.saveDeviceSyncDelay(first.id, 13);
    saved.saveDeviceSyncDelay(second.id, 29);
    resultOk(
      await first.command({ type: "volume", deviceId: first.id, volume: 40 })
    );
    resultOk(
      await second.command({
        type: "volume",
        deviceId: second.id,
        volume: 80,
      })
    );
    await until(() =>
      [first, second].every((receiver) => receiver.state.player.volume === 80)
    );
    for (const receiver of [first, second])
      assert.deepEqual(
        receiver.state.outputs?.map((output) => output.delay),
        [13, 29]
      );
    resultOk(
      await second.command({
        type: "sharing",
        sharing: { audio: false, video: false },
      })
    );
    await until(() => first.state.player.volume === 40);
    assert.equal(second.state.player.volume, 80);
    resultRefused(
      await first.command({ type: "volume", deviceId: second.id, volume: 10 })
    );
    saved.saveDeviceSyncDelay(second.id, 47);
    resultOk(
      await second.command({ type: "volume", deviceId: second.id, volume: 0 })
    );
    await until(() =>
      [first, second].every(
        (receiver) =>
          receiver.state.outputs?.find(
            (output) => output.deviceId === second.id
          )?.delay === 47
      )
    );
    resultOk(
      await first.command({
        type: "sharing",
        sharing: { audio: false, video: false },
      })
    );
    await until(() => second.state.player.volume === 0);
    assert.equal(first.state.player.volume, 40);
    for (const receiver of [first, second]) {
      assert.equal(receiver.state.controlling, receiver.id);
      assert.equal(receiver.state.controls?.programme, true);
    }
    assert.deepEqual(first.state.outputs, second.state.outputs);
  }
);

void test(
  "Core answers a page that asks whether it is still there",
  { timeout: 10_000 },
  async (t) => {
    const { first } = await fixture(t);
    const answers: string[] = [];
    first.socket.on("message", (data) => {
      if (textIn(data) === aliveMessage) answers.push(textIn(data));
    });
    first.socket.send(aliveMessage);
    await until(() => answers.length === 1);
  }
);
