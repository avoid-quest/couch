import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { joined, loadsSince, until } from "./joined-rooms.fixture";
import { liveFixture } from "./live-input.fixture";
import { present, listening } from "./values.fixture";

for (const picture of [false, true])
  void test(
    `Move here to a room with ${picture ? "a picture without subtitles" : "the sound"} keeps the subtitles and their delay`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
      try {
        const { tv, playbackId, told, from } = await joined(f, { picture });
        await until(() =>
          told(from).some((command) => command.type === "follow")
        );
        const video = {
          index: 0,
          label: "Video",
          language: "",
          id: "video-0",
          kind: "video",
        } as const;
        const italian = {
          index: 1,
          label: "Italiano",
          language: "it",
          id: "subtitle-1",
        } as const;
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
        const moved = await f.receiver.command({
          type: "solo",
          deviceId: f.receiver.id,
        });
        assert.ok(moved.ok, moved.error);
        await until(() => f.receiver.load()?.output?.sound === true);
        const load = present(f.receiver.load());
        assert.deepEqual(load.output, { picture: true, sound: true });
        assert.equal(load.subtitleTrack, 1);
        assert.equal(load.subtitleDelay, 2);
      } finally {
        await f.close();
      }
    }
  );

void test(
  "an arrangement of one room alone is a move there, with only what it names",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
    try {
      const { tv } = await joined(f, { picture: true });
      const arranged = await f.receiver.command({
        type: "arrange",
        outputs: [{ deviceId: f.receiver.id, picture: false, sound: true }],
      });
      assert.ok(arranged.ok, arranged.error);
      await until(() => f.receiver.state.outputs?.length === 1);
      assert.deepEqual(
        f.receiver.state.outputs?.map(({ deviceId, picture, sound }) => [
          deviceId,
          picture,
          sound,
        ]),
        [[f.receiver.id, false, true]]
      );
      await until(() =>
        tv.messages.some(
          (m) => m.type === "player" && m.command.type === "stop"
        )
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Move here goes on where the film is by then",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId } = await joined(f);
      await f.receiver.command({
        type: "output",
        deviceId: f.receiver.id,
        level: 0,
      });
      await until(
        () => f.receiver.state.playbacks?.at(0)?.outputs.length === 1
      );
      await until(() => tv.load()?.paused === false);
      tv.report({ playbackId, position: 40, duration: 100, seekable: true });
      await until(() =>
        tv.messages.some(
          (message) => message.type === "clock" && message.position === 40
        )
      );
      await sleep(600);
      const moved = await f.receiver.command({
        type: "solo",
        deviceId: f.receiver.id,
      });
      assert.ok(moved.ok, moved.error);
      await until(() => (f.receiver.load()?.startPosition ?? 0) > 0);
      const { startPosition } = present(f.receiver.load());
      assert.ok(
        present(startPosition) >= 40.6 && present(startPosition) < 41.2,
        `at ${startPosition}`
      );
    } finally {
      await f.close();
    }
  }
);

const filmServer = async () => {
  let gate = Promise.resolve(),
    asked = 0;
  const server = createServer((_request, response) => {
    asked++;
    void gate.then(() => {
      response.writeHead(206, {
        "Content-Type": "video/mp4",
        "Content-Range": "bytes 0-1/100000",
        "Content-Length": 2,
      });
      response.end("ok");
    });
  });
  await listening(server);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    source: `http://127.0.0.1:${address.port}/film.mp4`,
    asked: () => asked,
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

void test(
  "a room loads the film where it stopped, however long that takes",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture(),
      film = await filmServer();
    try {
      const room = await f.connect(1, "&audio=1", true);
      const { tv } = await joined(f, { source: film.source, speed: 2 });
      await sleep(200);
      const answer = film.hold();
      await tv.command({
        type: "output",
        deviceId: tv.id,
        level: 0,
        picture: false,
      });
      await sleep(1200);
      assert.equal(room.load(), undefined);
      answer();
      await until(() => !!room.load());
      const { startPosition } = present(room.load());
      assert.ok(
        present(startPosition) >= 10.4 && present(startPosition) < 11.2,
        `at ${startPosition}`
      );
    } finally {
      film.close();
      await f.close();
    }
  }
);

