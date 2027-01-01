import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import WebSocket from "ws";

import type { Action, SessionState } from "../src/shared/protocol";
import {
  createMessageReader,
  createSessionParts,
} from "../src/shared/session-parts";
import { atOnce, liveFixture, until } from "./live-input.fixture";

const publication = {
  type: "publishLive",
  sourceId: "concert",
  uploadToken: "1".repeat(64),
  kind: "microphone",
  audio: true,
  video: false,
  audioDelivery: "pcm",
  intent: "live",
} as const;

void test(
  "live audience can join privately, set its own zero level and leave; all programme entrypoints reject",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      const host = await f.connect(-1),
        other = await f.connect(2);
      const token = new URL(f.receiver.socket.url).searchParams.get("token")!;
      const post = (path: string, body: unknown) =>
        fetch(`${f.hub.origin}${path}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
      await f.receiver.command({
        type: "enqueue",
        entry: {
          id: "saved",
          title: "Saved programme",
          source: `${f.hub.origin}/api/health`,
        },
        playNow: true,
        deviceId: f.receiver.id,
      });
      await until(() => f.receiver.state.currentEntryId === "saved");
      const saved = await post("/api/playlists", { name: "Ordinary playlist" });
      assert.equal(saved.status, 201);
      const { playlist } = await saved.json();
      assert.equal(
        (await f.publisher.command(publication)).ok,
        false,
        "paired clients cannot promote themselves to host capture"
      );
      assert.equal((await host.command(publication)).ok, true);
      assert.equal(
        (
          await f.receiver.command({
            type: "playLive",
            sourceId: "concert",
            deviceId: f.receiver.id,
            picture: false,
            sound: true,
          })
        ).ok,
        true
      );
      await until(() => f.receiver.state.controls?.leave === true);
      await until(() =>
        f.receiver.messages.some(
          (message) => message.type === "sendspin" && message.listen
        )
      );
      assert.equal(
        f.receiver.state.playbacks?.find(
          (item) => item.id === f.receiver.state.playback
        )?.delivery,
        "scheduled",
        "one receiver stays scheduled"
      );
      const metadata = { title: "First set", description: "In the garden" };
      await host.command({
        type: "updateLiveMetadata",
        sourceId: "concert",
        metadata,
      });
      const live = () =>
        f.receiver.state.queue.find(
          (entry) => entry.liveSourceId === "concert"
        );
      await until(() => live()?.title === metadata.title);
      assert.equal(live()?.subtitle, metadata.description);
      const playback = f.receiver.state.playback,
        playbackId = f.receiver.state.player.playbackId!,
        entryId = f.receiver.state.currentEntryId!;
      const queue = f.receiver.state.queue.map((entry) => entry.id);
      const actions: Action[] = [
        { type: "pause", playbackId, paused: true },
        { type: "pause", playbackId, paused: false },
        { type: "stop", playbackId },
        { type: "stop" },
        { type: "next", playbackId },
        { type: "seek", playbackId, position: 5 },
        { type: "speed", playbackId, speed: 2 },
        { type: "audioDelay", playbackId, delay: 0.1 },
        { type: "subtitleDelay", playbackId, delay: 0.1 },
        { type: "inSync", inSync: false },
        { type: "allSpeakers", level: 0 },
        { type: "volume", volume: 0 },
        { type: "mute", muted: true },
        { type: "remove", entryId },
        { type: "play", entryId },
        { type: "move", entryId, beforeEntryId: null },
        {
          type: "enqueue",
          entry: {
            id: "attack",
            title: "Queue on it",
            source: `${f.hub.origin}/api/health`,
          },
        },
      ];
      for (const action of actions)
        assert.equal(
          (await f.receiver.command(action)).ok,
          false,
          `audience ${action.type} must reject`
        );
      assert.deepEqual(
        f.receiver.state.queue.map((entry) => entry.id),
        queue
      );
      assert.equal(f.receiver.state.playback, playback);
      assert.equal(f.receiver.state.currentEntryId, entryId);
      for (const mode of ["append", "replace"]) {
        const api = await post(`/api/playlists/${playlist.id}/load`, {
          revision: playlist.revision,
          mode,
        });
        assert.equal(
          api.status,
          403,
          `REST ${mode} cannot mutate the concert queue`
        );
        assert.match(
          (await api.json()).error,
          /Only the device that shares this/
        );
      }
      assert.equal(
        (
          await other.command({
            type: "playLive",
            sourceId: "concert",
            deviceId: other.id,
            picture: false,
            sound: true,
          })
        ).ok,
        true,
        "private audience membership does not require programme rights"
      );
      await until(() => f.receiver.state.outputs?.length === 2);
      assert.equal(other.state.playback, playback);
      await until(
        () =>
          host.state.playbacks?.find((item) => item.id === playback)?.outputs
            .length === 2
      );
      const seen = host.state.playbacks!.find((item) => item.id === playback)!;
      assert.equal(seen.private, true);
      assert.equal(seen.liveSourceId, "concert");
      assert.deepEqual(
        seen.outputs.map((output) => output.deviceId).sort(),
        [f.receiver.id, other.id].sort()
      );
      await until(
        () =>
          f.publisher.state.playbacks?.find((item) => item.id === playback)
            ?.outputs.length === 2
      );
      const outside = f.publisher.state.playbacks?.find(
        (item) => item.id === playback
      );
      assert.equal(outside?.private, true);
      assert.equal(outside?.liveSourceId, undefined);
      assert.equal(outside?.title, undefined);
      assert.equal(
        (
          await f.receiver.command({
            type: "volume",
            deviceId: f.receiver.id,
            volume: 0,
          })
        ).ok,
        true
      );
      await until(
        () =>
          f.receiver.state.devices?.find(
            (device) => device.id === f.receiver.id
          )?.volume === 0
      );
      assert.equal(
        f.receiver.state.outputs?.length,
        2,
        "local zero volume keeps audience membership"
      );
      assert.equal(
        (await f.receiver.command({ type: "leave", playbackId })).ok,
        true
      );
      await until(() => other.state.outputs?.length === 1);
      assert.equal(other.state.playback, playback);
      assert.equal(
        other.state.playbacks?.find((item) => item.id === playback)?.delivery,
        "scheduled"
      );
      const own = {
        id: "own",
        title: "Own",
        source: `${f.hub.origin}/api/health`,
      };
      assert.equal(
        (await other.command({ type: "enqueue", entry: own, playNow: true }))
          .ok,
        true
      );
      await until(() => other.state.currentEntryId === "own");
      assert.notEqual(other.state.playback, playback);
      assert.deepEqual(
        other.state.outputs?.map((output) => output.deviceId),
        [other.id]
      );
      assert.ok(
        host.state.liveSources?.some((source) => source.id === "concert")
      );
      assert.equal(
        (await other.command({ type: "endLive", sourceId: "concert" })).ok,
        false
      );
      assert.equal(
        (await host.command({ type: "endLive", sourceId: "concert" })).ok,
        true
      );
      await until(() => !other.state.liveSources?.length);
    } finally {
      await f.close();
    }
  }
);

void test(
  "the Couch computer's own outputs play its Live audio input beside a listener",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      const host = await f.connect(-1);
      assert.equal((await host.command(publication)).ok, true);
      for (const device of [f.receiver, host])
        assert.equal(
          (
            await device.command({
              type: "playLive",
              sourceId: "concert",
              deviceId: device.id,
              picture: false,
              sound: true,
            })
          ).ok,
          true
        );
      await until(() =>
        [host.id, f.receiver.id].every((id) =>
          f.receiver.state.outputs?.some(
            (output) => output.deviceId === id && output.sound
          )
        )
      );
      assert.equal(
        host.state.controls?.leave,
        true,
        "the Couch computer listens like any device"
      );
    } finally {
      await f.close();
    }
  }
);

for (const played of [false, true])
  void test(
    `once Live audio ends, its publisher's Play is its own again, not a speaker it added${played ? ", after what played there" : ""}`,
    { timeout: 15_000 },
    async () => {
      const f = await liveFixture();
      try {
        const host = await f.connect(-1),
          speaker = await f.connect(2, "&audio=1&video=1");
        if (played) {
          assert.equal(
            (
              await speaker.command({
                type: "enqueue",
                entry: {
                  id: "earlier",
                  title: "Earlier",
                  source: `${f.hub.origin}/api/health`,
                },
                playNow: true,
              })
            ).ok,
            true
          );
          await until(() => speaker.state.currentEntryId === "earlier");
        }
        assert.equal((await host.command(publication)).ok, true);
        assert.equal(
          (
            await host.command({
              type: "playLive",
              sourceId: "concert",
              deviceId: speaker.id,
            })
          ).ok,
          true
        );
        await until(() => host.state.controlling === speaker.id);
        assert.equal(
          (await host.command({ type: "endLive", sourceId: "concert" })).ok,
          true
        );
        await until(() => host.state.controlling === host.id);
      } finally {
        await f.close();
      }
    }
  );

void test(
  "timestamped uploads require the current publication upload identity",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    const uploads: WebSocket[] = [];
    const upgrade = (url: string) => {
      const { promise, resolve, reject } = Promise.withResolvers<number>();
      const socket = new WebSocket(url, {
        headers: { Origin: f.hub.origin },
      });
      uploads.push(socket);
      socket.once("error", reject);
      socket.once("open", () => resolve(101));
      socket.once("unexpected-response", (request, response) => {
        resolve(response.statusCode!);
        response.resume();
        request.destroy();
      });
      return promise;
    };
    try {
      const host = await f.connect(-1);
      assert.equal((await host.command(publication)).ok, true);
      await until(() =>
        host.messages.some(
          (message) => message.type === "livePeers" && message.upload
        )
      );
      const demand = host.messages.findLast(
        (message) => message.type === "livePeers" && message.upload
      );
      assert.ok(demand?.type === "livePeers" && demand.uploadId);
      const url = f.uploadUrl("concert", publication.uploadToken, -1);
      assert.equal(
        await upgrade(url),
        403,
        "PCM upload cannot omit its generation"
      );
      assert.equal(await upgrade(`${url}&uploadId=stale`), 403);
      assert.equal(await upgrade(`${url}&uploadId=${demand.uploadId}`), 101);
      assert.equal(
        (await host.command({ type: "endLive", sourceId: "concert" })).ok,
        true
      );
      assert.equal(
        await upgrade(`${url}&uploadId=${demand.uploadId}`),
        403,
        "ending capture invalidates its upload credentials"
      );
    } finally {
      for (const socket of uploads) socket.terminate();
      await f.close();
    }
  }
);

