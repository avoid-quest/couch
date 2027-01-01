import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { helper, startHelpers } from "../src/server/helpers";
import type { PlaybackCommand } from "../src/shared/protocol";
import {
  atOnce,
  liveFixture as createLiveFixture,
  until,
} from "./live-input.fixture";

async function liveFixture({
  askEveryDevice = true,
  ...options
}: { local?: boolean; askEveryDevice?: boolean; extraDevices?: number } = {}) {
  const fixture = await createLiveFixture(options);
  startHelpers(join(dirname(fixture.databasePath), "helpers"));
  const helpers = await Promise.allSettled([helper("ffmpeg")]);
  assert.deepEqual(
    helpers[0],
    { status: "fulfilled", value: fixture.executable },
    "only this fixture's encoder is selected"
  );
  if (askEveryDevice) {
    const host = await fixture.connect(-1);
    assert.equal(
      (await host.command({ type: "askEveryDevice", enabled: true })).ok,
      true
    );
    await until(() => fixture.publisher.state.askEveryDevice === true);
    host.socket.close();
  }
  return fixture;
}

type Fixture = Awaited<ReturnType<typeof liveFixture>>;
type Client = Fixture["receiver"];
type Load = Extract<PlaybackCommand, { type: "load" }>;
const loads = (client: Client) =>
  client.messages.flatMap((message) =>
    message.type === "player" && message.command.type === "load"
      ? [message.command]
      : []
  );
const direct = (load: Load | undefined) =>
  !!load && "livePeerId" in load && load.follow === undefined;
const receivers = (client: Client) =>
  client.state.outputs?.map((output) => output.deviceId);
const sharedPlaybacks = (client: Client, sourceId = "screen") =>
  client.state.playbacks?.filter(
    (playback) => playback.liveSourceId === sourceId
  ) ?? [];
function assertPrivateScreen(viewer: Client, receiver: Client) {
  const id = receiver.state.playback;
  assert.ok(sharedPlaybacks(receiver).some((playback) => playback.id === id));
  const summary = viewer.state.playbacks?.find(
    (playback) => playback.id === id
  );
  assert.ok(summary?.private);
  assert.equal(summary.liveSourceId, undefined);
  assert.equal(summary.title, undefined);
  assert.equal(summary.thumbnail, undefined);
}
const consent = (client: Client, id: string) =>
  client.state.devices?.find((device) => device.id === id)?.sharing;
const lastCommand = (client: Client) =>
  client.messages
    .flatMap((message) =>
      message.type === "player" && message.command.type !== "volume"
        ? [message.command.type]
        : []
    )
    .at(-1);
const ordinary = (f: Fixture, id: string) => ({
  id,
  title: id,
  source: `${f.hub.origin}/api/health`,
});
const titles = (client: Client) =>
  client.state.queue.map((entry) => entry.title);
const playingNow = (client: Client) =>
  client.state.queue.find((entry) => entry.id === client.state.currentEntryId)
    ?.title;

void test(
  "closing the publishing socket without Stop sharing removes its sources, even across a same-device reconnect",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture({ askEveryDevice: false });
    try {
      await f.publish("screen");
      await f.receiver.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.receiver.id,
      });
      await until(() => !!f.receiver.load());
      const reloaded = await f.connect(0);
      f.publisher.socket.terminate();
      await until(() =>
        [f.receiver, reloaded].every(
          (client) =>
            !client.state.liveSources?.length && !sharedPlaybacks(client).length
        )
      );
      const reconnected = await f.connect(0);
      assert.deepEqual(reconnected.state.liveSources, []);
      assert.equal(
        (
          await reconnected.command({
            type: "publishLive",
            sourceId: "new-screen",
            uploadToken: f.uploadToken,
            kind: "screen",
            audio: true,
            video: true,
          })
        ).ok,
        true
      );
      await until(() => f.receiver.state.liveSources?.length === 1);
      assert.deepEqual(
        f.receiver.state.liveSources?.map((source) => source.id),
        ["new-screen"]
      );
      reloaded.socket.close();
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: false, video: false },
      });
      assert.deepEqual(
        f.receiver.state.liveSources?.map((source) => source.id),
        ["new-screen"]
      );
      reconnected.socket.terminate();
      await until(() => !f.receiver.state.liveSources?.length);
    } finally {
      await f.close();
    }
  }
);

