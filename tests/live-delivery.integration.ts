import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

import { sendspinGroup } from "../src/server/sendspin-group";
import type { PlaybackCommand } from "../src/shared/protocol";
import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present, statusOf, firstOf } from "./values.fixture";

type Fixture = Awaited<ReturnType<typeof liveFixture>>;
type Receiver = Fixture["receiver"];
type Load = Extract<PlaybackCommand, { type: "load" }>;
const loads = (receiver: Receiver) =>
  receiver.messages.flatMap((message) =>
    message.type === "player" && message.command.type === "load"
      ? [message.command]
      : []
  );
const rtc = (load: Load, sourceId = "screen") => {
  assert.ok(
    "livePeerId" in load && typeof load.livePeerId === "string",
    "Direct live playback must load RTC"
  );
  assert.ok("liveSourceId" in load && load.liveSourceId === sourceId);
  assert.equal(load.follow, undefined);
  return load.livePeerId;
};
const synced = (load: Load, group: string) => {
  assert.equal(
    load.hls,
    true,
    "Synced live playback must reload the normal HLS picture"
  );
  assert.equal("livePeerId" in load, false);
  assert.deepEqual(load.follow, {
    group: sendspinGroup(group),
    pts: true,
    timeline: {
      kind: "source-pts",
      generation: load.playbackId,
      mapping: "hls",
    },
  });
};
const relayed = (load: Load, receiver: Receiver) => {
  assert.equal(load.hls, true, "A relayed receiver plays the buffered stream");
  assert.equal("livePeerId" in load, false);
  assert.equal(load.follow, undefined, "it follows no group clock");
  assert.ok(
    load.source.includes(`/${receiver.id}/`),
    "its link names the receiver"
  );
};
const uploadRequested = (f: Fixture) =>
  f.publisher.messages.findLast((message) => message.type === "livePeers")
    ?.upload === true;
async function addOther(f: Fixture) {
  const other = await f.connect(2, "&audio=1&video=1");
  resultOk(
    await f.publisher.command({
      type: "output",
      deviceId: other.id,
      level: 50,
      picture: true,
    })
  );
  await until(() => !!other.load());
  return other;
}
async function start(f: Fixture) {
  await f.publish("screen");
  await f.receiver.command({
    type: "sharing",
    sharing: { audio: true, video: true },
  });
  resultOk(
    await f.publisher.command({
      type: "playLive",
      sourceId: "screen",
      deviceId: f.receiver.id,
    })
  );
  await until(() => !!f.receiver.load());
  rtc(present(f.receiver.load()));
  f.receiver.report();
  await until(() => f.publisher.state.player.status === "playing");
}

