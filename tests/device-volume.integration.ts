import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  AudioCodec,
  Identity,
  PlayerCommand,
  Roles,
  SendspinClient,
} from "@sonn-audio/node-sendspin";
import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  PlayerState,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { heldBack } from "../src/shared/tone";
import { sendspinVolume } from "../src/shared/volume";
import { textIn, present } from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "couch-device-volume-")),
    databasePath = join(directory, "couch.sqlite");
  const store = openStore(databasePath, true);
  const identities = [70, 40, 90, 55].map((volume) => {
    const key = Identity.generate(),
      id = key.peerId,
      token = store.pair(id, `Device ${volume}`);
    store.saveDeviceSound(id, { volume });
    return { key, id, token };
  });
  store.close();
  let hub: Awaited<ReturnType<typeof createHub>>;
  const sockets: WebSocket[] = [],
    speakers: SendspinClient[] = [];
  const connect = async (identity: (typeof identities)[number]) => {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${identity.token}&device=${identity.id}&audio=1&video=1`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const messages: WholeMessage[] = [],
      pending = new Map<
        string,
        (message: Extract<ServerMessage, { type: "result" }>) => void
      >();
    let state: SessionState | undefined,
      sequence = 0;
    const ready = Promise.withResolvers<void>();
    socket.once("error", ready.reject);
    socket.onmessage = (event) => {
      const message = withState(
        socket,
        JSON.parse(textIn(event.data)) as ServerMessage
      );
      messages.push(message);
      if (message.type === "state") {
        state = message.state;
        ready.resolve();
      }
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    };
    await ready.promise;
    return {
      ...identity,
      messages,
      get state() {
        return present(state);
      },
      report: (player: Partial<PlayerState>) =>
        socket.send(
          JSON.stringify({
            type: "player",
            state: {
              ...present(state).player,
              status: "playing",
              speed: 1,
              buffering: false,
              ...player,
            },
          })
        ),
      close: () => {
        const closed = once(socket, "close");
        socket.close();
        return closed;
      },
      command: (action: Action) => {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        const requestId = String(++sequence);
        pending.set(requestId, (result) =>
          result.ok ? resolve() : reject(new Error(result.error))
        );
        socket.send(JSON.stringify({ type: "command", requestId, action }));
        return promise;
      },
    };
  };
  const start = async () => {
    hub = await createHub({
      databasePath,
      hostToken: "h".repeat(64),
      hostname: "127.0.0.1",
      port: 0,
    });
    return Promise.all(identities.map(connect));
  };
  const stop = async () => {
    await Promise.all(
      speakers.splice(0).map((speaker) => speaker.disconnect())
    );
    for (const socket of sockets.splice(0)) socket.terminate();
    await hub.close();
  };
  return {
    devices: await start(),
    tab: (index: number) => connect(present(identities[index])),
    remove: async (id: string) => {
      const headers = { Authorization: `Bearer ${"h".repeat(64)}` };
      const { ok } = await fetch(`${hub.origin}/api/devices/${id}`, {
        method: "DELETE",
        headers,
      });
      assert.ok(ok);
    },
    queue: (id: string): Action => ({
      type: "enqueue",
      entry: { id, title: id, source: `${hub.origin}/api/health` },
    }),
    speaker: async (index: number) => {
      const identity = present(identities[index]),
        levels: number[] = [];
      const speaker = new SendspinClient(
        identity.id,
        "Test speaker",
        [Roles.PLAYER],
        {
          playerSupport: {
            supported_formats: [
              {
                codec: AudioCodec.PCM,
                channels: 2,
                sample_rate: 48_000,
                bit_depth: 16,
              },
            ],
            buffer_capacity: 512 * 1024,
            supported_commands: [PlayerCommand.VOLUME],
          },
        }
      );
      speakers.push(speaker);
      speaker.addServerCommandListener((command) => {
        if (command.player?.command === PlayerCommand.VOLUME)
          levels.push(present(command.player.volume));
      });
      await speaker.connect(
        `${hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`,
        { timeoutMs: 3_000 }
      );
      return levels;
    },
    restart: async () => {
      await stop();
      return start();
    },
    close: async () => {
      await stop();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 3_000;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected mixer state was not published.");
    await sleep(10);
  }
}

const level = (messages: WholeMessage[]) => {
  const message = messages.findLast(
    (heard) => heard.type === "player" && heard.command.type === "volume"
  );
  return message?.type === "player" && message.command.type === "volume"
    ? message.command.volume
    : undefined;
};

void test(
  "mute preserves the displayed volume and allows changing it before unmuting",
  { timeout: 10_000 },
  async () => {
    const f = await fixture(),
      device = present(f.devices[0]);
    try {
      assert.equal(device.state.player.volume, 70);
      await device.command({ type: "mute", muted: true });
      assert.equal(
        device.state.devices?.find((item) => item.id === device.id)?.volume,
        70
      );
      assert.equal(device.state.player.volume, 70);
      await device.command({ type: "volume", volume: 50 });
      assert.equal(
        device.state.devices?.find((item) => item.id === device.id)?.muted,
        true
      );
      assert.equal(device.state.player.volume, 50);
      await device.command({ type: "mute", muted: false });
      assert.equal(device.state.player.volume, 50);
    } finally {
      await f.close();
    }
  }
);

void test(
  "All is independent attenuation, restores from zero and preserves individual volume and mute",
  { timeout: 15_000 },
  async () => {
    const f = await fixture(),
      device = present(f.devices[0]);
    try {
      await device.command(f.queue("first"));
      assert.equal(device.state.mixTrim, 100);
      const outputs = device.state.outputs;
      for (const trim of [50, 0, 100]) {
        await device.command({ type: "allSpeakers", level: trim });
        assert.equal(device.state.mixTrim, trim);
        assert.equal(device.state.player.volume, Math.round((70 * trim) / 100));
        assert.equal(
          device.state.devices?.find((item) => item.id === device.id)?.volume,
          70
        );
        assert.deepEqual(device.state.outputs, outputs);
        assert.equal(level(device.messages), Math.round((70 * trim) / 100));
      }
      await device.command({ type: "allSpeakers", level: 50 });
      await device.command({ type: "volume", volume: 41 });
      assert.equal(device.state.mixTrim, 100);
      assert.equal(device.state.player.volume, 41);
      assert.equal(
        device.state.devices?.find((item) => item.id === device.id)?.volume,
        41
      );
      assert.equal(level(device.messages), 41);
      await device.command({ type: "volume", volume: 0 });
      await device.command({ type: "allSpeakers", level: 100 });
      assert.equal(device.state.outputs?.[0]?.sound, true);
      assert.equal(level(device.messages), 0);
      await device.command({ type: "volume", volume: 41 });
      await device.command({ type: "mute", muted: true });
      assert.equal(level(device.messages), 0);
      await device.command({ type: "allSpeakers", level: 100 });
      assert.equal(level(device.messages), 0);
      assert.equal(
        device.state.devices?.find((item) => item.id === device.id)?.muted,
        true
      );
      await device.command({ type: "mute", muted: false });
      assert.equal(level(device.messages), 41);
      await device.command({ type: "output", deviceId: device.id, level: 0 });
      await device.command({ type: "allSpeakers", level: 0 });
      await device.command({ type: "allSpeakers", level: 100 });
      assert.equal(device.state.outputs?.[0]?.sound, false);
      assert.equal(level(device.messages), 0);
    } finally {
      await f.close();
    }
  }
);

void test(
  "All trims synced speakers without joining inactive devices or disturbing another Playback",
  { timeout: 15_000 },
  async () => {
    const f = await fixture(),
      [a, b, c, d] = f.devices;
    try {
      await present(a).command(f.queue("mix"));
      await present(d).command(f.queue("elsewhere"));
      const elsewhere = present(d).state.playback;
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 40,
      });
      await present(a).command({
        type: "output",
        deviceId: present(c).id,
        picture: true,
      });
      const aLevels = await f.speaker(0),
        bLevels = await f.speaker(1);
      await until(
        () =>
          aLevels.at(-1) === sendspinVolume(70) &&
          bLevels.at(-1) === sendspinVolume(40) &&
          present(a).state.outputs?.filter((output) => output.delayActive)
            .length === 2
      );
      const outputs = present(a).state.outputs,
        deviceLevels = present(a).state.devices?.map((device) => [
          device.id,
          device.volume,
          device.muted,
        ]);
      for (const trim of [50, 0, 100]) {
        await present(a).command({ type: "allSpeakers", level: trim });
        await until(
          () =>
            aLevels.at(-1) === sendspinVolume(Math.round((70 * trim) / 100)) &&
            bLevels.at(-1) === sendspinVolume(Math.round((40 * trim) / 100))
        );
        assert.deepEqual(present(a).state.outputs, outputs);
        assert.deepEqual(
          present(a).state.devices?.map((device) => [
            device.id,
            device.volume,
            device.muted,
          ]),
          deviceLevels
        );
        assert.equal(
          present(a).state.outputs?.find(
            (output) => output.deviceId === present(c).id
          )?.sound,
          false
        );
        assert.equal(
          present(a).state.outputs?.some(
            (output) => output.deviceId === present(d).id
          ),
          false
        );
        await until(
          () =>
            present(d).state.playback === elsewhere &&
            present(d).state.mixTrim === 100
        );
      }
      await present(a).command({ type: "allSpeakers", level: 50 });
      await present(a).command(f.queue("next"));
      assert.equal(present(a).state.mixTrim, 50);
      await present(a).command({
        type: "output",
        deviceId: present(c).id,
        picture: false,
      });
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 0,
      });
      assert.equal(level(present(a).messages), 35);
      await present(a).command({ type: "allSpeakers", level: 100 });
      assert.equal(
        present(a).state.outputs?.some(
          (output) => output.deviceId === present(b).id
        ),
        false
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Raising sound while All is at 0 brings All back and leaves muted devices silent",
  { timeout: 15_000 },
  async () => {
    const f = await fixture(),
      [a, b] = f.devices;
    try {
      await present(a).command(f.queue("mix"));
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 40,
      });
      const aLevels = await f.speaker(0),
        bLevels = await f.speaker(1);
      await present(a).command({
        type: "mute",
        deviceId: present(b).id,
        muted: true,
      });
      for (const raise of [
        [{ type: "volume", volume: 35 }],
        [{ type: "output", deviceId: present(a).id, level: 50 }],
        [
          { type: "mute", muted: true, deviceId: present(a).id },
          { type: "mute", muted: false, deviceId: present(a).id },
        ],
      ] satisfies Action[][]) {
        await present(a).command({ type: "allSpeakers", level: 0 });
        await until(() => aLevels.at(-1) === 0 && bLevels.at(-1) === 0);
        for (const action of raise) await present(a).command(action);
        assert.equal(present(a).state.mixTrim, 100);
        await until(() => (aLevels.at(-1) ?? 0) > 0);
        assert.equal(
          sendspinVolume(present(a).state.player.volume),
          aLevels.at(-1)
        );
        assert.equal(bLevels.at(-1), 0);
        assert.equal(
          present(a).state.devices?.find(
            (device) => device.id === present(b).id
          )?.muted,
          true
        );
      }
    } finally {
      await f.close();
    }
  }
);

void test(
  "The one Volume folds a trim into device levels, keeping their proportion even from All at 0",
  { timeout: 15_000 },
  async () => {
    const f = await fixture(),
      [a, b] = f.devices;
    try {
      await present(a).command(f.queue("mix"));
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 40,
      });
      const volumes = () =>
        [a, b].map(
          (device) =>
            present(a).state.devices?.find(
              (item) => item.id === present(device).id
            )?.volume
        );
      await present(a).command({ type: "allSpeakers", level: 50 });
      assert.equal(present(a).state.player.volume, 35);
      await present(a).command({ type: "volume", volume: 70 });
      assert.deepEqual(volumes(), [70, 40]);
      assert.equal(present(a).state.mixTrim, 100);
      await present(a).command({ type: "allSpeakers", level: 0 });
      assert.equal(present(a).state.player.volume, 0);
      await present(a).command({ type: "volume", volume: 35 });
      assert.deepEqual(volumes(), [35, 20]);
      assert.equal(present(a).state.mixTrim, 100);
      assert.equal(present(a).state.player.volume, 35);
      await present(a).command({ type: "allSpeakers", level: 0 });
      await present(a).command({ type: "volume", volume: 0 });
      assert.deepEqual(volumes(), [0, 0]);
      assert.equal(present(a).state.mixTrim, 100);
      await present(a).command({ type: "volume", volume: 70 });
      assert.deepEqual(volumes(), [70, 40]);
      await present(a).command({ type: "allSpeakers", level: 50 });
      await present(a).command({ type: "volume", volume: 28, moving: true });
      assert.deepEqual(volumes(), [28, 16]);
      assert.equal(present(a).state.mixTrim, 100);
    } finally {
      await f.close();
    }
  }
);

void test(
  "A volume that a finger still moves plays at once; the room hears of it, and it is saved, with the last one",
  { timeout: 20_000 },
  async () => {
    const f = await fixture();
    let [a, b, c, elsewhere] = f.devices;
    const volumes = (page = elsewhere) =>
      [a, b].map(
        (device) =>
          present(page).state.devices?.find(
            (item) => item.id === present(device).id
          )?.volume
      );
    const move = (volume: number, deviceId?: string) =>
      present(a).command({ type: "volume", volume, deviceId, moving: true });
    const last = (volume: number, deviceId?: string) =>
      present(a).command({ type: "volume", volume, deviceId });
    const shares = (audio: boolean) =>
      present(b).command({ type: "sharing", sharing: { audio, video: true } });
    try {
      await present(a).command(f.queue("mix"));
      const playbackId = present(present(a).state.playback);
      await present(b).command({
        type: "output",
        playbackId,
        deviceId: present(b).id,
        level: 40,
      });
      const aLevels = await f.speaker(0),
        bLevels = await f.speaker(1);
      const play = (...levels: number[]) =>
        until(() =>
          levels.every(
            (loudness, i) =>
              present([aLevels, bLevels][i]).at(-1) === sendspinVolume(loudness)
          )
        );
      await play(70, 40);
      await move(60, present(b).id);
      await play(70, 60);
      await present(elsewhere).command({ type: "mute", muted: true });
      assert.deepEqual([volumes(a), volumes()].flat(), [70, 40, 70, 40]);
      await present(b).command({ type: "mute", muted: true });
      await present(b).command({ type: "mute", muted: false });
      await play(70, 60);
      await last(40, present(b).id);
      await play(70, 40);
      const tab = await f.tab(0);
      for (const low of [1, 0]) {
        await move(low);
        if (low) await tab.close();
        await move(35);
        await play(35, 20);
      }
      await last(35);
      await until(() => volumes().join() === "35,20");
      await move(3, present(b).id);
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 0,
      });
      await present(b).command({
        type: "output",
        playbackId,
        deviceId: present(b).id,
        level: 20,
      });
      await play(35, 20);
      await move(7);
      await play(7, 4);
      await shares(false);
      await last(7);
      await play(7, 20);
      await shares(true);
      await move(35, present(b).id);
      await play(7, 35);
      await shares(false);
      await assert.rejects(
        last(35, present(b).id),
        /let others use its speakers/u
      );
      await play(7, 20);
      assert.deepEqual(volumes(), [7, 20]);
      await shares(true);
      await last(35, present(a).id);
      await move(0);
      await present(a).close();
      await until(() => volumes().join() === "0,0");
      await present(b).command({ type: "volume", volume: 70 });
      await until(() => volumes().join() === "70,40");
      a = await f.tab(0);
      await last(0);
      await last(70, present(a).id);
      await move(0);
      await present(a).close();
      await until(() => volumes().join() === "0,0");
      await present(b).command({ type: "volume", volume: 70 });
      await until(() => volumes().join() === "70,0");
      await present(b).command({
        type: "volume",
        volume: 40,
        deviceId: present(b).id,
      });
      a = await f.tab(0);
      await move(7);
      await play(7, 4);
      await shares(false);
      await present(a).close();
      await play(7, 40);
      [a, b, c, elsewhere] = await f.restart();
      assert.deepEqual(volumes(), [7, 40]);
      await present(c).command({ type: "volume", volume: 5, moving: true });
      await f.remove(present(c).id);
      await move(20, present(b).id);
      await f.remove(present(b).id);
      await present(a).close();
      await until(
        () =>
          !present(elsewhere).state.devices?.some(
            ({ id }) => id === present(b).id
          )
      );
      await present(elsewhere).command({ type: "volume", volume: 30 });
    } finally {
      await f.close();
    }
  }
);

void test(
  "Bass and Treble stay with their Device, reach its page in a group, and what they raise isn't cut off",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    let [a, b, , elsewhere] = f.devices;
    const soundOf = (page = elsewhere) => {
      const { volume, tone } = present(
        present(present(page).state.devices).find(
          (item) => item.id === present(b).id
        )
      );
      return { volume, tone };
    };
    const playsWith = (page = b) =>
      present(page).messages.findLast((message) => message.type === "sendspin")
        ?.tone;
    const turn = (bass: number, treble: number) =>
      present(a).command({
        type: "tone",
        deviceId: present(b).id,
        bass,
        treble,
      });
    try {
      await present(a).command(f.queue("mix"));
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 100,
      });
      const levels = await f.speaker(1);
      await until(() => levels.at(-1) === 100);
      await turn(6, -2);
      await until(
        () =>
          levels.at(-1) ===
          sendspinVolume(heldBack(100, { bass: 6, treble: -2 }))
      );
      await until(() => playsWith()?.bass === 6);
      assert.equal(playsWith(a), undefined);
      await until(() => !!soundOf().tone);
      assert.deepEqual(soundOf(), {
        volume: 100,
        tone: { bass: 6, treble: -2 },
      });
      await present(a).command({ type: "allSpeakers", level: 40 });
      await until(
        () =>
          levels.at(-1) === sendspinVolume(heldBack(40, { bass: 6, treble: 0 }))
      );
      await present(a).command({ type: "allSpeakers", level: 100 });
      await turn(-6, 0);
      await until(() => levels.at(-1) === 100);
      [a, b] = await f.restart();
      assert.deepEqual(soundOf(a), {
        volume: 100,
        tone: { bass: -6, treble: 0 },
      });
      const outputs = [
        { deviceId: present(a).id },
        { deviceId: present(b).id },
      ];
      await present(a).command({
        ...f.queue("both"),
        playNow: true,
        outputs,
      } as Action);
      await until(() => playsWith()?.bass === -6);
      assert.equal(playsWith(a), undefined);
      await turn(0, 0);
      await until(() => soundOf(a).tone === undefined);
      const tone = { bass: 6, treble: 0 };
      await present(a).command({
        type: "volume",
        deviceId: present(a).id,
        volume: 100,
      });
      await present(a).command({
        type: "tone",
        deviceId: present(a).id,
        ...tone,
      });
      await present(a).command({
        ...f.queue("alone"),
        playNow: true,
        deviceId: present(a).id,
      } as Action);
      await until(
        () =>
          present(a).state.outputs?.length === 1 &&
          !!present(a).state.player.playbackId
      );
      present(a).report({ cantMix: true });
      await until(() => level(present(a).messages) === 100);
      const own = await f.speaker(0);
      await present(a).command({
        type: "output",
        deviceId: present(b).id,
        level: 50,
      });
      await until(() => own.at(-1) === sendspinVolume(heldBack(100, tone)));
    } finally {
      await f.close();
    }
  }
);

void test("A Playback saved before the All trim plays at 100", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-device-volume-")),
    path = join(directory, "couch.sqlite");
  try {
    const legacy = new DatabaseSync(path);
    legacy.exec(
      "CREATE TABLE playback (id TEXT PRIMARY KEY, queue TEXT NOT NULL, cursor TEXT, continuation TEXT); INSERT INTO playback VALUES ('old', '[]', NULL, NULL)"
    );
    legacy.close();
    const store = openStore(path);
    assert.equal(store.playback("old").mixTrim(), 100);
    store.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test(
  "A Playback keeps its All trim across a Core restart",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      const a = present(f.devices[0]);
      await a.command(f.queue("first"));
      await a.command(f.queue("second"));
      await a.command({ type: "allSpeakers", level: 20 });
      const entryId = present(a.state.queue[0]).id;
      const [first] = await f.restart();
      const restarted = present(first);
      await restarted.command({ type: "play", entryId });
      assert.equal(restarted.state.mixTrim, 20);
      await until(() => level(restarted.messages) === 14);
    } finally {
      await f.close();
    }
  }
);
