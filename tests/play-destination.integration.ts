import { test } from "node:test";
import assert from "node:assert/strict";
import { applyUndo, undoPlan } from "../src/client/session/undo";
import { liveFixture, until } from "./live-input.fixture";

// Play and Resume go to this device by default; a place picked in Play on or Where it plays is this window's choice
// until it picks again; looking at another Playback never changes it (docs/architecture.md "Playbacks").

type Fixture = Awaited<ReturnType<typeof liveFixture>>;
type Client = Fixture["receiver"];
const lend = { type: "sharing", sharing: { audio: true, video: true } } as const;
const entry = (f: Fixture, id: string) => ({ id, title: id, source: `${f.hub.origin}/api/health` });
const play = (f: Fixture, client: Client, id: string, deviceId?: string) =>
  client.command({
    type: "enqueue",
    entry: entry(f, id),
    playNow: true,
    ...(deviceId ? { deviceId } : {}),
  });
const playingIn = (client: Client, id: string) =>
  client.state.playbacks?.find((playback) => playback.title === id);
const devicesOf = (client: Client, id: string) =>
  playingIn(client, id)?.outputs.map((output) => output.deviceId);
const shares = (client: Client) =>
  client.state.playbacks?.filter((playback) => playback.liveSourceId === "screen") ?? [];

test(
  "Play goes to this device; looking at another Playback keeps it there; Play on picks a place until it picks again",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      const other = await f.connect(2, "&audio=1&video=1");
      assert.equal((await play(f, other, "radio", other.id)).ok, true);
      await until(() => !!playingIn(f.receiver, "radio"));
      assert.equal(f.receiver.state.controlling, f.receiver.id);

      // Its picture in the strip: the window looks at it, and Play still goes to this device.
      const radio = playingIn(f.receiver, "radio")!.id;
      assert.equal(
        (await f.receiver.command({ type: "selectPlayback", playbackId: radio })).ok,
        true,
      );
      await until(() => f.receiver.state.playback === radio);
      assert.equal(f.receiver.state.controlling, f.receiver.id);
      assert.equal((await play(f, f.receiver, "film")).ok, true);
      await until(() => !!playingIn(f.receiver, "film"));
      assert.deepEqual(devicesOf(f.receiver, "film"), [f.receiver.id]);
      assert.deepEqual(devicesOf(f.receiver, "radio"), [other.id]);
      assert.equal(f.receiver.state.playback, playingIn(f.receiver, "film")!.id);

      // A place picked in Play on stays this window's choice, through Stop, until it picks again.
      assert.equal((await play(f, f.receiver, "song", other.id)).ok, true);
      await until(() => !!playingIn(f.receiver, "song"));
      assert.equal(f.receiver.state.controlling, other.id);
      assert.equal(
        (
          await f.receiver.command({
            type: "stop",
            playbackId: f.receiver.state.player.playbackId!,
          })
        ).ok,
        true,
      );
      await until(() => !playingIn(f.receiver, "song") || f.receiver.state.playback !== radio);
      assert.equal(f.receiver.state.controlling, other.id);
      assert.equal((await play(f, f.receiver, "next")).ok, true);
      await until(() => !!playingIn(f.receiver, "next"));
      assert.deepEqual(devicesOf(f.receiver, "next"), [other.id]);
      assert.equal((await play(f, f.receiver, "home", f.receiver.id)).ok, true);
      await until(() => f.receiver.state.controlling === f.receiver.id);
    } finally {
      await f.close();
    }
  },
);

test(
  "a sharer's Play stays on its own device while it turns on receivers, and never ends its share",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.receiver.command(lend);
      const other = await f.connect(2, "&audio=1&video=1");
      assert.equal((await play(f, f.publisher, "film")).ok, true);
      await until(() => !!playingIn(f.publisher, "film"));
      assert.equal(
        (await f.publisher.command({ type: "output", deviceId: other.id, level: 30 })).ok,
        true,
      );
      await until(() => devicesOf(f.publisher, "film")?.length === 2);
      // Other plays the share where it plays with the sharer, which is held out of that playback.
      await f.publish("screen");
      assert.equal((await other.command({ type: "playLive", sourceId: "screen" })).ok, true);
      await until(() =>
        shares(f.publisher).some((playback) => playback.held?.deviceId === f.publisher.id),
      );
      // The sharer's Play starts on it alone, and the share plays on.
      assert.equal((await play(f, f.publisher, "later")).ok, true);
      await until(() => !!playingIn(f.publisher, "later"));
      assert.deepEqual(devicesOf(f.publisher, "later"), [f.publisher.id]);
      assert.deepEqual(
        shares(f.publisher).map((playback) => playback.outputs.map((output) => output.deviceId)),
        [[other.id]],
      );
      // Turned on from its share's Where it plays: the sharer looks at it, and its Play is still its own.
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.receiver.id,
          })
        ).ok,
        true,
      );
      await until(() => shares(f.publisher)[0]?.outputs.length === 2);
      assert.equal(f.publisher.state.controlling, f.publisher.id);
      assert.equal(f.publisher.state.liveSources?.length, 1);
    } finally {
      await f.close();
    }
  },
);

