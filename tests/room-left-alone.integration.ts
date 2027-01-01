import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";

import { effect } from "@avoid.quest/media/opendaw";

import { playbackCapabilities } from "../src/client/components/PlaybackTransport";
import { joined, loadsSince, until } from "./joined-rooms.fixture";
import { liveFixture } from "./live-input.fixture";
import type { WholeMessage } from "./whole-state.fixture";

const isListening = (client: { messages: WholeMessage[] }) => {
  const last = client.messages.findLast(
    (message) => message.type === "sendspin"
  );
  return last?.type === "sendspin" && last.listen;
};

for (const how of ["leaves", "moves it there", "stops sharing"] as const)
  void test(
    `the room that stays plays on when the one that began ${how}`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture({ receiverQuery: "&audio=1" });
      try {
        const { tv, playbackId, told, from } = await joined(f);
        await until(() =>
          told(from).some((command) => command.type === "follow")
        );
        tv.report({ playbackId, position: 12, duration: 100, seekable: true });
        const before = f.receiver.messages.length;
        const left =
          how === "leaves"
            ? await f.receiver.command({
                type: "output",
                deviceId: tv.id,
                level: 0,
                picture: false,
              })
            : how === "moves it there"
              ? await tv.command({ type: "solo", deviceId: f.receiver.id })
              : await tv.command({
                  type: "sharing",
                  sharing: { audio: false, video: false },
                });
        assert.ok(left.ok, left.error);
        await until(() => told(from).at(-1)?.type === "stop");
        const heard = f.heard(1);
        await new Promise((resolve) => setTimeout(resolve, 500));
        assert.ok(f.heard(1) > heard, "its sound ended");
        assert.ok(isListening(f.receiver));
        assert.equal(loadsSince(f.receiver, before), 0);
        assert.equal(f.receiver.state.player.status, "playing");
        const summary = () =>
          f.receiver.state.playbacks?.find(
            ({ id }) => id === f.receiver.state.playback
          );
        assert.equal(f.receiver.state.outputs?.[0]?.delayActive, undefined);
        assert.equal(summary()?.mode, "direct");
        assert.equal(summary()?.delivery, "scheduled");
        const delay = {
          type: "output",
          deviceId: f.receiver.id,
          delay: 125,
        } as const;
        assert.equal((await f.receiver.command(delay)).ok, false);

        const entry = {
          id: "next",
          title: "Next",
          source: `${f.hub.origin}/api/health`,
        };
        await f.receiver.command({
          type: "enqueue",
          entry,
          playNow: true,
          deviceId: f.receiver.id,
        });
        await until(() => loadsSince(f.receiver, before) === 1);
        assert.notEqual(f.receiver.load()!.playbackId, playbackId);
        await until(() => !isListening(f.receiver));
        await until(() => summary()?.delivery === "direct");
      } finally {
        await f.close();
      }
    }
  );

for (const station of [false, true])
  void test(
    `${station ? "a station" : "a film"} that pauses in the room that stays plays on there without a group`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture({ receiverQuery: "&audio=1" });
      try {
        const { tv, playbackId, told, from } = await joined(f, { station });
        await until(() => told(from).length > 0);
        await f.receiver.command({
          type: "output",
          deviceId: tv.id,
          level: 0,
          picture: false,
        });
        await until(() => f.receiver.state.outputs?.length === 1);
        const before = f.receiver.messages.length;
        await f.receiver.command({ type: "pause", playbackId, paused: true });
        await until(() => loadsSince(f.receiver, before) === 1);
        const { paused, startPosition } = f.receiver.load()!,
          { position } = f.receiver.state.player;
        assert.equal(paused, true);
        assert.equal(startPosition, station ? undefined : position);
        await until(() => !isListening(f.receiver));
        await f.receiver.command({ type: "pause", playbackId, paused: false });
        const last = f.receiver.messages.findLast(
          (message) => message.type === "player"
        );
        assert.deepEqual(last?.command, {
          type: "pause",
          playbackId,
          paused: false,
        });
        assert.equal(loadsSince(f.receiver, before), 1);
      } finally {
        await f.close();
      }
    }
  );