void test(
  "Move here to a room that plays the station leaves its sound alone",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
    try {
      const { tv, told, from } = await joined(f, { station: true });
      await until(
        () => f.heard(1) > 0 && f.receiver.state.player.status === "playing"
      );
      await until(() => told(from).some(({ type }) => type === "stop"));
      const before = f.receiver.messages.length;
      const moved = await f.receiver.command({
        type: "solo",
        deviceId: f.receiver.id,
      });
      assert.ok(moved.ok, moved.error);
      await until(() => f.receiver.state.outputs?.length === 1);
      const heard = f.heard(1);
      await sleep(400);
      assert.ok(f.heard(1) > heard, "its sound ended");
      assert.equal(loadsSince(f.receiver, before), 0);
      assert.equal(tv.state.playbacks?.length, 1);
    } finally {
      await f.close();
    }
  }
);

const switchedOff = async (
  f: Awaited<ReturnType<typeof liveFixture>>,
  { source = `${f.hub.origin}/api/health`, secure = false, again = false } = {}
) => {
  const tv = await f.connect(2, "&video=1&audio=1", secure);
  await f.receiver.command({
    type: "enqueue",
    entry: { id: "film", title: "Film", source },
    playNow: true,
    deviceId: tv.id,
  });
  await until(() => !!tv.load());
  const first = present(tv.load()).playbackId;
  tv.report({ playbackId: first, position: 40, duration: 100, seekable: true });
  await until(() => f.receiver.state.player.status === "playing");
  if (again) {
    await f.receiver.command({ type: "stop", playbackId: first });
    await f.receiver.command({ type: "play", entryId: "film" });
    await until(() => present(tv.load()).playbackId !== first);
    assert.equal(present(tv.load()).startPosition, 40);
  }
  await f.receiver.command({
    type: "output",
    deviceId: tv.id,
    picture: false,
    level: 0,
  });
  await until(() => f.receiver.state.outputs?.length === 0);
  return { tv, playbackId: present(f.receiver.state.player.playbackId) };
};

void test(
  "Play goes on where the film was after its last device was switched off",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId } = await switchedOff(f);
      const played = await f.receiver.command({
        type: "pause",
        playbackId,
        paused: false,
      });
      assert.ok(played.ok, played.error);
      await until(() => tv.load()?.playbackId !== playbackId);
      const { paused, startPosition } = present(tv.load());
      assert.equal(paused, false);
      assert.ok(
        present(startPosition) >= 40 && present(startPosition) < 42,
        `at ${startPosition}`
      );
      assert.deepEqual(
        f.receiver.state.outputs?.map((output) => output.deviceId),
        [tv.id]
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Play on a Playback without a device doesn't interrupt what the device plays by then",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId } = await switchedOff(f);
      await tv.command({
        type: "enqueue",
        entry: {
          id: "song",
          title: "Song",
          source: `${f.hub.origin}/api/health`,
        },
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => tv.state.currentEntryId === "song");
      const { playbackId: song } = present(tv.load());
      const played = await f.receiver.command({
        type: "pause",
        playbackId,
        paused: false,
      });
      assert.equal(played.ok, false);
      assert.match(present(played.error), /^Other is playing something else/u);
      assert.equal(tv.load()?.playbackId, song);
      const film = f.receiver.state.playbacks?.find(
        ({ title }) => title === "Film"
      );
      assert.deepEqual(film?.outputs, []);
    } finally {
      await f.close();
    }
  }
);

for (const after of ["nothing", "another film"])
  void test(
    `Play starts a film whose device was switched off while Core still opened it, after ${after}`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture(),
        film = await filmServer();
      try {
        const room = await f.connect(2, "&audio=1", true);
        if (after === "another film") {
          await f.receiver.command({
            type: "enqueue",
            entry: { id: "first", title: "First", source: film.source },
            playNow: true,
            deviceId: room.id,
          });
          await until(() => !!room.load());
          room.report({
            playbackId: present(room.load()).playbackId,
            position: 30,
            duration: 100,
          });
          await until(() => f.receiver.state.player.status === "playing");
        }
        const before = room.load();
        const answer = film.hold();
        await f.receiver.command({
          type: "enqueue",
          entry: { id: "film", title: "Film", source: `${film.source}?2` },
          playNow: true,
          deviceId: room.id,
        });
        await until(() => f.receiver.state.currentEntryId === "film");
        await until(() => f.receiver.state.outputs?.length === 1);
        await f.receiver.command({
          type: "output",
          deviceId: room.id,
          level: 0,
        });
        await until(() => f.receiver.state.outputs?.length === 0);
        const playbackId = present(f.receiver.state.player.playbackId);
        const played = await f.receiver.command({
          type: "pause",
          playbackId,
          paused: false,
        });
        assert.ok(played.ok, played.error);
        assert.equal(f.receiver.state.outputs?.length, 1);
        assert.equal(room.load(), before);
        answer();
        await until(() => room.load() !== before);
        assert.notEqual(present(room.load()).paused, true);
      } finally {
        film.close();
        await f.close();
      }
    }
  );