void test(
  "two devices using Play on This device share one playback and a repeat does not restart it",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("screen");
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });
      await f.receiver.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.receiver.id,
      });
      await until(() => direct(f.receiver.load()));
      const first = f.receiver.state.playback,
        load = f.receiver.load();
      assert.equal(
        (
          await f.receiver.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.receiver.id,
          })
        ).ok,
        true
      );
      assert.equal(
        f.receiver.load(),
        load,
        "Play on a device already receiving the source keeps its transport"
      );
      const other = await f.connect(2);
      assert.equal(
        (
          await other.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: other.id,
          })
        ).ok,
        true
      );
      await until(() => other.state.playback === first && !!other.load());
      assert.equal(sharedPlaybacks(other).length, 1);
      assert.deepEqual(
        receivers(other)?.sort(),
        [f.receiver.id, other.id].sort()
      );
      for (const client of [f.receiver, other])
        assert.deepEqual(
          consent(other, client.id),
          client === other
            ? { audio: false, video: false }
            : { audio: true, video: true },
          "joining grants nothing"
        );
      assert.equal(
        (
          await f.receiver.command({
            type: "output",
            deviceId: other.id,
            level: 0,
          })
        ).ok,
        false
      );
      assert.equal(
        (
          await f.receiver.command({
            type: "volume",
            deviceId: other.id,
            volume: 90,
          })
        ).ok,
        false
      );
      assert.equal(
        (await other.command({ type: "output", deviceId: other.id, level: 20 }))
          .ok,
        true,
        "a receiver adjusts its own output"
      );
      assert.equal(
        f.receiver.state.outputs?.find((output) => output.deviceId === other.id)
          ?.local,
        true
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "joining a private playback is refused and changes nothing, so it gives no control of it",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("screen");
      await f.receiver.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.receiver.id,
      });
      await until(() => direct(f.receiver.load()));
      f.receiver.report();
      await until(() => f.receiver.state.player.status === "playing");
      const other = await f.connect(2);
      const { playbackId } = f.receiver.state.player;
      const before = {
        outputs: f.receiver.state.outputs,
        queue: f.receiver.state.queue,
        current: f.receiver.state.currentEntryId,
        load: f.receiver.load(),
        messages: f.receiver.messages.length,
      };
      assert.equal(
        (await other.command({ type: "stop", playbackId: playbackId! })).ok,
        false
      );
      for (const action of [
        { type: "playLive", sourceId: "screen", deviceId: other.id },
        { type: "playLive", sourceId: "screen" },
      ] as const) {
        const join = await other.command(action);
        assert.equal(join.ok, false, "deviceId" in action ? "Play on" : "Play");
        assert.equal(
          join.error,
          "Screen is private on Receiver. Other can join once others may play there."
        );
      }
      assert.equal(
        (await other.command({ type: "stop", playbackId: playbackId! })).ok,
        false,
        "a refused join leaves Stop refused"
      );
      assert.equal(
        (await other.command({ type: "next", playbackId: playbackId! })).ok,
        false
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual(
        {
          outputs: f.receiver.state.outputs,
          queue: f.receiver.state.queue,
          current: f.receiver.state.currentEntryId,
          load: f.receiver.load(),
          messages: f.receiver.messages.filter(
            (message) => message.type === "player"
          ).length,
        },
        {
          ...before,
          messages: f.receiver.messages
            .slice(0, before.messages)
            .filter((message) => message.type === "player").length,
        }
      );
      assert.equal(f.receiver.state.player.status, "playing");
      assertPrivateScreen(other, f.receiver);
      assert.equal(
        other.state.playback,
        null,
        "Other has nothing of Receiver's to view"
      );
      assert.deepEqual(consent(other, f.receiver.id), {
        audio: false,
        video: false,
      });
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.publisher.id,
          })
        ).ok,
        true
      );
      await until(() =>
        sharedPlaybacks(other).some(
          (item) => item.id === f.publisher.state.playback
        )
      );
      assertPrivateScreen(other, f.receiver);
      assert.match(
        (
          await other.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: other.id,
          })
        ).error!,
        /is private on Receiver/
      );
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.receiver.id,
          })
        ).ok,
        false
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Stop ends reception and keeps capture; Stop sharing ends the source everywhere",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("screen");
      await f.receiver.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.receiver.id,
      });
      await until(() => direct(f.receiver.load()));
      assert.equal(
        (
          await f.receiver.command({
            type: "stop",
            playbackId: f.receiver.load()!.playbackId,
          })
        ).ok,
        true
      );
      await until(() => lastCommand(f.receiver) === "stop");
      assert.equal(
        f.receiver.state.liveSources?.length,
        1,
        "Stop leaves capture running"
      );
      const before = loads(f.receiver).length;
      assert.equal(
        (
          await f.receiver.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.receiver.id,
          })
        ).ok,
        true
      );
      await until(
        () => loads(f.receiver).length > before && direct(f.receiver.load())
      );
      assert.equal(
        (await f.publisher.command({ type: "endLive", sourceId: "screen" })).ok,
        true
      );
      await until(
        () =>
          !f.receiver.state.liveSources?.length &&
          !sharedPlaybacks(f.receiver).length
      );
      assert.equal(lastCommand(f.receiver), "stop");
    } finally {
      await f.close();
    }
  }
);

