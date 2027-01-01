import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { liveFixture, until } from "./live-input.fixture";
import type { WholeMessage } from "./whole-state.fixture";
import { youtubeFixture } from "./youtube.fixture";

async function fixture(t: TestContext) {
  const youtube = youtubeFixture(t, "Programme", 60, { separate: true });
  const f = await liveFixture({ extraDevices: 1 });
  t.after(async () => {
    assert.deepEqual(
      await f.close(),
      { children: [], workers: [] },
      "all owned children and workers retire before forced cleanup"
    );
  });
  const other = await f.connect(2, "&audio=1"),
    screen = await f.connect(3, "&video=1&vp9=1");
  assert.equal(
    (
      await f.receiver.command({
        type: "enqueueWeb",
        entryId: "programme",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        playNow: true,
      })
    ).ok,
    true
  );
  await until(() => !!f.receiver.load());
  f.receiver.report({ status: "playing", duration: 60 });
  await f.speaker(1);
  await f.speaker(2);
  assert.equal(
    (
      await f.receiver.command({
        type: "output",
        deviceId: other.id,
        level: 80,
      })
    ).ok,
    true
  );
  await until(
    () =>
      f.heard(1) > 0 &&
      f.heard(2) > 0 &&
      f.receiver.state.player.status === "playing"
  );
  return {
    ...f,
    screen,
    other,
    pictures: youtube.pictures,
    fail: () => youtube.refusePicture(true),
    recover: () => youtube.refusePicture(false),
  };
}

const loads = (messages: WholeMessage[]) =>
  messages.filter(
    (message) => message.type === "player" && message.command.type === "load"
  ).length;

void test(
  "a screen preparation failure stays on that output while healthy sound continues, and picture retry clears it",
  { timeout: 20_000 },
  async (t) => {
    const f = await fixture(t),
      before = f.heard(2);
    f.fail();
    assert.equal(
      (
        await f.receiver.command({
          type: "output",
          deviceId: f.screen.id,
          picture: true,
        })
      ).ok,
      true
    );
    await until(
      () =>
        !!f.receiver.state.outputs?.find(
          (output) => output.deviceId === f.screen.id
        )?.error
    );
    assert.equal(
      f.receiver.state.outputs!.find(
        (output) => output.deviceId === f.screen.id
      )!.error,
      "YouTube doesn't offer this in a way Couch can play.",
      "retain the resolver's public error rather than exposing raw extractor diagnostics"
    );
    assert.equal(f.receiver.state.player.error, null);
    assert.equal(f.receiver.state.player.status, "playing");
    await until(() => f.heard(2) > before);
    assert.equal(
      f.receiver.state.outputs!.find(
        (output) => output.deviceId === f.other.id
      )!.error,
      undefined
    );
    const attempts = f.pictures().length;
    assert.equal(
      (await f.receiver.command({ type: "inSync", inSync: false })).ok,
      true
    );
    assert.equal(
      f.pictures().length,
      attempts,
      "unrelated reconciliation retains the actionable error instead of retrying silently"
    );
    f.recover();
    assert.equal(
      (
        await f.receiver.command({
          type: "output",
          deviceId: f.screen.id,
          picture: false,
        })
      ).ok,
      true
    );
    assert.equal(
      f.receiver.state.outputs?.find(
        (output) => output.deviceId === f.screen.id
      )?.error,
      undefined
    );
    assert.equal(
      (
        await f.receiver.command({
          type: "output",
          deviceId: f.screen.id,
          picture: true,
        })
      ).ok,
      true
    );
    await until(() => loads(f.screen.messages) === 1);
    assert.equal(
      f.receiver.state.outputs?.find(
        (output) => output.deviceId === f.screen.id
      )?.error,
      undefined
    );
  }
);

void test(
  "a screen that can't show its picture says why while the sound plays on, until it plays",
  { timeout: 20_000 },
  async (t) => {
    const f = await fixture(t);
    const output = () =>
      f.receiver.state.outputs?.find(
        ({ deviceId }) => deviceId === f.screen.id
      );
    await f.receiver.command({
      type: "output",
      deviceId: f.screen.id,
      picture: true,
    });
    await until(() => loads(f.screen.messages) === 1);
    f.screen.report({
      status: "error",
      error: "This doesn't play here. Try it on another device.",
    });
    await until(() => output()?.state === "cant-play");
    assert.equal(
      output()!.error,
      "This doesn't play here. Try it on another device."
    );
    assert.equal(f.receiver.state.player.status, "playing");
    f.screen.report({ status: "playing", error: null });
    await until(() => output()?.state === "playing");
    assert.equal(output()!.error, undefined);
  }
);

void test(
  "Move here to a screen that can't show the picture is refused, and the others play on",
  { timeout: 20_000 },
  async (t) => {
    const f = await fixture(t);
    f.fail();
    await f.receiver.command({
      type: "output",
      deviceId: f.screen.id,
      picture: true,
    });
    const failed = () =>
      !!f.receiver.state.outputs?.find(
        ({ deviceId }) => deviceId === f.screen.id
      )?.error;
    await until(failed);
    const moved = await f.receiver.command({
      type: "solo",
      deviceId: f.screen.id,
    });
    assert.equal(moved.ok, false);
    assert.equal(f.receiver.state.outputs?.length, 3);
    assert.equal(f.receiver.state.player.status, "playing");
    const before = f.heard(2);
    await until(() => f.heard(2) > before + 2);
  }
);
