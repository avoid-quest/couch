import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SendspinCore,
  loadSendspinClientIdentity,
  type DecodedAudioChunk,
} from "@sendspin/sendspin-js";
import { WebSocket } from "ws";

import { sendspinVolume } from "../src/shared/volume";
import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present, statusOf } from "./values.fixture";

const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";

for (const intent of ["live", "relaxed"] as const)
  void test(
    `unmodified browser SDK receives encrypted ${intent} capture with its own buffering policy`,
    { timeout: 15_000 },
    async (t) => {
      const f = await liveFixture({
        media: { ffmpeg, recording: new Uint8Array() },
      });
      const host = await f.connect(-1),
        identity = present(f.identities[1]);
      const values = new Map<string, string>([
        ["sendspin-static-delay-ms", "200"],
      ]);
      const storage = {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
      };
      identity.id = loadSendspinClientIdentity(storage).clientId;
      const receiver = await f.connect(1);
      const authorization = await fetch(`${f.hub.origin}/api/audio/session`, {
        method: "POST",
        headers: { Authorization: `Bearer ${identity.token}` },
      });
      assert.equal(authorization.status, 204);
      const cookie = present(
        present(authorization.headers.get("set-cookie")).split(";")[0]
      );
      const originalSocket = globalThis.WebSocket;
      Object.defineProperty(globalThis, "WebSocket", {
        configurable: true,
        writable: true,
        value: class extends WebSocket {
          constructor(url: string | URL) {
            super(url, { headers: { Cookie: cookie } });
          }
        },
      });
      t.after(() => {
        globalThis.WebSocket = originalSocket;
      });
      const chunks: DecodedAudioChunk[] = [];
      const player = new SendspinCore({
        suite: "aesgcm",
        storage,
        url: `${f.hub.origin.replace(/^http/u, "ws")}/sendspin`,
        codecs: ["pcm"],
        minBufferMs: 150,
      });
      player.onAudioData = (chunk) => chunks.push(chunk);
      const undo = new AsyncDisposableStack();
      t.after(() => undo.disposeAsync());
      undo.defer(async () => {
        await f.close();
      });
      undo.defer(() => player.disconnect("user_request"));
      resultOk(
        await host.command({
          type: "publishLive",
          sourceId: "host-input",
          uploadToken: f.uploadToken,
          kind: "microphone",
          audio: true,
          video: false,
          audioDelivery: "pcm",
          intent,
        })
      );
      resultOk(
        await receiver.command({
          type: "playLive",
          sourceId: "host-input",
          deviceId: identity.id,
        })
      );
      await player.connect();
      assert.equal(player.clientId, identity.id);
      assert.equal(
        player.getSyncDelayMs(),
        0,
        "upstream ignores compensation saved before its timing fix"
      );
      const input = await f.streamCapture(
        host,
        "host-input",
        -1,
        (position, channel) =>
          0.2 *
          Math.sin((2 * Math.PI * 440 * position) / 48000) *
          (channel ? -1 : 1)
      );
      undo.defer(async () => {
        await input.stop();
      });
      await until(() => chunks.length > 5);
      assert.equal(player.currentFormat?.codec, "pcm");
      assert.equal(present(chunks[0]).sampleRate, 48000);
      assert.equal(present(chunks[0]).samples.length, 2);
      const length = intent === "live" ? 480 : 4800;
      assert.ok(
        chunks.every((chunk) => present(chunk.samples[0]).length === length)
      );
      assert.ok(
        chunks.every((chunk) => Number.isSafeInteger(chunk.serverTimeUs))
      );
      assert.ok(
        chunks.some((chunk) =>
          present(chunk.samples[0]).some((value) => value > 0.15)
        ),
        "the intended nonzero signal survives encryption, capture conversion and SDK decoding"
      );
      assert.ok(
        chunks.every((chunk) =>
          present(chunk.samples[0]).every(
            (value, i) =>
              Math.abs(value + present(present(chunk.samples[1])[i])) < 0.001
          )
        ),
        "the two input channels retain their opposite polarities"
      );
      const lead = intent === "live" ? 150_000 : 1_000_000;
      assert.ok(present(chunks[0]).serverTimeUs - input.origin >= lead);
      assert.ok(
        chunks.every(
          (chunk) => (chunk.serverTimeUs - input.origin - lead) % 1_000 === 0
        )
      );
      resultOk(
        await receiver.command({
          type: "volume",
          deviceId: identity.id,
          volume: 50,
        })
      );
      await until(() => player.volume === sendspinVolume(50));
    }
  );

void test(
  "encrypted init cannot claim another device behind an authenticated token",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture();
    const identity = present(f.identities[1]);
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    present(f.identities[0]).id = loadSendspinClientIdentity(storage).clientId;
    await f.connect(0);
    const player = new SendspinCore({
      suite: "aesgcm",
      storage,
      url: `${f.hub.origin.replace(/^http/u, "ws")}/api/audio/${identity.token}/sendspin`,
      codecs: ["pcm"],
      reconnect: { maxAttempts: 0 },
    });
    let closed = false;
    player.onConnectionClose = () => {
      closed = true;
    };
    t.after(async () => {
      player.disconnect("user_request");
      await f.close();
    });
    await player.connect().catch(() => {});
    await until(() => closed);
    assert.equal(player.isConnected, false);
    assert.equal(
      await statusOf(fetch(`${f.hub.origin}/api/audio/invalid-token/sendspin`)),
      401
    );
  }
);