void test(
  "an audio-only legacy join never requests permission for a disabled private screen",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("input", "microphone");
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "input",
            deviceId: f.receiver.id,
            picture: false,
            sound: true,
          })
        ).ok,
        true
      );
      await until(() => !!f.receiver.load());
      assert.equal(f.receiver.load()?.liveOutput?.picture, false);
      assert.equal(f.receiver.load()?.liveOutput?.sound, true);
      const other = await f.connect(2, "&audio=1");
      assert.equal(
        (
          await f.publisher.command({
            type: "playLive",
            sourceId: "input",
            deviceId: other.id,
            picture: false,
            sound: true,
          })
        ).ok,
        true
      );
      await until(() => !!other.load());
      assert.equal(other.load()?.liveOutput?.picture, false);
    } finally {
      await f.close();
    }
  }
);

void test(
  "a Live listener cannot change another device's level, even one that shares its speaker",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      const host = await f.connect(-1),
        other = await f.connect(2);
      assert.equal((await host.command(publication)).ok, true);
      await other.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      for (const listener of [f.receiver, other])
        assert.equal(
          (
            await listener.command({
              type: "playLive",
              sourceId: "concert",
              deviceId: listener.id,
              picture: false,
              sound: true,
            })
          ).ok,
          true
        );
      await until(() => f.receiver.state.outputs?.length === 2);
      const level = () =>
        f.receiver.state.devices!.find((device) => device.id === other.id)!;
      const before = level();
      for (const action of [
        {
          type: "volume",
          deviceId: other.id,
          volume: before.volume === 20 ? 30 : 20,
        },
        { type: "mute", deviceId: other.id, muted: !before.muted },
        { type: "tone", deviceId: other.id, bass: 6, treble: 0 },
      ] as Action[]) {
        const denied = await f.receiver.command(action);
        assert.equal(
          denied.ok,
          false,
          `listener ${action.type} on another device must reject`
        );
        assert.match(denied.error ?? "", /Only the device that shares this/);
      }
      assert.deepEqual(
        { volume: level().volume, muted: level().muted },
        { volume: before.volume, muted: before.muted }
      );
      assert.equal(
        (
          await f.receiver.command({
            type: "volume",
            deviceId: f.receiver.id,
            volume: 40,
          })
        ).ok,
        true,
        "a listener still sets its own level"
      );
      const { id } = f.receiver;
      assert.equal(
        (
          await f.receiver.command({
            type: "tone",
            deviceId: id,
            bass: 6,
            treble: 0,
          })
        ).ok,
        true
      );
      await until(
        () =>
          !!f.receiver.state.devices!.find((device) => device.id === id)?.tone
      );
      const told = f.receiver.messages.findLast(
        (message) => message.type === "sendspin"
      );
      assert.equal(told?.tone, undefined, "Live plays without Bass and Treble");
      for (const action of [
        { type: "output", deviceId: other.id, level: 0 },
        { type: "output", deviceId: other.id, level: 20 },
        { type: "output", deviceId: other.id, delay: 500 },
      ] as Action[]) {
        const denied = await f.receiver.command(action);
        assert.equal(
          denied.ok,
          false,
          `listener fader ${JSON.stringify(action)} on another device must reject`
        );
        assert.match(denied.error ?? "", /Only the device that shares this/);
      }
      assert.equal(
        f.receiver.state.outputs?.length,
        2,
        "the other listener stays in the audience"
      );
    } finally {
      await f.close();
    }
  }
);

