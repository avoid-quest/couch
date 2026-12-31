import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { liveFixture } from "./live-input.fixture";
import { joined, loadsSince, until } from "./joined-rooms.fixture";

// Each screen has its own subtitles, so the film is loaded with those that were chosen.
for (const picture of [false, true])
  test(
    `Move here to a room with ${picture ? "a picture without subtitles" : "the sound"} keeps the subtitles and their delay`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
      try {
        const { tv, playbackId, told, from } = await joined(f, { picture });
        await until(() => told(from).some((command) => command.type === "follow"));
        const video = {
          index: 0,
          label: "Video",
          language: "",
          id: "video-0",
          kind: "video",
        } as const;
        const italian = { index: 1, label: "Italiano", language: "it", id: "subtitle-1" } as const;
        const report = (client: typeof tv, selected: boolean) =>
          client.report({
            playbackId,
            position: 12,
            duration: 100,
            subtitleDelay: selected ? 2 : 0,
            tracks: [
              { ...video, selected: true },
              { ...italian, kind: "subtitle", selected },
            ],
          });
        if (picture) {
          await until(() => !!f.receiver.load());
          report(f.receiver, false);
        }
        report(tv, true);
        await until(() => f.receiver.state.player.subtitleDelay === 2);
        const moved = await f.receiver.command({ type: "solo", deviceId: f.receiver.id });
        assert.ok(moved.ok, moved.error);
        await until(() => f.receiver.load()?.output?.sound === true);
        const load = f.receiver.load()!;
        assert.deepEqual(load.output, { picture: true, sound: true });
        assert.equal(load.subtitleTrack, 1);
        assert.equal(load.subtitleDelay, 2);
      } finally {
        await f.close();
      }
    },
  );

// The TV tells its place once a second: a load from there would repeat what was heard since.
test("Move here goes on where the film is by then", { timeout: 20_000 }, async () => {
  const f = await liveFixture();
  try {
    const { tv, playbackId } = await joined(f);
    await f.receiver.command({ type: "output", deviceId: f.receiver.id, level: 0 });
    await until(() => f.receiver.state.playbacks?.at(0)?.outputs.length === 1);
    await until(() => tv.load()?.paused === false);
    tv.report({ playbackId, position: 40, duration: 100, seekable: true });
    await until(() =>
      tv.messages.some((message) => message.type === "clock" && message.position === 40),
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    const moved = await f.receiver.command({ type: "solo", deviceId: f.receiver.id });
    assert.ok(moved.ok, moved.error);
    await until(() => (f.receiver.load()?.startPosition ?? 0) > 0);
    const { startPosition } = f.receiver.load()!;
    assert.ok(startPosition! >= 40.6 && startPosition! < 41.2, `at ${startPosition}`);
  } finally {
    await f.close();
  }
});

// A film's server that can keep Core waiting.
const filmServer = async () => {
  let gate = Promise.resolve();
  const server = createServer(async (_request, response) => {
    await gate;
    response.writeHead(206, {
      "Content-Type": "video/mp4",
      "Content-Range": "bytes 0-1/100000",
      "Content-Length": 2,
    });
    response.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    source: `http://127.0.0.1:${address.port}/film.mp4`,
    hold: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      gate = promise;
      return resolve;
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
};

// The group isn't heard yet, so the speaker loads the film itself, where its sound stopped.
test(
  "a room loads the film where it stopped, however long that takes",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture(),
      film = await filmServer();
    try {
      // A page on HTTPS gets the film through Core, which looks at it first.
      const room = await f.connect(1, "&audio=1", true);
      const { tv } = await joined(f, { source: film.source, speed: 2 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const answer = film.hold();
      await tv.command({ type: "output", deviceId: tv.id, level: 0, picture: false });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      assert.equal(room.load(), undefined);
      answer();
      await until(() => !!room.load());
      const { startPosition } = room.load()!;
      assert.ok(startPosition! >= 10.4 && startPosition! < 11.2, `at ${startPosition}`);
    } finally {
      film.close();
      await f.close();
    }
  },
);

// A station has no picture, though the move asks for one.
test(
  "Move here to a room that plays the station leaves its sound alone",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
    try {
      const { tv, told, from } = await joined(f, { station: true });
      await until(() => f.heard(1) > 0 && f.receiver.state.player.status === "playing");
      await until(() => told(from).some(({ type }) => type === "stop"));
      const before = f.receiver.messages.length;
      const moved = await f.receiver.command({ type: "solo", deviceId: f.receiver.id });
      assert.ok(moved.ok, moved.error);
      await until(() => f.receiver.state.outputs?.length === 1);
      const heard = f.heard(1);
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.ok(f.heard(1) > heard, "its sound ended");
      assert.equal(loadsSince(f.receiver, before), 0);
      assert.equal(tv.state.playbacks?.length, 1);
    } finally {
      await f.close();
    }
  },
);

// The film on the TV, at 40 seconds, and nobody plays it any more.
const switchedOff = async (f: Awaited<ReturnType<typeof liveFixture>>) => {
  const tv = await f.connect(2, "&video=1&audio=1");
  await f.receiver.command({
    type: "enqueue",
    entry: { id: "film", title: "Film", source: `${f.hub.origin}/api/health` },
    playNow: true,
    deviceId: tv.id,
  });
  await until(() => !!tv.load());
  tv.report({ playbackId: tv.load()!.playbackId, position: 40, duration: 100, seekable: true });
  await until(() => f.receiver.state.player.status === "playing");
  await f.receiver.command({ type: "output", deviceId: tv.id, picture: false, level: 0 });
  await until(() => f.receiver.state.outputs?.length === 0);
  return { tv, playbackId: f.receiver.state.player.playbackId! };
};

test(
  "Play goes on where the film was after its last device was switched off",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId } = await switchedOff(f);
      const played = await f.receiver.command({ type: "pause", playbackId, paused: false });
      assert.ok(played.ok, played.error);
      await until(() => tv.load()?.playbackId !== playbackId);
      const { paused, startPosition } = tv.load()!;
      assert.equal(paused, false);
      assert.ok(startPosition! >= 40 && startPosition! < 42, `at ${startPosition}`);
      assert.deepEqual(
        f.receiver.state.outputs?.map((output) => output.deviceId),
        [tv.id],
      );
    } finally {
      await f.close();
    }
  },
);