void test(
  "In sync moves the receivers to the synchronized group and back to RTC, encoding only meanwhile",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await start(f);
      const group = present(f.publisher.state.playback),
        entry = f.publisher.state.currentEntryId;
      await f.speaker(1);
      const other = await addOther(f);
      const before = [loads(f.receiver).length, loads(other).length];
      resultOk(await f.publisher.command({ type: "inSync", inSync: true }));
      await until(
        () =>
          loads(f.receiver).length > present(before[0]) &&
          loads(other).length > present(before[1])
      );
      for (const receiver of [f.receiver, other])
        synced(present(receiver.load()), group);
      assert.equal(
        f.publisher.state.playbacks?.find((playback) => playback.id === group)
          ?.inSync,
        true
      );
      assert.ok(uploadRequested(f), "Core asks for the recording only now");
      await until(
        () =>
          f.receiver.messages.findLast((message) => message.type === "sendspin")
            ?.listen === true
      );
      assert.equal(f.publisher.state.currentEntryId, entry);
      const back = [loads(f.receiver).length, loads(other).length];
      resultOk(await f.publisher.command({ type: "inSync", inSync: false }));
      await until(
        () =>
          loads(f.receiver).length > present(back[0]) &&
          loads(other).length > present(back[1])
      );
      for (const receiver of [f.receiver, other]) rtc(present(receiver.load()));
      await until(() => !uploadRequested(f) && !f.uploads.size);
      await until(
        () =>
          f.receiver.messages.findLast((message) => message.type === "sendspin")
            ?.listen === false
      );
      assert.equal(
        f.publisher.state.liveSources?.[0]?.id,
        "screen",
        "delivery changes must not end capture"
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "replacing Direct RTC retires its peer and later outputs receive only the current ordinary item",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await start(f);
      const peerId = rtc(present(f.receiver.load()));
      const group = present(f.publisher.state.playback);
      const source = `${f.hub.origin}/api/health`;
      await f.publisher.command({ type: "playsOn", deviceId: f.receiver.id });
      resultOk(
        await f.publisher.command({
          type: "enqueue",
          entry: { id: "next", title: "Next", source },
          playNow: true,
        })
      );
      await until(() => f.receiver.load()?.source === source);
      assert.equal("livePeerId" in present(f.receiver.load()), false);
      f.receiver.report();
      await until(() => f.publisher.state.player.status === "playing");
      const afterReplacement = f.receiver.messages.length;
      f.publisher.socket.send(
        JSON.stringify({
          type: "liveSignal",
          peerId,
          signal: { candidate: null },
        })
      );
      const other = await f.connect(2, "&audio=1&video=1");
      await f.publisher.command({
        type: "output",
        deviceId: other.id,
        level: 50,
        picture: true,
      });
      await until(() => !!other.load());
      assert.equal(present(other.load()).source, source);
      assert.equal("livePeerId" in present(other.load()), false);
      assert.deepEqual(present(other.load()).follow, {
        group: sendspinGroup(group),
        pts: false,
        timeline: {
          kind: "position",
          generation: present(other.load()).playbackId,
          mapping: "media",
        },
      });
      assert.equal(
        f.receiver.messages
          .slice(afterReplacement)
          .some((message) => "peerId" in message && message.peerId === peerId),
        false,
        "retired peer signaling must not reach the receiver"
      );
      await f.publisher.command({ type: "endLive", sourceId: "screen" });
      assert.equal(f.publisher.state.playback, group);
      assert.equal(f.publisher.state.currentEntryId, "next");
      assert.deepEqual(
        f.publisher.state.queue.map((entry) => entry.id),
        ["next"]
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "a receiver that can't connect directly plays Couch's buffered stream alone, while the other keeps its peer",
  { timeout: 15_000 },
  async (t) => {
    const lines: string[] = [];
    t.mock.method(console, "log", (line: string) => lines.push(line));
    const f = await liveFixture();
    try {
      await start(f);
      const peerId = rtc(present(f.receiver.load())),
        group = present(f.publisher.state.playback),
        entry = f.publisher.state.currentEntryId;
      const other = await addOther(f);
      const otherPeer = rtc(present(other.load())),
        before = [loads(f.receiver).length, loads(other).length];
      f.receiver.socket.send(
        JSON.stringify({
          type: "liveFailed",
          peerId,
          error:
            "No network path for live inputs. https://relay.example/session?token=private-fixture",
        })
      );
      await until(() => loads(f.receiver).length > present(before[0]));
      relayed(present(f.receiver.load()), f.receiver);
      assert.equal(
        await statusOf(fetch(present(f.receiver.load()).source)),
        200
      );
      assert.equal(
        lines.some((line) => line.includes("player error")),
        false,
        "trying the buffered route isn't a playback failure"
      );
      assert.ok(
        lines.some(
          (line) =>
            line.includes("live fallback") &&
            line.includes("No network path for live inputs.")
        ),
        "keep the direct failure as fallback diagnostics"
      );
      assert.equal(
        lines.some((line) => line.includes("private-fixture")),
        false,
        "fallback diagnostics still redact source URLs"
      );
      assert.equal(
        loads(other).length,
        before[1],
        "the healthy receiver keeps playing"
      );
      assert.equal(rtc(present(other.load())), otherPeer);
      assert.ok(uploadRequested(f));
      await until(
        () =>
          f.publisher.state.outputs?.find(
            (output) => output.deviceId === f.receiver.id
          )?.state === "relayed"
      );
      assert.notEqual(
        f.publisher.state.outputs?.find(
          (output) => output.deviceId === other.id
        )?.state,
        "relayed"
      );
      assert.deepEqual(
        f.publisher.messages
          .findLast((message) => message.type === "livePeers")
          ?.peers.map((peer) => peer.peerId),
        [otherPeer]
      );
      assert.equal(
        f.receiver.messages.some(
          (message) => message.type === "sendspin" && message.listen
        ),
        false,
        "no group forms"
      );
      assert.equal(f.publisher.state.playback, group);
      assert.equal(f.publisher.state.currentEntryId, entry);
      assert.equal(
        f.publisher.state.liveSources?.[0]?.id,
        "screen",
        "relaying must not end capture"
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "a peer's own publisher can report it failed, and no other connection can",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await start(f);
      const peerId = rtc(present(f.receiver.load()));
      const window = await f.connect(0);
      const closed = once(window.socket, "close");
      window.socket.send(
        JSON.stringify({ type: "liveFailed", peerId, error: "Spoofed." })
      );
      const code = await firstOf(closed);
      assert.equal(code, 1008);
      assert.equal(rtc(present(f.receiver.load())), peerId);
      f.publisher.socket.send(
        JSON.stringify({
          type: "liveFailed",
          peerId,
          error: "No codec in common.",
        })
      );
      await until(() => !!f.receiver.load()?.hls);
      relayed(present(f.receiver.load()), f.receiver);
    } finally {
      await f.close();
    }
  }
);

void test(
  "RTC signaling admits only the exact granted connections",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await start(f);
      const peerId = rtc(present(f.receiver.load()));
      const other = await f.connect(0);
      const closed = once(other.socket, "close");
      other.socket.send(
        JSON.stringify({
          type: "liveSignal",
          peerId,
          signal: { candidate: null },
        })
      );
      const code = await firstOf(closed);
      assert.equal(code, 1008);
      assert.equal(
        f.receiver.messages.some(
          (message) =>
            message.type === "liveSignal" && message.peerId === peerId
        ),
        false
      );
      f.publisher.socket.send(
        JSON.stringify({
          type: "liveSignal",
          peerId,
          signal: { candidate: null },
        })
      );
      await until(() =>
        f.receiver.messages.some(
          (message) =>
            message.type === "liveSignal" && message.peerId === peerId
        )
      );
      assert.equal(
        rtc(present(f.receiver.load())),
        peerId,
        "rejecting another connection must preserve the authorized peer"
      );
    } finally {
      await f.close();
    }
  }
);
