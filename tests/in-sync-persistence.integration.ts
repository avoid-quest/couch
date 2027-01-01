import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Database } from "../src/server/sqlite";
import { openStore } from "../src/server/store";
import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present } from "./values.fixture";

void test("older Playback rows default In sync to false", () => {
  const directory = mkdtempSync(
      join(process.env.COUCH_DATA_DIR ?? tmpdir(), "old-sync-")
    ),
    path = join(directory, "couch.sqlite");
  try {
    const db = new Database(path);
    db.exec(
      "CREATE TABLE playback (id TEXT PRIMARY KEY, queue TEXT NOT NULL, cursor TEXT, continuation TEXT); INSERT INTO playback VALUES ('older', '[]', NULL, NULL)"
    );
    db.close();
    const store = openStore(path);
    try {
      assert.equal(store.playback("older").inSync(), false);
    } finally {
      store.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test(
  "In sync survives a Core restart without restoring publication or output authority",
  { timeout: 15_000 },
  async (t) => {
    const f = await liveFixture();
    t.after(async () => {
      assert.deepEqual(await f.close(), { children: [], workers: [] });
    });
    const receiver = f.receiver;
    resultOk(
      await receiver.command({
        type: "enqueue",
        entry: {
          id: "retained",
          title: "Retained queue",
          source: `${f.hub.origin}/api/health`,
        },
        playNow: true,
      })
    );
    await until(() => !!receiver.load());
    receiver.report({ status: "paused" });
    await until(() => receiver.state.player.status === "paused");
    resultOk(
      await receiver.command({
        type: "enqueue",
        entry: {
          id: "next",
          title: "Next",
          source: `${f.hub.origin}/api/health`,
        },
      })
    );
    resultOk(await receiver.command({ type: "inSync", inSync: true }));
    const playbackId = receiver.state.playback;
    await f.publish("before-restart");
    await f.restart();
    const restored = await f.connect(1),
      publisher = await f.connect(0),
      other = await f.connect(2, "&audio=1&video=1");
    const playback = restored.state.playbacks?.find(
      (item) => item.id === playbackId
    );
    assert.ok(playback, "the retained queue restores the same Playback");
    assert.equal(
      playback.inSync,
      true,
      "the accepted preference survives the restart"
    );
    assert.deepEqual(
      playback.outputs,
      [],
      "output assignments remain runtime-only"
    );
    assert.deepEqual(
      restored.state.liveSources,
      [],
      "publication and admission are not restored"
    );
    resultOk(
      await restored.command({
        type: "output",
        deviceId: restored.id,
        level: 80,
      })
    );
    resultOk(
      await restored.command({
        type: "output",
        deviceId: other.id,
        level: 80,
      })
    );
    f.answerUploads(publisher);
    resultOk(
      await publisher.command({
        type: "publishLive",
        sourceId: "new-capture",
        uploadToken: f.uploadToken,
        kind: "screen",
        audio: true,
        video: true,
      })
    );
    resultOk(
      await restored.command({ type: "playLive", sourceId: "new-capture" })
    );
    await until(
      () =>
        restored.state.playbacks?.find((item) => item.id === playbackId)
          ?.liveSourceId === "new-capture"
    );
    const admitted = present(
      present(restored.state.playbacks).find((item) => item.id === playbackId)
    );
    assert.equal(
      admitted.delivery,
      "scheduled",
      "a newly admitted relaxed capture follows the saved In sync preference"
    );
    assert.equal(admitted.outputs.length, 2);
    resultOk(await restored.command({ type: "inSync", inSync: false }));
    await until(
      () =>
        restored.state.playbacks?.find((item) => item.id === playbackId)
          ?.delivery === "webrtc"
    );
    await f.restart();
    const disabled = await f.connect(1);
    assert.equal(
      disabled.state.playbacks?.find((item) => item.id === playbackId)?.inSync,
      undefined,
      "turning the preference off persists too"
    );
  }
);
