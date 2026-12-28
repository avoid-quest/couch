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