void test("a listener who joins costs the others less than one whole list", async () => {
  const f = await liveFixture({ extraDevices: 12 });
  const listen = async (index: number) => {
    const device = await f.connect(index);
    const { ok } = await device.command({
      type: "playLive",
      sourceId: "concert",
      deviceId: device.id,
    });
    assert.equal(ok, true);
    return device;
  };
  try {
    const host = await f.connect(-1);
    assert.equal((await host.command(publication)).ok, true);
    const plain = await listen(2);
    for (let index = 3; index < 14; index++) await listen(index);
    const { id, token } = f.identities[2]!,
      page = new WebSocket(
        `${f.hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${id}&edits=1`,
        { headers: { Origin: f.hub.origin } }
      );
    const read = createMessageReader(),
      parts = createSessionParts();
    let state: SessionState | undefined,
      bytes = 0;
    page.on("message", (data) => {
      const text = String(data);
      bytes += text.length;
      state = parts(read(text)) ?? state;
    });
    await until(() => state?.outputs?.length === 12);
    bytes = 0;
    const late = await listen(14);
    await until(
      () => !!state?.outputs?.some((output) => output.deviceId === late.id)
    );
    late.socket.close();
    await until(
      () =>
        !!state?.devices?.some(
          (device) => device.id === late.id && !device.online
        )
    );
    const shown = ({ outputs, playbacks, devices }: SessionState) => ({
      outputs,
      playbacks,
      devices,
    });
    await until(() => isDeepStrictEqual(shown(state!), shown(plain.state)));
    const whole = JSON.stringify(state!.devices).length;
    assert.ok(
      bytes < whole,
      `${bytes} characters, and the devices alone are ${whole}`
    );
    page.close();
  } finally {
    await f.close();
  }
});