void test(
  "unpairing a held publisher retires its output, and the remaining receiver plays the next item",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });
      await f.publish("screen");
      await f.publisher.command({
        type: "enqueue",
        entry: ordinary(f, "movie"),
        playNow: true,
        deviceId: f.publisher.id,
      });
      await until(() => !!f.publisher.load());
      await f.publisher.command({
        type: "output",
        deviceId: f.receiver.id,
        picture: true,
        level: 50,
      });
      await f.publisher.command({
        type: "playLive",
        sourceId: "screen",
        playNow: false,
      });
      await f.publisher.command({
        type: "enqueue",
        entry: ordinary(f, "after"),
      });
      await f.publisher.command({
        type: "next",
        playbackId: f.publisher.state.player.playbackId!,
      });
      await until(
        () =>
          playingNow(f.receiver) === "Screen" &&
          receivers(f.receiver)?.join() === f.receiver.id
      );
      const removal = await fetch(
        `${f.hub.origin}/api/devices/${f.publisher.id}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${"h".repeat(64)}` },
        }
      );
      assert.equal(removal.status, 200);
      await until(() => !f.receiver.state.liveSources?.length);
      const play = await f.receiver.command({ type: "play", entryId: "after" });
      assert.equal(play.ok, true, play.error ?? "");
      await until(
        () =>
          playingNow(f.receiver) === "after" &&
          f.receiver.load()?.source === `${f.hub.origin}/api/health`
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(f.receiver.state.player.error ?? null, null);
      assert.notEqual(f.receiver.state.player.status, "unavailable");
      assert.deepEqual(receivers(f.receiver), [f.receiver.id]);
    } finally {
      await f.close();
    }
  }
);