test(
  "a receiver's Stop takes only this device off a share, says so, and its Undo plays it here again",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.receiver.command(lend);
      const other = await f.connect(2, "&audio=1&video=1");
      await f.publish("screen");
      for (const device of [f.receiver.id, other.id])
        assert.equal(
          (await f.publisher.command({ type: "playLive", sourceId: "screen", deviceId: device }))
            .ok,
          true,
        );
      await until(() => f.receiver.state.outputs?.length === 2);
      const before = f.receiver.state;
      const stop = { type: "stop", playbackId: before.player.playbackId! } as const;
      assert.equal((await f.receiver.command(stop)).ok, true);
      await until(
        () =>
          shares(other)[0]
            ?.outputs.map((output) => output.deviceId)
            .join() === other.id &&
          !f.receiver.state.outputs?.some((output) => output.deviceId === f.receiver.id),
      );
      assert.notEqual(shares(other)[0]?.status, "stopped");
      // This device no longer looks at the share it stopped, whose Stop would stop it everywhere.
      await until(() => f.receiver.state.playback === null);
      assert.equal(f.receiver.state.liveSources?.length, 1);
      const plan = undoPlan(stop, before, f.receiver.state, f.receiver.id);
      assert.equal(plan?.text, "Stopped on this device. It's still in Shared sources.");
      await applyUndo(
        plan!,
        async (action) => {
          const result = await f.receiver.command(action);
          assert.equal(result.ok, true, result.error);
        },
        () => f.receiver.state,
      );
      await until(() =>
        [f.receiver.id, other.id].every((id) =>
          shares(other)[0]?.outputs.some((output) => output.deviceId === id),
        ),
      );

      // The sharer's Stop stops it on every device.
      assert.equal(
        (
          await f.publisher.command({
            type: "stop",
            playbackId: f.publisher.state.player.playbackId!,
          })
        ).ok,
        true,
      );
      await until(() => !shares(other).some((playback) => playback.outputs.length));
    } finally {
      await f.close();
    }
  },
);

test(
  "the sharer turns on a screen beside a device that plays its share privately, which stays private",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      const other = await f.connect(2, "&audio=1&video=1");
      await f.publish("screen");
      assert.equal(
        (
          await f.receiver.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.receiver.id,
          })
        ).ok,
        true,
      );
      await until(() => shares(f.publisher).length === 1);
      const privately = f.receiver.state.playback;
      const result = await f.publisher.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: other.id,
      });
      assert.equal(result.ok, true, result.error);
      await until(() => shares(f.publisher).length === 2);
      // The receiver's playback is still its own: only it plays there, and others see it as private.
      assert.deepEqual(
        f.receiver.state.outputs?.map((output) => output.deviceId),
        [f.receiver.id],
      );
      assert.equal(f.receiver.state.playback, privately);
      assert.equal(
        other.state.playbacks?.find((playback) => playback.id === privately)?.private,
        true,
      );
      // The sharer sees both of its receivers.
      assert.deepEqual(
        shares(f.publisher)
          .flatMap((playback) => playback.outputs.map((output) => output.deviceId))
          .sort(),
        [f.receiver.id, other.id].sort(),
      );
      assert.equal(f.publisher.state.controlling, f.publisher.id);
    } finally {
      await f.close();
    }
  },
);

test(
  "Play of a picture-only share on a device that plays sound only shows it there",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      assert.equal((await play(f, f.receiver, "radio")).ok, true);
      await until(() => !!playingIn(f.receiver, "radio"));
      assert.equal(
        (await f.receiver.command({ type: "output", deviceId: f.receiver.id, picture: false })).ok,
        true,
      );
      await until(() => f.receiver.state.outputs?.[0]?.picture === false);
      await f.publish("screen", "screen", false);
      const result = await f.receiver.command({ type: "playLive", sourceId: "screen" });
      assert.equal(result.ok, true, result.error);
      await until(() =>
        shares(f.receiver).some((playback) =>
          playback.outputs.some((output) => output.deviceId === f.receiver.id && output.picture),
        ),
      );
    } finally {
      await f.close();
    }
  },
);
