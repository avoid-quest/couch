import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { DEFAULT_COMPRESSOR_SETTINGS } from "@avoid.quest/media/effects";
import { effect } from "@avoid.quest/media/opendaw";

import { openStore } from "../src/server/store";
import { liveFixture, until } from "./live-input.fixture";

void test(
  "Direct compression prepares readable bytes without grouping, preserves position and device volume, and persists per Playback",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const client = f.publisher;
      assert.equal(
        (
          await client.command({
            type: "enqueue",
            playNow: true,
            deviceId: client.id,
            entry: {
              id: "film",
              title: "Film",
              source: `${f.hub.origin}/api/health`,
            },
          })
        ).ok,
        true
      );
      await until(() => !!client.load());
      const playbackId = client.load()!.playbackId,
        group = client.state.playback!;
      client.report({
        status: "paused",
        playbackId,
        position: 12.5,
        duration: 100,
        seekable: true,
      });
      await until(() => client.state.player.status === "paused");
      await client.command({ type: "volume", volume: 37 });
      const volume = client.state.player.volume;
      assert.deepEqual(client.state.compressor, DEFAULT_COMPRESSOR_SETTINGS);
      assert.equal(
        (
          await client.command({
            type: "compressor",
            playbackId,
            settings: { enabled: true, threshold: -24 },
          })
        ).ok,
        true
      );
      await until(() => client.load()?.compressor?.enabled === true);
      assert.equal(client.state.playback, group);
      assert.equal(client.load()!.startPosition, 12.5);
      assert.equal(client.load()!.paused, true);
      assert.equal(client.state.player.volume, volume);
      const count = () =>
        client.messages.filter(
          (message) =>
            message.type === "player" && message.command.type === "load"
        ).length;
      const before = count();
      for (const settings of [
        { gain: -2, ratio: 4 },
        { enabled: false },
        { enabled: true },
      ])
        assert.equal(
          (await client.command({ type: "compressor", playbackId, settings }))
            .ok,
          true
        );
      assert.equal(
        count(),
        before,
        "an already prepared Direct graph changes without a source reload"
      );
      assert.deepEqual(client.state.compressor, {
        ...DEFAULT_COMPRESSOR_SETTINGS,
        enabled: true,
        threshold: -24,
        ratio: 4,
        gain: -2,
      });
      const saved = openStore(f.databasePath, true);
      try {
        assert.deepEqual(
          saved.playback(group).compressor(),
          client.state.compressor
        );
      } finally {
        saved.close();
      }
      assert.equal(
        (
          await f.receiver.command({
            type: "compressor",
            playbackId,
            settings: { gain: 9 },
          })
        ).ok,
        false,
        "another private playback cannot be changed"
      );
      assert.equal(
        (
          await client.command({
            type: "compressor",
            playbackId: "old-item",
            settings: { enabled: false },
          })
        ).ok,
        false
      );
      await client.command({
        type: "enqueue",
        entry: {
          id: "next",
          title: "Next",
          source: `${f.hub.origin}/api/health`,
        },
      });
      await f.restart();
      const restored = await f.connect(0);
      const resumed = await restored.command({ type: "play", entryId: "film" });
      assert.equal(resumed.ok, true, resumed.error ?? "");
      assert.equal(restored.state.compressor?.threshold, -24);
      assert.equal(restored.state.compressor?.enabled, true);
    } finally {
      await f.close();
    }
  }
);

