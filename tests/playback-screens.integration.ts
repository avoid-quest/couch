import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  MediaTrack,
  PlayerState,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { withState } from "./whole-state.fixture";
import { liveFixture } from "./live-input.fixture";

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 15_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Expected state was not published.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// A sleeping laptop's tab reconnects on every DarkWake, becomes a screen again and reports before its
// media has loaded. The TV's state must keep the picture, or its player shows the HUD (user-1).
test(
  "a screen still loading doesn't take the picture out of a Synced Playback",
  { timeout: 20_000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "couch-playback-screens-")),
      databasePath = join(directory, "couch.sqlite");
    const store = openStore(databasePath, true);
    const tvId = "t".repeat(43),
      laptopId = "l".repeat(43);
    const tokens = { [tvId]: store.pair(tvId, "TV"), [laptopId]: store.pair(laptopId, "Laptop") };
    store.close();
    const hub = await createHub({
      databasePath,
      hostToken: "h".repeat(64),
      hostname: "127.0.0.1",
      port: 0,
    });
    const sockets: WebSocket[] = [];
    const connect = async (id: string) => {
      const socket = new WebSocket(
        `${hub.origin.replace("http:", "ws:")}/api/ws?token=${tokens[id]}&device=${id}&audio=1&video=1`,
        { headers: { Origin: hub.origin } },
      );
      sockets.push(socket);
      const messages: ServerMessage[] = [],
        pending = new Map<string, (message: Extract<ServerMessage, { type: "result" }>) => void>();
      let state: SessionState | undefined,
        sequence = 0;
      await new Promise<void>((resolve, reject) => {
        socket.once("error", reject);
        socket.onmessage = (event) => {
          const message = withState(socket, JSON.parse(String(event.data)) as ServerMessage);
          messages.push(message);
          if (message.type === "state") {
            state = message.state;
            resolve();
          }
          if (message.type === "result") {
            pending.get(message.requestId)?.(message);
            pending.delete(message.requestId);
          }
        };
      });
      return {
        messages,
        get state() {
          return state!;
        },
        report: (player: Partial<PlayerState>) =>
          socket.send(
            JSON.stringify({
              type: "player",
              state: {
                ...state!.player,
                buffering: false,
                duration: 100,
                seekable: true,
                speed: 1,
                ...player,
              },
            }),
          ),
        command: (action: Action) =>
          new Promise<Extract<ServerMessage, { type: "result" }>>((resolve) => {
            const requestId = String(++sequence);
            pending.set(requestId, resolve);
            socket.send(JSON.stringify({ type: "command", requestId, action }));
          }),
      };
    };
    const loads = (messages: ServerMessage[]) =>
      messages.filter((message) => message.type === "player" && message.command.type === "load")
        .length;
    const kinds = (tracks: MediaTrack[] | undefined) =>
      tracks?.map((track) => track.kind).sort() ?? [];
    try {
      const tv = await connect(tvId),
        laptop = await connect(laptopId);
      assert.equal(
        (
          await tv.command({
            type: "enqueue",
            entry: { id: "film", title: "Film", source: `${hub.origin}/api/health` },
            playNow: true,
            deviceId: tvId,
          })
        ).ok,
        true,
      );
      await until(() => loads(tv.messages) === 1);
      const playbackId = tv.state.player.playbackId!;
      const picture: MediaTrack[] = [
        { id: "video", index: 0, kind: "video", label: "Video", language: "", selected: true },
        { id: "audio", index: 0, kind: "audio", label: "Audio", language: "", selected: true },
      ];
      // Paused, so the Sendspin group needs no FFmpeg when the laptop's picture makes it Synced.
      tv.report({ playbackId, status: "paused", tracks: picture });
      await until(() => tv.state.player.status === "paused");
      assert.equal(
        (await tv.command({ type: "output", deviceId: laptopId, picture: true })).ok,
        true,
      );
      await until(() => loads(laptop.messages) === 1);
      tv.report({ playbackId, status: "paused", tracks: picture });
      await until(() => kinds(tv.state.player.tracks).includes("video"));
      laptop.report({ playbackId, status: "loading", tracks: [] });
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.deepEqual(kinds(tv.state.player.tracks), ["audio", "video"]);
    } finally {
      for (const socket of sockets) socket.terminate();
      await hub.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

// Adding an output starts a new output generation; screens already showing the item keep playing.
test("a playing screen stays Playing when another output joins", { timeout: 20_000 }, async () => {
  const f = await liveFixture({ extraDevices: 1 });
  try {
    const tv = await f.connect(2, "&video=1&audio=1"),
      laptop = await f.connect(3, "&video=1&audio=1");
    await f.speaker(2);
    await f.receiver.command({
      type: "enqueue",
      entry: { id: "film", title: "Film", source: `${f.hub.origin}/api/health` },
      playNow: true,
      deviceId: tv.id,
    });
    await until(() => !!tv.load());
    tv.report();
    await until(() => f.receiver.state.player.status === "playing");
    const loads = tv.messages.length;
    await f.receiver.command({ type: "output", deviceId: laptop.id, picture: true });
    await until(() => !!laptop.load() && tv.messages.slice(loads).some((m) => m.type === "player"));
    const states = () =>
      Object.fromEntries((f.receiver.state.outputs ?? []).map((o) => [o.deviceId, o.state]));
    const playing = () => states()[tv.id] === "playing" && states()[laptop.id] === "playing";
    const report = setInterval(() => {
      tv.report({ playbackId: tv.load()!.playbackId });
      laptop.report({ playbackId: laptop.load()!.playbackId });
    }, 100);
    try {
      await until(playing);
      await f.speaker(1);
      assert.equal(
        (await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 50 })).ok,
        true,
      );
      await until(() => states()[f.receiver.id] !== undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.deepEqual([states()[tv.id], states()[laptop.id]], ["playing", "playing"]);
    } finally {
      clearInterval(report);
    }
  } finally {
    await f.close();
  }
});