void test("listeners hear together who else came, joined and went, and whoever joins hears it at once", async () => {
  const f = await liveFixture({ extraDevices: 8 });
  const listen = async (device: Awaited<ReturnType<typeof f.connect>>) => {
    const { ok } = await device.command({
      type: "playLive",
      sourceId: "concert",
      deviceId: device.id,
    });
    assert.equal(ok, true);
    assert.ok(
      device.state.outputs?.some((output) => output.deviceId === device.id)
    );
  };
  try {
    const host = await f.connect(-1);
    assert.equal((await host.command(publication)).ok, true);
    const first = await f.connect(2);
    await listen(first);
    let heard = 0;
    first.socket.on("message", (data) => {
      if (String(data).startsWith('{"type":"couch"')) heard++;
    });
    const began = performance.now();
    const others: (typeof first)[] = [];
    for (let index = 3; index < 11; index++) {
      const device = await f.connect(index);
      await listen(device);
      others.push(device);
    }
    for (const { socket } of others) {
      socket.close();
      await once(socket, "close");
    }
    const isOnline = (id: string) =>
      first.state.devices!.find((device) => device.id === id)!.online;
    await until(
      () =>
        first.state.outputs?.length === 9 &&
        others.every(({ id }) => !isOnline(id))
    );
    const seconds = Math.ceil((performance.now() - began) / 1000) + 1;
    assert.ok(
      heard <= seconds,
      `told ${heard} times in ${seconds} s of eight who came`
    );
  } finally {
    await f.close();
  }
});

void test("while people keep coming every page hears of each within a second, and not all pages at the same time", async () => {
  const f = await liveFixture({ extraDevices: 69 });
  try {
    const pages = [f.receiver],
      cameAt = new Map<string, number>(),
      waits: number[] = [];
    for (let index = 2; index < 22; index++) pages.push(await f.connect(index));
    const heard = pages.map((page) => {
      const at = new Map<string, number>();
      page.socket.on("message", () => {
        for (const { id, online } of page.state.devices ?? [])
          if (online && !at.has(id)) at.set(id, performance.now());
      });
      return at;
    });
    for (let index = 22; index < 72; index++) {
      const { id } = await f.connect(index);
      cameAt.set(id, performance.now());
      await sleep(25);
    }
    await until(() =>
      heard.every((at) => [...cameAt.keys()].every((id) => at.has(id)))
    );
    for (const at of heard)
      for (const [id, came] of cameAt) waits.push(at.get(id)! - came);
    const longest = Math.max(...waits);
    assert.ok(
      longest < 1_500,
      `a page heard of someone only after ${Math.round(longest)} ms`
    );
    const last = [...cameAt.keys()].at(-1)!,
      times = heard.map((at) => at.get(last)!),
      spread = Math.max(...times) - Math.min(...times);
    assert.ok(
      spread > 400,
      `all pages heard of the last one within ${Math.round(spread)} ms`
    );
  } finally {
    await f.close();
  }
});