void test(
  "what a page may not read is loaded once more through Core for Bass, whenever that is turned, and for the compressor",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    const asked: (string | undefined)[] = [];
    const files = createServer(({ headers, url }, response) => {
      if (headers.origin) asked.push(url);
      setTimeout(
        () =>
          response.writeHead(200, { "content-type": "audio/wav" }).end("RIFF"),
        url?.startsWith("/slow") ? 500 : 0
      );
    });
    await new Promise<void>((resolve) => files.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(files.address() as AddressInfo).port}`;
    try {
      let client = f.publisher;
      const other = f.receiver,
        { id } = client;
      const play = (name: string) =>
        client.command({
          type: "enqueue",
          playNow: true,
          deviceId: id,
          entry: { id: name, title: name, source: `${origin}/${name}` },
        });
      const turn = (bass: number, treble: number, by = other) =>
        by.command({ type: "tone", deviceId: id, bass, treble });
      const loads = () =>
        client.messages.flatMap((message) =>
          message.type === "player" && message.command.type === "load"
            ? [message.command]
            : []
        );
      const isReadable = () => !!client.load()?.source.includes("/api/relay/");
      assert.equal(
        (await turn(1, 0)).ok,
        false,
        "a Device that shares no sound keeps its own"
      );
      await client.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });

      await play("film");
      await until(() => loads().length === 1);
      const { playbackId } = client.load()!;
      client.report({
        status: "paused",
        playbackId,
        position: 12.5,
        duration: 100,
        seekable: true,
      });
      await until(() => client.state.player.status === "paused");
      await Promise.all([turn(1, 0), turn(3, 0)]);
      await until(isReadable);
      assert.equal(client.load()!.startPosition, 12.5);
      await turn(3, 2);
      await turn(0, 0);
      assert.equal(loads().length, 2);
      const tones = client.messages.flatMap((message) =>
        message.type === "player" && message.command.type === "tone"
          ? [message.command.tone]
          : []
      );
      assert.deepEqual(tones.slice(-2), [{ bass: 3, treble: 2 }, undefined]);

      await play("slow-one");
      await until(() => client.load()?.source === `${origin}/slow-one`);
      const slow = client.load()!.playbackId;
      client.report({
        status: "playing",
        playbackId: slow,
        position: 5,
        duration: 100,
        seekable: true,
      });
      await until(() => client.state.player.status === "playing");
      asked.length = 0;
      const turned = turn(3, 0);
      await until(() => asked.includes("/slow-one"));
      await client.command({ type: "speed", playbackId: slow, speed: 1.5 });
      await turned;
      await until(isReadable);
      assert.equal(client.load()!.tone?.bass, 3);
      assert.equal(client.load()!.preferences?.speed, 1.5);
      await turn(0, 0);

      void play("slow");
      await until(() => asked.includes("/slow"));
      await turn(3, 0);
      await until(
        () => client.load()?.playbackId !== playbackId && isReadable()
      );
      assert.equal(client.load()!.tone?.bass, 3);
      await turn(0, 0);
      await play("next");
      await until(() => client.load()?.source === `${origin}/next`);
      client.socket.close();
      await until(
        () => !other.state.devices?.find((device) => device.id === id)?.online
      );
      await turn(3, 0);
      client = await f.connect(0, "&audio=1&video=1");
      await until(isReadable);
      assert.equal(client.load()!.tone?.bass, 3);

      await turn(0, 0);
      await play("last");
      await until(() => client.load()?.source === `${origin}/last`);
      await other.command({
        type: "selectPlayback",
        playbackId: client.state.playback!,
      });
      await until(() => !!other.state.player.playbackId);
      client.socket.close();
      await until(
        () => !other.state.devices?.find((device) => device.id === id)?.online
      );
      const compressor = {
        type: "compressor",
        playbackId: other.state.player.playbackId!,
        settings: { enabled: true },
      } as const;
      assert.equal((await other.command(compressor)).ok, true);
      client = await f.connect(0, "&audio=1&video=1");
      await until(() => !!client.load()?.compressor?.enabled && isReadable());

      await client.command({ type: "volume", deviceId: id, volume: 100 });
      await turn(6, 0);
      const level = () =>
        client.messages.flatMap((message) =>
          message.type === "player" && message.command.type === "volume"
            ? [message.command.volume]
            : []
        );
      await until(() => Math.round(level().at(-1)!) === 50);
      client.report({
        status: "playing",
        playbackId: client.load()!.playbackId,
        cantMix: true,
      });
      await until(() => level().at(-1) === 100);
      await until(() => client.state.player.cantMix === true);
    } finally {
      files.close();
      await f.close();
    }
  }
);

void test(
  "what plays through Core already isn't loaded again for the compressor or FX",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      const client = await f.connect(0, "", true);
      const entry = {
        id: "song",
        title: "Song",
        source: `${f.hub.origin}/api/health`,
      };
      await client.command({
        type: "enqueue",
        playNow: true,
        deviceId: client.id,
        entry,
      });
      await until(() => client.load()?.source.includes("/api/relay/") === true);
      const { playbackId, source } = client.load()!;
      client.report({
        status: "playing",
        playbackId,
        position: 12.5,
        duration: 100,
      });
      await until(() => client.state.player.status === "playing");
      const sent = () =>
        client.messages.flatMap((message) =>
          message.type === "player" ? [message.command.type] : []
        );
      const before = sent().length;
      const fx = { enabled: true, effects: [effect("Delay", "delay-1")] };
      await client.command({
        type: "compressor",
        playbackId,
        settings: { enabled: true },
      });
      await client.command({
        type: "compressor",
        playbackId,
        settings: { enabled: false },
      });
      assert.equal(
        (await client.command({ type: "fx", playbackId, settings: fx })).ok,
        true
      );
      await until(() => sent().length >= before + 3);
      assert.deepEqual(sent().slice(before), [
        "compressor",
        "compressor",
        "fx",
      ]);
      assert.equal(client.load()!.source, source);
    } finally {
      await f.close();
    }
  }
);

void test("older queues migrate with compression off, and corrupt saved settings cannot enter the DSP", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-compressor-store-")),
    path = join(directory, "couch.sqlite");
  try {
    const old = openStore(path);
    old.playback("old").saveMixTrim(73);
    old.close();
    const legacy = new DatabaseSync(path);
    legacy.exec("ALTER TABLE playback DROP COLUMN compressor");
    legacy.close();
    const migrated = openStore(path);
    assert.deepEqual(
      migrated.playback("old").compressor(),
      DEFAULT_COMPRESSOR_SETTINGS
    );
    assert.equal(migrated.playback("old").mixTrim(), 73);
    const editor = new DatabaseSync(path);
    for (const bad of [
      "not JSON",
      '{"enabled":true,"ratio":999}',
      '{"enabled":true,"unknown":1}',
    ]) {
      editor
        .prepare("UPDATE playback SET compressor = ? WHERE id = 'old'")
        .run(bad);
      assert.deepEqual(
        migrated.playback("old").compressor(),
        DEFAULT_COMPRESSOR_SETTINGS
      );
    }
    migrated
      .playback("old")
      .saveCompressor({ ...DEFAULT_COMPRESSOR_SETTINGS, enabled: true });
    assert.deepEqual(
      migrated.playback("unrelated").compressor(),
      DEFAULT_COMPRESSOR_SETTINGS
    );
    editor.close();
    migrated.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