void test(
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
      const playbackId = present(f.publisher.state.player.playbackId);
      const played = await f.receiver.command({
        type: "pause",
        playbackId,
        paused: false,
      });
      assert.ok(played.ok, played.error);
      assert.deepEqual(f.publisher.state.outputs, []);
      assert.equal(f.receiver.load(), undefined);
    } finally {
      await f.close();
    }
  }
);

void test(
  "Play keeps a film's saved place when its device was switched off before it told its place",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId } = await switchedOff(f, { again: true });
      const played = await f.receiver.command({
        type: "pause",
        playbackId,
        paused: false,
      });
      assert.ok(played.ok, played.error);
      await until(() => tv.load()?.playbackId !== playbackId);
      assert.equal(present(tv.load()).startPosition, 40);
    } finally {
      await f.close();
    }
  }
);

void test(
  "a film goes on at its saved place in a page that opens before the last one told its place",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const tv = await f.connect(2, "&video=1&audio=1");
      await tv.command({
        type: "enqueue",
        entry: {
          id: "film",
          title: "Film",
          source: `${f.hub.origin}/api/health`,
        },
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => !!tv.load());
      const first = present(tv.load()).playbackId;
      tv.report({
        playbackId: first,
        position: 40,
        duration: 100,
        seekable: true,
      });
      await until(() => tv.state.player.status === "playing");
      await tv.command({ type: "stop", playbackId: first });
      await tv.command({ type: "play", entryId: "film" });
      await until(() => present(tv.load()).playbackId !== first);
      const page = await f.connect(2, "&video=1&audio=1");
      await until(() => !!page.load());
      assert.equal(present(page.load()).startPosition, 40);
      assert.equal(page.state.player.position, 40);
    } finally {
      await f.close();
    }
  }
);

for (const status of ["loading", "error"] as const)
  for (const position of [40, 0])
    void test(
      `a film whose page closes while it is ${status === "error" ? "broken off" : "loading"} opens again at ${position ? "its place" : "the start, where somebody took it"}`,
      { timeout: 20_000 },
      async () => {
        const f = await liveFixture();
        try {
          const page = await f.connect(2, "&video=1&audio=1");
          await page.command({
            type: "enqueue",
            entry: {
              id: "film",
              title: "Film",
              source: `${f.hub.origin}/api/health`,
            },
            playNow: true,
            deviceId: page.id,
          });
          await until(() => !!page.load());
          const first = present(page.load()).playbackId;
          page.report({
            playbackId: first,
            position: 40,
            duration: 100,
            seekable: true,
          });
          await until(() => page.state.player.status === "playing");
          await page.command({ type: "stop", playbackId: first });
          await page.command({ type: "play", entryId: "film" });
          await until(() => present(page.load()).playbackId !== first);
          const { playbackId, startPosition } = present(page.load());
          assert.equal(startPosition, 40);
          const film = { playbackId, duration: 100, seekable: true };
          page.report({ ...film, status: "loading", position: 40 });
          await until(() => page.state.player.seekable);
          if (position === 0) {
            const sought = await page.command({
              type: "seek",
              playbackId,
              position,
            });
            assert.ok(sought.ok, sought.error);
          }
          page.report({
            ...film,
            status,
            position,
            error: status === "error" ? "Aborted" : null,
          });
          await page.ask();
          page.socket.close();
          await until(
            () =>
              !f.receiver.state.devices?.find((device) => device.id === page.id)
                ?.online
          );
          const back = await f.connect(2, "&video=1&audio=1");
          await until(() => !!back.load());
          assert.equal(present(back.load()).startPosition, position);
        } finally {
          await f.close();
        }
      }
    );

void test(
  "Play on a TV goes on on that TV, not on the Couch computer",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const host = await f.connect(-1),
        { playbackId } = await switchedOff(f),
        tv = await f.connect(0, "&tv=1&video=1&audio=1");
      const played = await tv.command({
        type: "pause",
        playbackId,
        paused: false,
      });
      assert.ok(played.ok, played.error);
      await until(() => !!tv.load() || !!host.load());
      assert.equal(host.load(), undefined);
      await until(
        () => tv.state.controlling === tv.id && tv.state.outputs?.length === 1
      );
      assert.equal(present(present(tv.state.outputs)[0]).deviceId, tv.id);
    } finally {
      await f.close();
    }
  }
);

