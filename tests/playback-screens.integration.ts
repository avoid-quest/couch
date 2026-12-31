import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
import { addStation, joined, until } from "./joined-rooms.fixture";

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
      // The group began at least the second later that it took to be heard, where the film was by then.
      // The fixture's FFmpeg only sends in real time, so its own start (up to half a second) is never made up.
      await until(() => f.receiver.state.player.position !== 40);
      const { position } = f.receiver.state.player,
        at = 40 + (performance.now() - played) / 1000;
      assert.ok(position >= 41 && Math.abs(position - at) < 0.5, `at ${position}, not ${at}`);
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
    const { tv, told, from, played } = await joined(f, { loadsForMs: 700 });
    await until(() => told(from).length === 2);
    assert.equal(tv.state.player.status, "playing");
    await until(() => tv.state.player.position !== 10);
    const { position } = tv.state.player,
      at = 10 + (performance.now() - played) / 1000;
    assert.ok(position >= 11 && Math.abs(position - at) < 0.5, `at ${position}, not ${at}`);
  } finally {
    await f.close();
  }
});

test("returning to one room keeps the speed chosen together", { timeout: 20_000 }, async () => {
  const f = await liveFixture();
  try {
    const { tv, told, from, playbackId } = await joined(f, { speed: 1.5 });
    await until(() => told(from).some((command) => command.type === "follow"));
    await f.receiver.command({ type: "speed", playbackId, speed: 1 });
    await until(() => tv.state.player.status === "playing" && tv.state.player.speed === 1);
    tv.report({ playbackId, position: 14, duration: 100, speed: 1 });
    await until(
      () => tv.state.outputs?.find((output) => output.deviceId === tv.id)?.state === "playing",
    );
    const back = tv.messages.length;
    await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 0 });
    await until(() => tv.state.playbacks?.at(0)?.outputs.length === 1);
    assert.equal(tv.state.player.speed, 1);
    assert.deepEqual(told(back), []);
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

// The group's clock is the next item's from its turn on, and a picture still there would go back to its beginning.
test(
  "a group's last picture goes before the one of what was made ready comes",
  { timeout: 20_000 },
  async () => {
    const asked: string[] = [];
    const server = createServer((request, response) => {
      asked.push(request.url!);
      response.writeHead(200, { "Content-Type": "audio/mpeg" }).end("song");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo,
      source = (id: string) => `http://127.0.0.1:${port}/${id}.mp3`;
    const f = await liveFixture();
    try {
      const { tv, told, from, playbackId } = await joined(f, { source: source("one") });
      await until(() => told(from).some((command) => command.type === "follow"));
      tv.report({ playbackId, position: 12, duration: 100, seekable: true });
      await until(() => tv.state.player.seekable);
      const entry = { id: "two", title: "Two", source: source("two") };
      await f.receiver.command({ type: "enqueue", entry });
      await f.receiver.command({ type: "seek", playbackId, position: 85 });
      await until(() => asked.includes("/two.mp3"));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const turn = tv.messages.length,
        before = asked.length;
      await f.receiver.command({ type: "next", playbackId });
      await until(() => tv.load()!.source.includes("two"));
      const types = told(turn).map((command) => command.type);
      assert.deepEqual(types.slice(0, 2), ["stop", "load"]);
      assert.equal(asked.length - before, 1, "only its picture is still looked for");
    } finally {
      await f.close();
      server.closeAllConnections();
      server.close();
    }
  },
);

// Its speakers may have its first seconds already, and would play them at the end.
for (const [what, action, keeps] of [
  ["forgotten as soon as it's taken out of Up next", { type: "remove", entryId: "two" }, false],
  ["what Next plays", { type: "next" }, true],
  ["forgotten at the end where the queue can't be saved", undefined, false],
] as const)
  test(`what a group has ready is ${what}`, { timeout: 20_000 }, async () => {
    // 8 kHz, one byte a sample: 100 seconds.
    const wav = Buffer.alloc(44 + 800_000, 128);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    for (const [at, value] of [16, 0x10001, 8000, 8000, 0x80001].entries())
      wav.writeUInt32LE(value, 16 + at * 4);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    // Who reads the second one still.
    const readers = new Set<object>();
    const server = createServer((request, response) => {
      response.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length });
      if (request.url === "/one.wav") return void response.end(wav);
      response.write(wav.subarray(0, 100_000));
      readers.add(response);
      response.once("close", () => readers.delete(response));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo,
      source = (id: string) => `http://127.0.0.1:${port}/${id}.wav`;
    const f = await liveFixture({
      media: { ffmpeg: process.env.COUCH_TEST_FFMPEG ?? "ffmpeg", recording: new Uint8Array() },
    });
    try {
      const { tv, told, from, playbackId } = await joined(f, { source: source("one") });
      await until(() => told(from).some((command) => command.type === "follow"));
      tv.report({ playbackId, position: 12, duration: 100, seekable: true });
      await until(() => tv.state.player.seekable);
      const entry = { id: "two", title: "Two", source: source("two") };
      await f.receiver.command({ type: "enqueue", entry });
      await f.receiver.command({ type: "seek", playbackId, position: action ? 85 : 95 });
      await until(() => readers.size === 1);
      // Long enough for a place of the current one that Next has to save first.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const [reader] = readers;
      assert.equal(readers.size, 1);
      if (action)
        await f.receiver.command(action.type === "next" ? { ...action, playbackId } : action);
      else {
        const db = new DatabaseSync(f.databasePath);
        db.exec(
          "CREATE TRIGGER full BEFORE UPDATE OF cursor ON playback BEGIN SELECT RAISE(ABORT, 'full'); END",
        );
        db.close();
        await until(() => tv.state.player.status === "ended");
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(readers.has(reader!), keeps);
      assert.equal(tv.state.currentEntryId, keeps ? "two" : "film");
    } finally {
      await f.close();
      server.closeAllConnections();
      server.close();
    }
  });

test("a screen that ran out of picture plays on from the group", { timeout: 20_000 }, async () => {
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
    await until(() => tv.state.playbacks?.at(0)?.outputs.length === 1);
    const heard = f.heard(2);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(f.heard(2) > heard, "its sound ended");
    assert.deepEqual(told(back), []);
  } finally {
    await f.close();
  }
});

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

// Its first room began with the station's first sound at once, so a group leaves out the second it is late. Not so when
// that room is only loading it, or began a second late itself, or doesn't know (an Ogg station's own time).
const isInStep = (began: string) =>
  ["at once", "again after a pause", "once its player was there"].includes(began);
for (const began of [
  "at once",
  "again after a pause",
  "once its player was there",
  "late",
  "not yet",
  "at a time of its own",
])
  test(
    `a room that joins a station that began ${began} in the first one hears it ${isInStep(began) ? "a second in" : "from its first sound"}`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture();
      try {
        const tv = await f.connect(2, "&video=1&audio=1");
        await f.speaker(1);
        await f.receiver.command({
          type: "enqueueRadio",
          entryId: "station",
          stationId: addStation(f),
          playNow: true,
          deviceId: tv.id,
        });
        await until(() => !!tv.load());
        const { playbackId } = tv.load()!;
        if (began === "once its player was there") {
          tv.report({ playbackId, status: "loading", position: 0, tracks: undefined });
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        tv.report({ playbackId, status: "loading", position: 0, tracks: [] });
        if (began === "late") {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          // Whatever else it says meanwhile, it still loads.
          tv.report({ playbackId, status: "loading", position: 0, volume: 40 });
        }
        tv.report({ playbackId, position: began === "at a time of its own" ? 178_047 : 0 });
        if (began === "again after a pause") {
          tv.report({ playbackId, status: "paused", position: 0 });
          await new Promise((resolve) => setTimeout(resolve, 1500));
          // Its page loads the station again by itself.
          tv.report({ playbackId, status: "loading", position: 0 });
          tv.report({ playbackId, position: 0 });
        }
        await until(() => f.receiver.state.player.status === "playing");
        if (began === "not yet") {
          const tab = await f.connect(2, "&video=1&audio=1");
          await until(() => !!tab.load());
        }
        await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 50 });
        // The first room stops when the group is heard.
        await until(
          () =>
            tv.messages.some((m) => m.type === "player" && m.command.type === "stop") &&
            f.heard(1) > 0,
        );
        await new Promise((resolve) => setTimeout(resolve, 100));
        const { position } = f.receiver.state.player;
        assert.equal(position > 0.9, isInStep(began), `at ${position}`);
      } finally {
        await f.close();
      }
    },
  );