for (const plays of [false, true])
  void test(
    `a film that is loaded while it is paused ${plays ? "plays once somebody asks for it" : "counts as paused"}`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture({ receiverQuery: "&audio=1" });
      try {
        const { tv, playbackId, told, from } = await joined(f);
        await until(() => told(from).length > 0);
        tv.report({ playbackId, position: 12, duration: 100, seekable: true });
        await until(() => f.receiver.state.player.seekable);
        await f.receiver.command({
          type: "output",
          deviceId: tv.id,
          level: 0,
          picture: false,
        });
        await f.receiver.command({ type: "pause", playbackId, paused: true });
        await until(() => f.receiver.load()?.paused === true);
        f.receiver.report({
          playbackId,
          status: "loading",
          duration: null,
          seekable: false,
        });
        const sought = await f.receiver.command({
          type: "seek",
          playbackId,
          position: 30,
        });
        assert.ok(sought.ok, sought.error);
        assert.ok(
          playbackCapabilities(f.receiver.state, true).transportReady,
          "Play is disabled"
        );
        if (plays)
          await f.receiver.command({
            type: "pause",
            playbackId,
            paused: false,
          });

        await f.receiver.command({
          type: "output",
          deviceId: tv.id,
          level: 50,
        });
        await until(
          () =>
            !!tv.state.playbacks?.some(
              (playback) => playback.mode === "relaxed"
            )
        );
        const heard = f.heard(1);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert.equal(
          f.receiver.state.player.status,
          plays ? "playing" : "paused"
        );
        assert.equal(f.heard(1) > heard, plays);
      } finally {
        await f.close();
      }
    }
  );

void test(
  "Pause holds in a room that joins before the film is there",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&audio=1" });
    try {
      const tv = await f.connect(2, "&video=1&audio=1");
      await f.speaker(1);
      await f.speaker(2);
      const entry = {
        id: "film",
        title: "Film",
        source: `${f.hub.origin}/api/health`,
      };
      await f.receiver.command({
        type: "enqueue",
        entry,
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => !!tv.load());
      const { playbackId } = tv.load()!;
      await f.receiver.command({ type: "pause", playbackId, paused: true });
      await f.receiver.command({
        type: "output",
        deviceId: f.receiver.id,
        level: 50,
      });
      await until(() => f.receiver.state.player.status !== "loading");
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(f.receiver.state.player.status, "paused");
      assert.equal(f.heard(1), 0);
    } finally {
      await f.close();
    }
  }
);