for (const how of ["leaves", "is removed from"])
  void test(`who ${how} a Live with Remote open isn't led back into it as Remote closes`, async () => {
    const f = await liveFixture();
    try {
      const host = await f.connect(-1, "&tv=1"),
        stays = await f.connect(0, "&audio=1"),
        gone = await f.connect(1, "&audio=1");
      assert.equal((await host.command(publication)).ok, true);
      for (const page of [stays, gone]) {
        const join = {
          type: "playLive",
          sourceId: "concert",
          deviceId: page.id,
        } as const;
        assert.equal((await page.command(join)).ok, true);
      }
      await until(() => host.state.playbacks![0]?.outputs.length === 2);
      const playbackId = host.state.playbacks![0]!.id;
      const remote = (deviceId: string | null) =>
        gone.command({ type: "control", deviceId });
      assert.equal((await remote(host.id)).ok, true);
      await until(() => gone.state.controlling === host.id);
      const out =
        how === "leaves"
          ? await gone.command({ type: "leave", playbackId })
          : await host.command({
              type: "removeLiveListener",
              playbackId,
              deviceId: gone.id,
            });
      assert.equal(out.ok, true, out.error);
      assert.equal((await remote(null)).ok, true);
      await until(() => gone.state.controlling === gone.id);
      assert.notEqual(gone.state.playback, playbackId);
      assert.equal(gone.state.currentEntryId, null);
    } finally {
      await f.close();
    }
  });

void test("who left a Live, or was taken out of it, shows nothing of it, and queues without it", async () => {
  const f = await liveFixture();
  try {
    const host = await f.connect(-1),
      stays = await f.connect(0, "&audio=1"),
      leaves = await f.connect(1, "&audio=1"),
      removed = await f.connect(2, "&audio=1");
    assert.equal((await host.command(publication)).ok, true);
    for (const page of [stays, leaves, removed]) {
      const join = {
        type: "playLive",
        sourceId: "concert",
        deviceId: page.id,
      } as const;
      assert.equal((await page.command(join)).ok, true);
      await until(() =>
        page.state.playbacks!.some(({ mode }) => mode === "live")
      );
    }
    await until(() => host.state.playbacks![0]?.outputs.length === 3);
    const live = host.state.playbacks![0]!.id;
    assert.equal(
      (await leaves.command({ type: "leave", playbackId: live })).ok,
      true
    );
    const out = {
      type: "removeLiveListener",
      playbackId: live,
      deviceId: removed.id,
    } as const;
    assert.equal((await host.command(out)).ok, true);
    await until(() => stays.state.playbacks![0]?.outputs.length === 1);
    for (const page of [leaves, removed]) {
      await until(() => page.state.playback !== live);
      assert.equal(page.state.currentEntryId, null);
      const entry = {
        id: page.id,
        title: "Song",
        source: `${f.hub.origin}/api/health`,
      };
      const queued = await page.command({ type: "enqueue", entry });
      assert.equal(queued.ok, true, queued.error);
      await until(() => page.state.queue.some(({ id }) => id === page.id));
    }
    assert.equal(stays.state.playback, live);
    assert.equal(stays.state.queue.length, 1);
    assert.equal(
      (await stays.command({ type: "leave", playbackId: live })).ok,
      true
    );
    await until(() => stays.state.playback !== live);
  } finally {
    await f.close();
  }
});

void test("a device that someone else adds to a Live hears it at once, and so does whoever added it", async () => {
  const f = await liveFixture();
  try {
    const host = await f.connect(-1),
      speaker = await f.connect(2, "&audio=1");
    assert.equal((await host.command(publication)).ok, true);
    const play = {
      type: "playLive",
      sourceId: "concert",
      deviceId: host.id,
    } as const;
    assert.equal((await host.command(play)).ok, true);
    const add = { type: "output", deviceId: speaker.id, level: 80 } as const;
    assert.equal((await host.command(add)).ok, true);
    for (const page of [host, speaker])
      await atOnce(page, () =>
        page.state.playbacks!.some(({ outputs }) =>
          outputs.some(({ deviceId }) => deviceId === speaker.id)
        )
      );
  } finally {
    await f.close();
  }
});