void test(
  "Play on a receiver whose playback holds a private publisher starts without it, and leaves it held there",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });
      await f.publish("screen");
      await f.publisher.command({
        type: "enqueue",
        entry: ordinary(f, "movie"),
        playNow: true,
        deviceId: f.publisher.id,
      });
      await until(() => !!f.publisher.load());
      await f.publisher.command({
        type: "output",
        deviceId: f.receiver.id,
        picture: true,
        level: 50,
      });
      await f.publisher.command({
        type: "playLive",
        sourceId: "screen",
        playNow: false,
      });
      await f.publisher.command({
        type: "next",
        playbackId: f.publisher.state.player.playbackId!,
      });
      await until(
        () =>
          playingNow(f.receiver) === "Screen" &&
          receivers(f.receiver)?.join() === f.receiver.id
      );
      const screen = f.receiver.state.playback;
      const other = await f.connect(2);
      const played = await other.command({
        type: "enqueue",
        entry: ordinary(f, "clip"),
        playNow: true,
        deviceId: f.receiver.id,
      });
      assert.equal(played.ok, true, played.error ?? "");
      await until(() => playingNow(other) === "clip");
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.notEqual(other.state.playback, screen);
      assert.deepEqual(receivers(other), [f.receiver.id]);
      assert.equal(
        f.publisher.state.playbacks?.find((playback) => playback.id === screen)
          ?.held?.deviceId,
        f.publisher.id
      );
    } finally {
      await f.close();
    }
  }
);

void test("a publisher that comes back without sharing its outputs takes a private share from everybody's sight at once", async () => {
  const f = await liveFixture();
  try {
    await f.publisher.command({
      type: "sharing",
      sharing: { audio: true, video: true },
    });
    await f.publish("screen");
    const other = await f.connect(2),
      does = async (
        page: typeof other,
        action: Parameters<typeof other.command>[0]
      ) => {
        const { ok, error } = await page.command(action);
        assert.equal(ok, true, error ?? "");
      };
    await does(other, {
      type: "enqueue",
      entry: ordinary(f, "movie"),
      playNow: true,
      deviceId: f.publisher.id,
    });
    await until(() => !!f.publisher.load());
    await does(f.receiver, {
      type: "output",
      deviceId: f.receiver.id,
      picture: true,
    });
    await does(other, { type: "playLive", sourceId: "screen", playNow: false });
    await does(other, {
      type: "next",
      playbackId: other.state.player.playbackId!,
    });
    const share = () =>
      other.state.playbacks?.find(
        ({ liveSourceId }) => liveSourceId === "screen"
      );
    await until(() => share()?.held?.deviceId === f.publisher.id);
    const { id } = share()!;
    await f.connect(0, "&audio=0&video=0");
    await atOnce(other, () => {
      const left = other.state.playbacks?.find(
        (playback) => playback.id === id
      );
      return !!left?.private && !left.held;
    });
  } finally {
    await f.close();
  }
});

void test("a page plays elsewhere at once as the device it would play on opens or closes", async () => {
  const f = await liveFixture();
  try {
    await f.receiver.command({
      type: "sharing",
      sharing: { audio: true, video: true },
    });
    const other = await f.connect(2);
    assert.equal(other.state.playsOn?.deviceId, other.id);
    const { ok, error } = await other.command({
      type: "enqueue",
      entry: ordinary(f, "song"),
      playNow: true,
      deviceId: f.receiver.id,
    });
    assert.equal(ok, true, error ?? "");
    await other.command({ type: "remove", entryId: "song" });
    await until(() => !other.state.playbacks?.length);
    assert.equal(other.state.controlling, f.receiver.id);
    f.receiver.socket.close();
    await atOnce(other, () => other.state.playsOn?.deviceId === other.id);
    await f.connect(1, "&audio=1&video=1");
    await atOnce(other, () => other.state.playsOn?.deviceId === f.receiver.id);
  } finally {
    await f.close();
  }
});