// Back to Direct, the TV's follower loses the group's clock and pauses its picture before its own
// load arrives: the Playback still plays on as it did.
test(
  "a film playing on two screens plays on when one of them leaves",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ extraDevices: 1 });
    try {
      const tv = await f.connect(2, "&video=1"),
        laptop = await f.connect(3, "&video=1");
      await f.receiver.command({
        type: "enqueue",
        entry: { id: "film", title: "Film", source: `${f.hub.origin}/api/health` },
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => !!tv.load());
      tv.report();
      await until(() => f.receiver.state.player.status === "playing");
      await f.receiver.command({ type: "output", deviceId: laptop.id, picture: true });
      await until(
        () => !!laptop.load() && !!f.receiver.state.playbacks?.some((p) => p.mode === "relaxed"),
      );
      const loads = tv.messages.length;
      await f.receiver.command({ type: "output", deviceId: laptop.id, picture: false });
      tv.report({ playbackId: tv.load()!.playbackId, status: "paused", position: 12 });
      await until(() =>
        tv.messages.slice(loads).some((m) => m.type === "player" && m.command.type === "load"),
      );
      assert.notEqual(tv.load()!.paused, true);
    } finally {
      await f.close();
    }
  },
);

// Someone presses Pause on the TV while the film goes back to Direct and the TV confirms it before
// its load: the reload keeps it paused, not the play the group had when the handover began.
test(
  "a Pause pressed while a film goes back to one screen holds",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ extraDevices: 1 });
    try {
      const tv = await f.connect(2, "&video=1"),
        laptop = await f.connect(3, "&video=1");
      await f.receiver.command({
        type: "enqueue",
        entry: { id: "film", title: "Film", source: `${f.hub.origin}/api/health` },
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => !!tv.load());
      tv.report();
      await until(() => f.receiver.state.player.status === "playing");
      await f.receiver.command({ type: "output", deviceId: laptop.id, picture: true });
      await until(
        () => !!laptop.load() && !!f.receiver.state.playbacks?.some((p) => p.mode === "relaxed"),
      );
      const loads = tv.messages.length;
      const { playbackId } = tv.load()!;
      await f.receiver.command({ type: "output", deviceId: laptop.id, picture: false });
      void tv.command({ type: "pause", playbackId, paused: true });
      tv.report({ playbackId, status: "paused", position: 12 });
      await until(() =>
        tv.messages.slice(loads).some((m) => m.type === "player" && m.command.type === "load"),
      );
      assert.equal(tv.load()!.paused, true);
    } finally {
      await f.close();
    }
  },
);