void test(
  "a TV shows what plays on it: not what ends elsewhere, and what comes after a film that moved away",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
    try {
      const tv = await f.connect(2, "&tv=1&video=1&audio=1"),
        phone = f.receiver,
        source = `${f.hub.origin}/api/health`;
      const play = async (
        by: typeof tv,
        id: string,
        deviceId: string,
        on = tv
      ) => {
        const entry = { id, title: id, source: `${source}?${id}` };
        const played = await by.command({
          type: "enqueue",
          entry,
          playNow: true,
          deviceId,
        });
        assert.ok(played.ok, played.error);
        await until(() => on.state.currentEntryId === id && !!on.load());
        await until(
          () => present(on.load()).playbackId === on.state.player.playbackId
        );
        on.report({
          playbackId: present(on.load()).playbackId,
          position: 10,
          duration: 100,
        });
        await until(() => on.state.player.status === "playing");
      };
      await play(phone, "elsewhere", phone.id, phone);
      await play(tv, "first", tv.id);
      tv.report({
        playbackId: present(tv.load()).playbackId,
        status: "ended",
        position: 100,
        duration: 100,
      });
      await until(() => tv.state.playback === null);
      assert.equal(tv.state.currentEntryId, null);
      await play(phone, "second", tv.id);

      const moved = await phone.command({ type: "solo", deviceId: phone.id });
      assert.ok(moved.ok, moved.error);
      await until(() => tv.state.outputs?.[0]?.deviceId === phone.id);
      assert.equal(tv.state.currentEntryId, "second");
      await play(phone, "third", tv.id);
    } finally {
      await f.close();
    }
  }
);

void test(
  "a Play that failed says that the film waits, and a device that joins later doesn't start it",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture(),
      film = await filmServer();
    try {
      const { tv: room, playbackId } = await switchedOff(f, {
        source: film.source,
        secure: true,
      });
      const answer = film.hold(),
        asked = film.asked();
      const playing = f.receiver.command({
        type: "pause",
        playbackId,
        paused: false,
      });
      await until(() => film.asked() > asked);
      room.socket.close();
      await until(
        () =>
          !f.receiver.state.devices?.find((device) => device.id === room.id)
            ?.online
      );
      answer();
      const played = await playing;
      assert.equal(played.ok, false);
      assert.doesNotMatch(present(played.error), /Can't move it here/u);
      await until(
        () => f.receiver.state.player.error === "Waiting for a device."
      );
      const back = await f.connect(2, "&video=1&audio=1", true);
      const together = await f.receiver.command({
        type: "output",
        deviceId: back.id,
        level: 50,
      });
      assert.ok(together.ok, together.error);
      await until(() => !!back.load());
      assert.equal(present(back.load()).paused, true);
    } finally {
      film.close();
      await f.close();
    }
  }
);

for (const fails of [false, true])
  void test(
    `Play pressed again while the film opens ${fails ? "fails" : "starts"} with the first`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture(),
        film = await filmServer();
      try {
        const { tv, playbackId } = await switchedOff(f, {
          source: film.source,
          secure: true,
        });
        const answer = film.hold(),
          asked = film.asked(),
          before = tv.messages.length;
        const press = (paused = false) =>
          f.receiver.command({ type: "pause", playbackId, paused });
        const first = press();
        await until(() => film.asked() > asked);
        await press(true);
        let answered = false;
        const second = press().finally(() => {
          answered = true;
        });
        for (let answers = 0; answers < 5; answers++) await f.receiver.ask();
        assert.equal(answered, false);
        if (fails) {
          tv.socket.close();
          await until(
            () =>
              !f.receiver.state.devices?.find((device) => device.id === tv.id)
                ?.online
          );
        }
        answer();
        const results = await Promise.all([first, second]);
        assert.deepEqual(
          results.map(({ ok }) => ok),
          [!fails, !fails]
        );
        if (fails) {
          assert.ok(results[0].error);
          assert.equal(results[1].error, results[0].error);
          await until(
            () => f.receiver.state.player.error === "Waiting for a device."
          );
        } else {
          await until(() => tv.load()?.playbackId !== playbackId);
          assert.equal(present(tv.load()).paused, false);
          assert.equal(loadsSince(tv, before), 1);
        }
      } finally {
        film.close();
        await f.close();
      }
    }
  );