test(
  "Play on a Playback without a device doesn't interrupt what the device plays by then",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId } = await switchedOff(f);
      await tv.command({
        type: "enqueue",
        entry: { id: "song", title: "Song", source: `${f.hub.origin}/api/health` },
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => tv.state.currentEntryId === "song");
      const { playbackId: song } = tv.load()!;
      const played = await f.receiver.command({ type: "pause", playbackId, paused: false });
      assert.equal(played.ok, false);
      assert.match(played.error!, /^Other is playing something else/);
      assert.equal(tv.load()?.playbackId, song);
      const film = f.receiver.state.playbacks?.find(({ title }) => title === "Film");
      assert.deepEqual(film?.outputs, []);
    } finally {
      await f.close();
    }
  },
);

test(
  "Play starts a film whose device was switched off while Core still opened it",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture(),
      film = await filmServer();
    try {
      const answer = film.hold();
      // A page on HTTPS gets the film through Core, which looks at it first.
      const room = await f.connect(2, "&audio=1", true);
      await f.receiver.command({
        type: "enqueue",
        entry: { id: "film", title: "Film", source: film.source },
        playNow: true,
        deviceId: room.id,
      });
      await until(() => f.receiver.state.outputs?.length === 1);
      await f.receiver.command({ type: "output", deviceId: room.id, level: 0 });
      await until(() => f.receiver.state.outputs?.length === 0);
      const playbackId = f.receiver.state.player.playbackId!;
      const played = await f.receiver.command({ type: "pause", playbackId, paused: false });
      assert.ok(played.ok, played.error);
      assert.equal(f.receiver.state.outputs?.length, 1);
      assert.equal(room.load(), undefined);
      answer();
      await until(() => !!room.load());
      assert.notEqual(room.load()!.paused, true);
    } finally {
      film.close();
      await f.close();
    }
  },
);

test(
  "Play on a shared source without a device leaves it waiting in Where it plays",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
    try {
      await f.publish("screen");
      await f.publisher.command({
        type: "playLive",
        sourceId: "screen",
        deviceId: f.publisher.id,
      });
      await until(() => !!f.publisher.state.player.playbackId);
      const playbackId = f.publisher.state.player.playbackId!;
      const played = await f.receiver.command({ type: "pause", playbackId, paused: false });
      assert.ok(played.ok, played.error);
      assert.deepEqual(f.publisher.state.outputs, []);
      assert.equal(f.receiver.load(), undefined);
    } finally {
      await f.close();
    }
  },
);