// Someone hears a film on the TV and adds a speaker. The TV's own sound goes on until the group is heard, a second later:
// told to follow it before, the TV would be silent for that long. Back alone, it is in step already and only opens its sound.
const joined = async (f: Awaited<ReturnType<typeof liveFixture>>, loadsForMs = 0, speed = 1) => {
  const tv = await f.connect(2, "&video=1&audio=1");
  await f.speaker(1);
  await f.speaker(2);
  await f.receiver.command({
    type: "enqueue",
    entry: { id: "film", title: "Film", source: `${f.hub.origin}/api/health` },
    playNow: true,
    deviceId: tv.id,
  });
  await until(() => !!tv.load());
  const { playbackId } = tv.load()!;
  tv.report({ playbackId, status: "loading", position: 10 });
  await new Promise((resolve) => setTimeout(resolve, loadsForMs));
  const played = performance.now();
  tv.report({ playbackId, position: 10, duration: 100, seekable: true });
  await until(() => f.receiver.state.player.status === "playing");
  if (speed !== 1) {
    await f.receiver.command({ type: "speed", playbackId, speed });
    tv.report({ playbackId, position: 10, duration: 100, seekable: true, speed });
    await until(() => f.receiver.state.player.speed === speed);
  }
  const told = (from: number) =>
    tv.messages.slice(from).flatMap((m) => (m.type === "player" ? [m.command] : []));
  const from = tv.messages.length;
  await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 50 });
  await until(() => !!f.receiver.state.playbacks?.some((p) => p.mode === "relaxed"));
  return { tv, playbackId, told, from, played };
};
test(
  "the Device that plays goes on until its group is heard, and when it is alone again",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId, told, from } = await joined(f);
      assert.deepEqual(told(from), []);
      // It plays on, and so does what everybody sees.
      const played = performance.now();
      tv.report({ playbackId, position: 40, duration: 100 });
      // A late tick for the preceding item cannot move the group's starting point.
      tv.report({ playbackId: "previous", position: 75, duration: 100 });
      await until(() => f.receiver.state.player.position >= 40);
      const statuses = new Set<string>();
      await until(() => {
        statuses.add(f.receiver.state.player.status);
        return told(from).length === 2;
      });
      assert.deepEqual([...statuses], ["playing"]);
      assert.deepEqual(
        told(from).map((command) => [command.type, command.type === "volume" && command.volume]),
        [
          ["follow", false],
          ["volume", 0],
        ],
      );
      // The group began at least the second later that it took to be heard.
      await until(() => f.receiver.state.player.position !== 40);
      const { position } = f.receiver.state.player,
        latest = 40 + (performance.now() - played) / 1000;
      assert.ok(position >= 41 && position <= latest, `at ${position}, not after ${latest}`);
      tv.report({ playbackId, position: 42, duration: 100, status: "playing" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const back = tv.messages.length,
        asked = performance.now();
      await f.receiver.command({
        type: "output",
        deviceId: f.receiver.id,
        level: 0,
        picture: false,
      });
      await until(() => told(back).length > 0);
      // Its group's sound ends a moment after its own begins.
      const listens = () =>
        tv.messages.findLast((m) => m.type === "sendspin" && m.listen) ===
        tv.messages.findLast((m) => m.type === "sendspin");
      await until(() => !listens());
      assert.ok(performance.now() - asked > 100);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const [follow, ...more] = told(back);
      assert.ok(follow?.type === "follow" && follow.follow === null);
      assert.ok(more.length > 0);
      for (const volume of more) assert.ok(volume.type === "volume" && volume.volume > 0);
    } finally {
      await f.close();
    }
  },
);
test(
  "a seek before the group is heard silences the Device that still plays alone",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId, told, from } = await joined(f);
      assert.deepEqual(told(from), []);
      const asked = Date.now();
      await f.receiver.command({ type: "seek", playbackId, position: 70 });
      await until(() => told(from).length === 2);
      assert.ok(Date.now() - asked < 500);
      assert.deepEqual(
        told(from).map(({ type }) => type),
        ["follow", "volume"],
      );
      assert.equal(tv.load()!.playbackId, playbackId);
    } finally {
      await f.close();
    }
  },
);