void test("a share that waits for a device stays with who shares and who received it, not with who stopped something else", async () => {
  const f = await liveFixture({ askEveryDevice: false });
  try {
    const laptop = await f.connect(2, "&audio=1&video=1");
    await f.publish("screen");
    const to = {
      type: "playLive",
      sourceId: "screen",
      deviceId: f.receiver.id,
    } as const;
    assert.equal((await f.receiver.command(to)).ok, true);
    await until(() => receivers(f.receiver)?.join() === f.receiver.id);
    const share = f.receiver.state.playback;
    const played = await laptop.command({
      type: "enqueue",
      entry: ordinary(f, "film"),
      playNow: true,
    });
    assert.equal(played.ok, true, played.error);
    await until(() => !!laptop.load());
    const off = {
      type: "output",
      deviceId: f.receiver.id,
      picture: false,
      level: 0,
    } as const;
    assert.equal(
      (await f.receiver.command({ ...off, playbackId: share! })).ok,
      true
    );
    await until(() => sharedPlaybacks(laptop)[0]?.outputs.length === 0);
    for (const client of [f.publisher, f.receiver])
      assert.equal(client.state.playback, share);

    laptop.report({
      playbackId: laptop.load()!.playbackId,
      status: "ended",
      position: 9,
      duration: 9,
    });
    await until(() => laptop.state.playbacks?.length === 1);
    assert.equal(laptop.state.playback, null);
    const queued = await laptop.command({
      type: "enqueue",
      entry: ordinary(f, "song"),
    });
    assert.equal(queued.ok, true, queued.error);
    await until(() => titles(laptop).join() === "song");
    assert.equal(titles(f.publisher).length, 1);
    const added = await f.receiver.command({
      type: "enqueue",
      entry: ordinary(f, "mine"),
    });
    assert.equal(added.ok, true, added.error);
    await until(() => titles(f.receiver).join() === "mine");
    assert.equal(titles(f.publisher).length, 1);
  } finally {
    await f.close();
  }
});

void test("who plays in a group hears at once that one of its speakers went", async () => {
  const f = await liveFixture();
  try {
    await f.receiver.command({
      type: "enqueue",
      entry: ordinary(f, "song"),
      playNow: true,
      deviceId: f.receiver.id,
    });
    await until(() => !!f.receiver.load());
    const speaker = await f.connect(2, "&audio=1&video=1"),
      { ok, error } = await f.receiver.command({
        type: "output",
        deviceId: speaker.id,
        picture: false,
        level: 80,
      });
    assert.equal(ok, true, error ?? "");
    await until(() =>
      f.receiver.state.playbacks!.some(
        ({ delivery, outputs }) =>
          delivery === "scheduled" && outputs.length === 2
      )
    );
    speaker.socket.close();
    await atOnce(
      f.receiver,
      () =>
        !f.receiver.state.devices!.find(({ id }) => id === speaker.id)!.online
    );
  } finally {
    await f.close();
  }
});

void test("a publisher that joins a Live takes a private share from everybody's sight at once", async () => {
  const f = await liveFixture({ extraDevices: 1 });
  const joins = async (page: typeof f.receiver, sourceId: string) => {
    const { ok, error } = await page.command({
      type: "playLive",
      sourceId,
      deviceId: page.id,
    });
    assert.equal(ok, true, error ?? "");
  };
  try {
    await f.publisher.command({
      type: "sharing",
      sharing: { audio: true, video: true },
    });
    await f.publish("screen");
    await joins(f.publisher, "screen");
    await joins(f.receiver, "screen");
    const other = await f.connect(2),
      listener = await f.connect(3),
      host = await f.connect(-1),
      share = () =>
        other.state.playbacks?.find(
          ({ id }) => id === f.receiver.state.playback
        );
    await until(() => !!share() && !share()!.private);
    const { ok } = await host.command({
      type: "publishLive",
      sourceId: "concert",
      uploadToken: "1".repeat(64),
      kind: "microphone",
      audio: true,
      video: false,
      audioDelivery: "pcm",
      intent: "live",
    });
    assert.equal(ok, true);
    await joins(listener, "concert");
    await joins(f.publisher, "concert");
    await atOnce(other, () => !!share()?.private);
  } finally {
    await f.close();
  }
});