void test(
  "a film whose page closes while it loads paused can be moved",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
    try {
      const tv = await f.connect(2, "&video=1&audio=1");
      const entry = {
        id: "film",
        title: "Film",
        source: `${f.hub.origin}/api/health`,
      };
      await f.receiver.command({
        type: "enqueue",
        entry,
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => !!tv.load());
      const { playbackId } = tv.load()!,
        film = { playbackId, position: 40, duration: 100, seekable: true };
      tv.report(film);
      await until(() => f.receiver.state.player.status === "playing");
      await f.receiver.command({ type: "pause", playbackId, paused: true });
      tv.report({ ...film, status: "paused" });
      await until(() => f.receiver.state.player.status === "paused");
      const online = () =>
        f.receiver.state.devices?.find(({ id }) => id === tv.id)?.online;
      tv.socket.close();
      const again = await f.connect(2, "&video=1&audio=1");
      await until(() => again.load()?.paused === true);
      again.report({
        playbackId,
        status: "loading",
        position: 0,
        duration: null,
        seekable: false,
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      again.socket.close();
      await until(() => online() === false && !!f.receiver.state.player.error);

      await f.receiver.command({ type: "pause", playbackId, paused: false });
      assert.equal(f.receiver.state.player.status, "paused");
      const moved = await f.receiver.command({
        type: "solo",
        deviceId: f.receiver.id,
      });
      assert.ok(moved.ok, moved.error);
      await until(() => f.receiver.load()?.startPosition === 40);
    } finally {
      await f.close();
    }
  }
);

const heldFilm = async () => {
  let answer = Promise.resolve(),
    open = () => {},
    asked = 0;
  const server = createServer((_request, response) => {
    asked++;
    void answer.then(() => {
      response.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl",
      });
      response.end(
        "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:100\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:100,\nfilm.ts\n#EXT-X-ENDLIST\n"
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    source: `http://127.0.0.1:${port}/film.m3u8`,
    hold() {
      const before = asked;
      answer = new Promise((resolve) => (open = resolve));
      return () => asked > before;
    },
    open: () => open(),
    close() {
      open();
      server.closeAllConnections();
      server.close();
    },
  };
};

void test(
  "a room left alone forgets the speaker that never came",
  { timeout: 20_000 },
  async () => {
    const server = await heldFilm();
    const f = await liveFixture({
      extraDevices: 1,
      receiverQuery: "&video=1&audio=1",
    });
    try {
      const tv = await f.connect(2, "&video=1"),
        guest = await f.connect(3, "&audio=1");
      await f.speaker(3);
      const entry = { id: "film", title: "Film", source: server.source };
      const output = (
        deviceId: string,
        change: { level?: number; picture?: boolean }
      ) => f.receiver.command({ type: "output", deviceId, ...change });
      await f.receiver.command({
        type: "enqueue",
        entry,
        playNow: true,
        deviceId: tv.id,
      });
      await until(() => !!tv.load());
      const { playbackId } = tv.load()!,
        film = { playbackId, duration: 100, seekable: true };
      tv.report({ ...film, position: 10 });
      await until(() => f.receiver.state.player.status === "playing");
      await output(f.receiver.id, { picture: true });
      await until(() => !!f.receiver.load());
      f.receiver.report({ ...film, position: 11 });
      tv.report({ ...film, position: 11 });
      await new Promise((resolve) => setTimeout(resolve, 1500));

      const isAsked = server.hold();
      await output(guest.id, { level: 50 });
      await until(isAsked);
      const from = tv.messages.length;
      await output(f.receiver.id, { picture: false });
      await output(guest.id, { level: 0 });
      server.open();
      await f.receiver.command({ type: "seek", playbackId, position: 70 });
      for (const status of ["loading", "playing"])
        await until(() => f.receiver.state.player.status === status);
      const told = tv.messages
        .slice(from)
        .filter((message) => message.type === "player");
      assert.ok(
        !told.some(({ command }) => command.type === "load"),
        "it left its group"
      );

      const joins = f.receiver.messages.length;
      await output(f.receiver.id, { picture: true });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const beganAgain = f.receiver.messages
        .slice(joins)
        .some(
          (message) =>
            message.type === "state" &&
            message.state.player.status === "loading"
        );
      assert.ok(!beganAgain, "the film began again where it was sought");
    } finally {
      server.close();
      await f.close();
    }
  }
);

void test(
  "a screen whose second group never began still hears Pause",
  { timeout: 20_000 },
  async () => {
    const server = await heldFilm();
    const f = await liveFixture({ receiverQuery: "&audio=1" });
    try {
      const { tv, playbackId, told, from } = await joined(f, {
        source: server.source,
      });
      const output = (deviceId: string, level: number) =>
        tv.command({ type: "output", deviceId, level });
      await until(() =>
        told(from).some((command) => command.type === "follow")
      );
      const film = { playbackId, duration: 100, seekable: true };
      tv.report({ ...film, position: 12 });
      await until(
        () =>
          tv.state.outputs?.find(({ deviceId }) => deviceId === tv.id)
            ?.state === "playing"
      );
      await output(f.receiver.id, 0);
      await until(() =>
        told(from).some(
          (command) => command.type === "follow" && !command.follow
        )
      );
      tv.report({ ...film, position: 14 });
      await output(tv.id, 0);
      const isAsked = server.hold();
      await output(f.receiver.id, 50);
      await until(isAsked);
      tv.report({ ...film, position: 15 });
      await output(f.receiver.id, 0);

      const before = tv.messages.length;
      await tv.command({ type: "pause", playbackId, paused: true });
      const pause = { type: "pause", playbackId, paused: true };
      await until(() =>
        told(before).some((command) => isDeepStrictEqual(command, pause))
      );
    } finally {
      server.close();
      await f.close();
    }
  }
);

void test(
  "the compressor takes a station in the room that stays out of its group",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&audio=1" });
    try {
      const { tv, playbackId, told, from } = await joined(f, { station: true });
      await until(() => told(from).length > 0);
      await f.receiver.command({
        type: "output",
        deviceId: tv.id,
        level: 0,
        picture: false,
      });
      await until(() => f.receiver.state.outputs?.length === 1);
      const before = f.receiver.messages.length;
      const turned = await f.receiver.command({
        type: "compressor",
        playbackId,
        settings: { enabled: true },
      });
      assert.ok(turned.ok, turned.error);
      await until(() => loadsSince(f.receiver, before) === 1);
      assert.equal(f.receiver.load()?.compressor?.enabled, true);
      await until(() => !isListening(f.receiver));
    } finally {
      await f.close();
    }
  }
);

void test(
  "FX turned on in the room that stays are heard there",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const { tv, playbackId, told, from } = await joined(f);
      await until(() =>
        told(from).some((command) => command.type === "follow")
      );
      await f.receiver.command({
        type: "output",
        deviceId: tv.id,
        level: 0,
        picture: false,
      });
      await until(() => told(from).at(-1)?.type === "stop");
      const before = f.receiver.messages.length;
      const settings = { enabled: true, effects: [effect("Delay", "delay-1")] };
      const turned = await f.receiver.command({
        type: "fx",
        playbackId,
        settings,
      });
      assert.ok(turned.ok, turned.error);
      await until(() => loadsSince(f.receiver, before) > 0);
      assert.deepEqual(f.receiver.load()?.fx, settings);
      await until(() => !isListening(f.receiver));
    } finally {
      await f.close();
    }
  }
);

for (const paused of [false, true])
  void test(
    `the room that stays keeps its picture when it withdraws its sound${paused ? " during a pause" : ""}`,
    { timeout: 20_000 },
    async () => {
      const f = await liveFixture({ receiverQuery: "&video=1&audio=1" });
      try {
        const { tv, told, from, playbackId } = await joined(f, {
          addedBy: "tv",
          picture: true,
        });
        await until(() =>
          told(from).some((command) => command.type === "follow")
        );
        await until(() => !!f.receiver.load());
        f.receiver.report({ playbackId, position: 12, duration: 100 });
        await tv.command({
          type: "output",
          deviceId: tv.id,
          level: 0,
          picture: false,
        });
        await until(() => told(from).at(-1)?.type === "stop");
        if (paused) {
          await f.receiver.command({ type: "pause", playbackId, paused });
          await until(() => f.receiver.load()?.output?.sound === true);
        }
        const before = f.receiver.messages.length;
        await f.receiver.command({
          type: "sharing",
          sharing: { audio: false, video: true },
        });
        await new Promise((resolve) => setTimeout(resolve, 600));
        const commands = f.receiver.messages
          .slice(before)
          .flatMap((message) =>
            message.type === "player" ? [message.command] : []
          );
        const loads = commands.flatMap((command) =>
          command.type === "load" ? [command] : []
        );
        assert.deepEqual(
          loads.map(({ output }) => output),
          paused ? [{ picture: true, sound: false }] : []
        );
        assert.ok(!commands.some(({ type }) => type === "stop"));
      } finally {
        await f.close();
      }
    }
  );

void test(
  "the room that plays on isn't loaded again when the other stops sharing",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ receiverQuery: "&audio=1" });
    try {
      const { tv, playbackId, told, from } = await joined(f, { addedBy: "tv" });
      await until(() =>
        told(from).some((command) => command.type === "follow")
      );
      tv.report({ playbackId, position: 12, duration: 100 });
      await until(
        () =>
          tv.state.outputs?.find((output) => output.deviceId === tv.id)
            ?.state === "playing"
      );
      const before = tv.messages.length;
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: false, video: false },
      });
      await until(() =>
        told(before).some((command) => command.type === "follow")
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(loadsSince(tv, before), 0);
    } finally {
      await f.close();
    }
  }
);