// Its place counts from when it plays there, not from when it said that it loads there.
test("a group formed as a film begins is where the film is", { timeout: 20_000 }, async () => {
  const f = await liveFixture();
  try {
    const { tv, told, from, played } = await joined(f, 700);
    await until(() => told(from).length === 2);
    assert.equal(tv.state.player.status, "playing");
    await until(() => tv.state.player.position !== 10);
    const { position } = tv.state.player,
      latest = 10 + (performance.now() - played) / 1000;
    assert.ok(position >= 11 && position <= latest, `at ${position}, not after ${latest}`);
  } finally {
    await f.close();
  }
});

test("returning to one room keeps the speed chosen together", { timeout: 20_000 }, async () => {
  const f = await liveFixture();
  try {
    const { tv, told, from, playbackId } = await joined(f, 0, 1.5);
    await until(() => told(from).some((command) => command.type === "follow"));
    await f.receiver.command({ type: "speed", playbackId, speed: 1 });
    await until(() => tv.state.player.status === "playing" && tv.state.player.speed === 1);
    tv.report({ playbackId, position: 14, duration: 100, speed: 1 });
    await until(
      () => tv.state.outputs?.find((output) => output.deviceId === tv.id)?.state === "playing",
    );
    const back = tv.messages.length;
    await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 0 });
    await until(() =>
      told(back).some((command) => command.type === "load" || command.type === "speed"),
    );
    const speed = told(back).find((command) => command.type === "load" || command.type === "speed");
    assert.equal(speed?.type === "load" ? speed.preferences?.speed : speed?.speed, 1);
  } finally {
    await f.close();
  }
});

for (const action of [
  { type: "pause", paused: true },
  { type: "speed", speed: 1.5 },
  { type: "seek", position: 65 },
] as const)
  test(
    `a ${action.type} sent just before a room leaves reaches the one left`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture();
      try {
        const { tv, told, from, playbackId } = await joined(f);
        await until(() => told(from).some((command) => command.type === "follow"));
        tv.report({ playbackId, position: 12, duration: 100, seekable: true });
        await until(
          () =>
            tv.state.outputs?.find((output) => output.deviceId === tv.id)?.state === "playing" &&
            tv.state.player.seekable,
        );
        const back = tv.messages.length;
        const results = await Promise.all([
          f.receiver.command({ ...action, playbackId }),
          f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 0 }),
        ]);
        for (const result of results) assert.ok(result.ok, result.error);
        await until(() => told(back).some((command) => command.type === "load"));
        const load = tv.load();
        if (action.type === "pause") assert.equal(load?.paused, true);
        if (action.type === "speed") assert.equal(load?.preferences?.speed, action.speed);
        if (action.type === "seek") assert.equal(load?.startPosition, action.position);
      } finally {
        await f.close();
      }
    },
  );

test(
  "a screen that ran out of picture restarts where the group is",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&audio=1" });
    try {
      const { tv, told, from, playbackId } = await joined(f);
      await until(() => told(from).some((command) => command.type === "follow"));
      tv.report({ playbackId, position: 12, duration: 100 });
      await until(
        () => tv.state.outputs?.find((output) => output.deviceId === tv.id)?.state === "playing",
      );
      tv.report({ playbackId, status: "ended", position: 13, duration: 13 });
      const back = tv.messages.length;
      const result = await tv.command({ type: "output", deviceId: f.receiver.id, level: 0 });
      assert.ok(result.ok, result.error);
      await until(() => told(back).some((command) => command.type === "load"));
      assert.equal(tv.load()?.paused, false);
    } finally {
      await f.close();
    }
  },
);

test(
  "mute silences both sounds while a room goes back to playing alone",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, told, from, playbackId } = await joined(f);
      await until(() => told(from).some((command) => command.type === "follow"));
      tv.report({ playbackId, position: 12, duration: 100 });
      await until(
        () => tv.state.outputs?.find((output) => output.deviceId === tv.id)?.state === "playing",
      );
      const back = tv.messages.length;
      await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 0 });
      await until(() => told(back).some((command) => command.type === "follow" && !command.follow));
      const muted = await tv.command({ type: "mute", deviceId: tv.id, muted: true });
      assert.ok(muted.ok, muted.error);
      await until(() => !!tv.state.devices?.find((device) => device.id === tv.id)?.muted);
      assert.ok(told(back).some((command) => command.type === "volume" && command.volume === 0));
      const sound = tv.messages.findLast((message) => message.type === "sendspin");
      assert.ok(sound?.type === "sendspin" && !sound.listen);
    } finally {
      await f.close();
    }
  },
);