void test(
  "a private receiver joining the publisher's waiting playback leaves the publisher in control of it, and no further",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("screen");
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.publisher.id,
          })
        ).ok,
        true
      );
      await until(() => !!f.publisher.state.playback);
      const waiting = f.publisher.state.playback;
      const joined = await f.receiver.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.receiver.id,
      });
      assert.equal(joined.ok, true, joined.error ?? "");
      await until(() => direct(f.receiver.load()));
      f.receiver.report();
      await until(() => f.publisher.state.player.status === "playing");
      assert.equal(f.receiver.state.playback, waiting);
      assert.equal(f.publisher.state.playback, waiting);
      assert.deepEqual(titles(f.publisher), ["Screen"]);
      const pause = await f.publisher.command({
        type: "pause",
        playbackId: f.publisher.state.player.playbackId!,
        paused: true,
      });
      assert.equal(pause.ok, true, pause.error ?? "");
      await until(() => lastCommand(f.receiver) === "pause");
      assert.deepEqual(consent(f.publisher, f.receiver.id), {
        audio: false,
        video: false,
      });
      assert.equal(
        (
          await f.publisher.command({
            type: "output",
            deviceId: f.receiver.id,
            level: 0,
          })
        ).ok,
        false
      );
      assert.equal(
        (
          await f.publisher.command({
            type: "volume",
            deviceId: f.receiver.id,
            volume: 90,
          })
        ).ok,
        false
      );
      assert.equal(
        (await f.publisher.command({ type: "solo", deviceId: f.receiver.id }))
          .ok,
        false
      );
      assert.deepEqual(receivers(f.publisher), [f.receiver.id]);
      const other = await f.connect(2);
      assert.match(
        (
          await other.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: other.id,
          })
        ).error!,
        /is private on Receiver/
      );
      assert.equal(
        (
          await other.command({
            type: "stop",
            playbackId: f.publisher.state.player.playbackId!,
          })
        ).ok,
        false
      );
      assert.deepEqual(receivers(f.publisher), [f.receiver.id]);
    } finally {
      await f.close();
    }
  }
);

void test(
  "capture alone gives the publisher no control of a separate private playback of its source",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("screen");
      await f.receiver.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.receiver.id,
      });
      await until(() => direct(f.receiver.load()));
      f.receiver.report();
      await until(() => f.receiver.state.player.status === "playing");
      const { playbackId } = f.receiver.state.player;
      assert.equal(f.publisher.state.playback, null);
      assert.equal(
        (
          await f.publisher.command({
            type: "pause",
            playbackId: playbackId!,
            paused: true,
          })
        ).ok,
        false
      );
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.publisher.id,
          })
        ).ok,
        true
      );
      await until(() =>
        sharedPlaybacks(f.publisher).some(
          (item) => item.id === f.publisher.state.playback
        )
      );
      assert.notEqual(f.publisher.state.playback, f.receiver.state.playback);
      const seen = f.publisher.state.playbacks?.find(
        (item) => item.id === f.receiver.state.playback
      );
      assert.ok(seen?.private);
      assert.equal(seen.liveSourceId, "screen");
      assert.equal(seen.title, undefined);
      assert.equal(seen.thumbnail, undefined);
      assert.equal(
        seen.outputs.find((output) => output.deviceId === f.receiver.id)?.state,
        "playing"
      );
      const other = await f.connect(2);
      await until(() => !!other.state.playbacks?.length);
      assertPrivateScreen(other, f.receiver);
      assert.equal(
        (await f.publisher.command({ type: "stop", playbackId: playbackId! }))
          .ok,
        false
      );
      assert.equal(f.receiver.state.player.status, "playing");
    } finally {
      await f.close();
    }
  }
);
