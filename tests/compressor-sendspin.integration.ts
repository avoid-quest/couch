import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { DEFAULT_COMPRESSOR_SETTINGS } from "@avoid.quest/media/effects";
import {
  AudioCodec,
  Identity,
  Roles,
  SendspinClient,
} from "@sonn-audio/node-sendspin";
import { WebSocketServer } from "ws";

import { createSendspin } from "../src/server/sendspin";
import type { PlayerState } from "../src/shared/protocol";
import { present, closed, listening } from "./values.fixture";
const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
const available =
  spawnSync(ffmpeg, ["-version"], { stdio: "ignore" }).status === 0;
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 8000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "Timed out waiting for compressed audio");
    await sleep(10);
  }
}

void test(
  "one compressed Sendspin mix feeds Opus and PCM, preserves timestamps, and applies paused edits",
  {
    timeout: 30_000,
    skip: !available && "Set COUCH_TEST_FFMPEG to a real FFmpeg.",
  },
  async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "couch-compressor-sendspin-")),
      clients: SendspinClient[] = [];
    const keys = [
      Identity.generate(),
      Identity.generate(),
      Identity.generate(),
    ];
    const core = createSendspin({
      name: "Compressor fixture",
      admit: (id) => keys.some((key) => key.peerId === id),
      changed: () => {},
      ffmpeg: () => Promise.resolve(ffmpeg),
    });
    let state: PlayerState | undefined;
    const group = core.group("compressed", (next) => {
      state = next;
    });
    const server = createServer((_request, response) => {
      response.setHeader("Content-Type", "audio/wav");
      response.end(readFileSync(join(directory, "tone.wav")));
    });
    const sockets = new WebSocketServer({ server, path: "/sendspin" });
    sockets.on("connection", (socket, request) => core.accept(socket, request));
    t.after(async () => {
      group.close();
      await core.close();
      await Promise.all(clients.map((client) => client.disconnect()));
      await closed(sockets);
      server.closeAllConnections();
      await closed(server);
      rmSync(directory, { recursive: true, force: true });
    });
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.8*sin(2*PI*997*t)|0.4*sin(2*PI*997*t):s=48000",
      "-t",
      "30",
      join(directory, "tone.wav"),
    ]);
    await listening(server);
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    async function receiver(index: number, codec: AudioCodec) {
      const key = present(keys[index]),
        frames: { timestamp: number; bytes: Buffer }[] = [];
      let starts = 0,
        clears = 0,
        ends = 0;
      const client = new SendspinClient(
        key.peerId,
        `Receiver ${index}`,
        [Roles.PLAYER],
        {
          playerSupport: {
            supported_formats: [
              { codec, channels: 2, sample_rate: 48_000, bit_depth: 16 },
            ],
            buffer_capacity: 2_000_000,
            supported_commands: [],
          },
        }
      );
      clients.push(client);
      client.addStreamStartListener(() => {
        starts++;
        frames.length = 0;
      });
      client.addStreamClearListener(() => {
        clears++;
        frames.length = 0;
      });
      client.addStreamEndListener(() => {
        ends++;
        frames.length = 0;
      });
      client.addAudioChunkListener((timestamp, bytes) =>
        frames.push({ timestamp, bytes: Buffer.from(bytes) })
      );
      await client.connect(`${origin.replace("http:", "ws:")}/sendspin`, {
        timeoutMs: 3000,
      });
      return {
        id: key.peerId,
        frames,
        get starts() {
          return starts;
        },
        get clears() {
          return clears;
        },
        get ends() {
          return ends;
        },
      };
    }
    const pcm = await receiver(0, AudioCodec.PCM),
      opus = await receiver(1, AudioCodec.OPUS);
    group.members([
      { deviceId: pcm.id, level: 100 },
      { deviceId: opus.id, level: 37 },
    ]);
    group.send({
      type: "load",
      playbackId: "tone",
      source: `${origin}/tone.wav`,
      compressor: { ...DEFAULT_COMPRESSOR_SETTINGS, enabled: true },
    });
    await until(() => pcm.frames.length > 10 && opus.frames.length > 10);
    const rms = (channel: number) => {
      const bytes = present(pcm.frames[10]).bytes;
      let sum = 0;
      for (let i = channel * 2; i < bytes.length; i += 4)
        sum += (bytes.readInt16LE(i) / 32768) ** 2;
      return Math.sqrt(sum / (bytes.length / 4));
    };
    const compressedRms = rms(0);
    assert.ok(
      compressedRms < 0.35 && compressedRms > 0.1,
      `Expected gain reduction, received ${compressedRms}`
    );
    assert.ok(
      Math.abs(rms(0) / rms(1) - 2) < 0.01,
      "Stereo-linked compression changed the channel balance"
    );
    for (let i = 1; i < pcm.frames.length; i++)
      assert.equal(
        present(pcm.frames[i]).timestamp - present(pcm.frames[i - 1]).timestamp,
        100_000
      );
    for (let i = 1; i < opus.frames.length; i++)
      assert.equal(
        present(opus.frames[i]).timestamp -
          present(opus.frames[i - 1]).timestamp,
        60_000
      );
    const late = await receiver(2, AudioCodec.PCM);
    group.members([
      { deviceId: pcm.id, level: 100 },
      { deviceId: opus.id, level: 37 },
      { deviceId: late.id, level: 10 },
    ]);
    await until(() => late.frames.length > 2);
    await until(() =>
      late.frames.every((frame) =>
        pcm.frames.some((original) => original.timestamp === frame.timestamp)
      )
    );
    const originals = new Map(
      pcm.frames.map((frame) => [frame.timestamp, frame.bytes])
    );
    for (const frame of late.frames)
      assert.deepEqual(
        frame.bytes,
        originals.get(frame.timestamp),
        "A receiver's volume must not change the shared samples"
      );
    const pausedEnds = pcm.ends;
    group.send({ type: "pause", playbackId: "tone", paused: true });
    await until(() => state?.status === "paused" && pcm.ends > pausedEnds);
    group.send({
      type: "compressor",
      playbackId: "tone",
      settings: {
        ...DEFAULT_COMPRESSOR_SETTINGS,
        enabled: true,
        ratio: 1,
        gain: -6,
      },
    });
    assert.equal(state?.status, "paused");
    group.send({ type: "pause", playbackId: "tone", paused: false });
    await until(() => pcm.frames.length > 10);
    assert.ok(
      Math.abs(rms(0) - (0.8 / Math.sqrt(2)) * 10 ** (-6 / 20)) < 0.003,
      "Paused settings were not applied on resume"
    );
    const clears = pcm.clears;
    group.send({
      type: "compressor",
      playbackId: "tone",
      settings: DEFAULT_COMPRESSOR_SETTINGS,
    });
    await until(() => pcm.clears > clears && pcm.frames.length > 10);
    assert.ok(
      Math.abs(rms(0) - 0.8 / Math.sqrt(2)) < 0.003,
      "Disabling did not restore unprocessed samples"
    );
    const cuts = pcm.clears;
    group.send({ type: "seek", playbackId: "tone", position: 5.0003 });
    await until(() => pcm.clears > cuts && pcm.frames.length > 0);
    const begins = Array.from({ length: 12 }, (_, i) =>
      present(pcm.frames[0]).bytes.readInt16LE(i * 4)
    );
    assert.ok(
      Math.max(...begins.map(Math.abs)) < 0.1 * 0.8 * 32768,
      `The sound clicks where it was cut: ${begins.join(" ")}`
    );
    const liveClears = pcm.clears;
    group.send({
      type: "load",
      playbackId: "live",
      source: `${origin}/tone.wav`,
      liveSourceId: "capture",
      compressor: {
        ...DEFAULT_COMPRESSOR_SETTINGS,
        enabled: true,
        threshold: -60,
      },
    });
    await until(
      () =>
        pcm.clears > liveClears &&
        pcm.frames.length > 10 &&
        state?.playbackId === "live"
    );
    assert.ok(
      Math.abs(rms(0) - 0.8 / Math.sqrt(2)) < 0.003,
      "Buffered live sharing was compressed"
    );
  }
);
