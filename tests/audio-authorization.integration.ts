import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  AudioCodec,
  beginClientHandshake,
  Identity,
  Roles,
  SendspinClient,
} from "@sonn-audio/node-sendspin";
import { WebSocket } from "ws";

import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import {
  textIn,
  present,
  answerTo,
  statusOf,
  firstOf,
  jsonIn,
} from "./values.fixture";

void test(
  "rebinding a paired ID refuses its old control and capture upload while host windows stay connected",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture({
        media: {
          ffmpeg: process.env.COUCH_TEST_FFMPEG ?? "ffmpeg",
          recording: new Uint8Array(),
        },
      }),
      identity = present(f.identities[0]);
    t.after(() => f.close());
    const host = await f.connect(-1),
      key = Identity.generate();
    f.identities.push({ key, id: key.peerId, token: "h".repeat(64) });
    const otherHost = await f.connect(f.identities.length - 1);
    for (const window of [host, otherHost]) {
      assert.equal(window.socket.readyState, WebSocket.OPEN);
      resultOk(
        await window.command({
          type: "sharing",
          sharing: { audio: true, video: false },
        })
      );
    }
    resultOk(
      await f.publisher.command({
        type: "publishLive",
        sourceId: "rebound-capture",
        uploadToken: f.uploadToken,
        kind: "microphone",
        audio: true,
        video: false,
        audioDelivery: "pcm",
      })
    );
    const capture = await f.streamCapture(f.publisher, "rebound-capture");
    t.after(() => capture.stop());
    const clock = once(capture.upload, "message");
    capture.upload.send(JSON.stringify({ type: "clock", clientUs: 1 }));
    const message = await firstOf(clock);
    assert.equal(
      jsonIn<{ type: string }>(String(message)).type,
      "clock",
      "the upload reaches the worker before rebinding"
    );
    assert.equal(capture.upload.readyState, WebSocket.OPEN);
    const oldId = identity.id;
    identity.id = Identity.generate().peerId;
    const rebound = await f.connect(0);
    assert.equal(rebound.id, identity.id);
    assert.equal(
      await statusOf(f.api("/api/devices/me")),
      200,
      "rebinding preserves the token"
    );
    await until(
      () =>
        f.publisher.socket.readyState === WebSocket.CLOSED &&
        capture.upload.readyState === WebSocket.CLOSED
    ).catch(() =>
      assert.deepEqual(
        {
          control: f.publisher.socket.readyState,
          upload: capture.upload.readyState,
        },
        { control: WebSocket.CLOSED, upload: WebSocket.CLOSED },
        "the old control connection and active capture upload must close after rebinding"
      )
    );
    assert.ok(
      !rebound.state.liveSources?.some((source) => source.deviceId === oldId)
    );
    for (const window of [host, otherHost]) {
      assert.equal(window.socket.readyState, WebSocket.OPEN);
      resultOk(
        await window.command({
          type: "sharing",
          sharing: { audio: true, video: false },
        })
      );
    }
    const refused = new WebSocket(capture.upload.url, { origin: f.hub.origin });
    refused.on("error", () => {});
    t.after(() => refused.terminate());
    const answered = Promise.withResolvers<number>();
    refused.once("open", () => answered.resolve(101));
    refused.once("unexpected-response", (request, response) => {
      response.resume();
      request.destroy();
      answered.resolve(present(response.statusCode));
    });
    assert.equal(
      await answered.promise,
      403,
      "old capture credentials cannot open another upload"
    );
  }
);

void test(
  "turning network sharing off closes an established paired audio session",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture(),
      identity = present(f.identities[1]);
    const player = new SendspinClient(identity.id, "Receiver", [Roles.PLAYER], {
      playerSupport: {
        supported_formats: [
          {
            codec: AudioCodec.PCM,
            sample_rate: 48000,
            channels: 2,
            bit_depth: 16,
          },
        ],
        buffer_capacity: 65536,
        supported_commands: [],
      },
    });
    t.after(async () => {
      await player.disconnect();
      await f.close();
    });
    await player.connect(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`
    );
    assert.equal(player.isConnected, true);
    assert.equal(
      await statusOf(f.api("/api/settings/sharing", { enabled: false })),
      200
    );
    await until(() => !player.isConnected);
  }
);

void test(
  "an unfinished Noise handshake cannot hold an audio connection indefinitely",
  { timeout: 15_000 },
  async (t) => {
    const f = await liveFixture(),
      identity = present(f.identities[1]);
    const socket = new WebSocket(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`
    );
    socket.on("error", () => {});
    t.after(async () => {
      socket.terminate();
      await f.close();
    });
    await once(socket, "open");
    const greeting = once(socket, "message");
    socket.send(
      beginClientHandshake({
        identity: identity.key,
        suite: "25519_AESGCM_SHA256",
      }).clientInit
    );
    await greeting;
    const closed = await Promise.race([
      once(socket, "close").then(() => true),
      sleep(11_000, false, { ref: false }),
    ]);
    assert.equal(
      closed,
      true,
      "the deadline must cover the complete handshake, not just its first frame"
    );
  }
);

void test(
  "pairing a device again closes audio and publications authorized with its old token",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture(),
      identity = present(f.identities[0]);
    const player = new SendspinClient(
      identity.id,
      "Publisher",
      [Roles.PLAYER],
      {
        playerSupport: {
          supported_formats: [
            {
              codec: AudioCodec.PCM,
              sample_rate: 48000,
              channels: 2,
              bit_depth: 16,
            },
          ],
          buffer_capacity: 65536,
          supported_commands: [],
        },
      }
    );
    t.after(async () => {
      await player.disconnect();
      await f.close();
    });
    await player.connect(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`
    );
    await f.publish("old-token-publication", "microphone");
    const paired = await fetch(`${f.hub.origin}/api/pair`, {
      method: "POST",
      headers: { Origin: f.hub.origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        code: f.hub.pairingCode,
        id: identity.id,
        name: "Publisher",
      }),
    });
    assert.equal(paired.status, 200);
    assert.equal(
      await statusOf(f.api("/api/devices/me")),
      401,
      "the old bearer token is already invalid"
    );
    await until(() => !player.isConnected);
    await until(() => f.publisher.socket.readyState === WebSocket.CLOSED);
    await until(
      () =>
        !f.receiver.state.liveSources?.some(
          (source) => source.id === "old-token-publication"
        )
    );
  }
);

void test(
  "audio session cookies and both upgrade routes retain host, origin and token checks",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture(),
      identity = present(f.identities[1]),
      sockets: WebSocket[] = [];
    t.after(async () => {
      for (const socket of sockets) socket.terminate();
      await f.close();
    });
    const authorize = (headers: Record<string, string> = {}) =>
      fetch(`${f.hub.origin}/api/audio/session`, {
        method: "POST",
        headers: { Authorization: `Bearer ${identity.token}`, ...headers },
      });
    const response = await authorize();
    assert.equal(response.status, 204);
    const cookie = present(response.headers.get("set-cookie"));
    assert.match(cookie, /; HttpOnly; SameSite=Strict; Path=\/sendspin$/u);
    assert.doesNotMatch(
      cookie,
      /Domain=|Max-Age=|Expires=/iu,
      "the cookie is host-only and lasts for the browser session"
    );
    assert.equal(
      await statusOf(authorize({ Origin: "https://evil.example" })),
      403
    );
    const wrongHost = await answerTo(
      httpRequest(`${f.hub.origin}/api/audio/session`, {
        method: "POST",
        headers: {
          Host: "evil.example",
          Authorization: `Bearer ${identity.token}`,
        },
      })
    );
    assert.equal(wrongHost.statusCode, 403);
    assert.equal(
      await statusOf(authorize({ Authorization: "Bearer invalid" })),
      401
    );
    const secure = await answerTo(
      httpsRequest(
        `${f.hub.origin.replace("http:", "https:")}/api/audio/session`,
        {
          method: "POST",
          rejectUnauthorized: false,
          headers: { Authorization: `Bearer ${identity.token}` },
        }
      )
    );
    assert.match(secure.headers["set-cookie"]?.[0] ?? "", /; Secure$/u);
    const upgrade = (path: string, headers: Record<string, string> = {}) => {
      const { promise, resolve } = Promise.withResolvers<number>();
      const socket = new WebSocket(
        `${f.hub.origin.replace("http:", "ws:")}${path}`,
        { headers }
      );
      sockets.push(socket);
      socket.once("open", () => resolve(101));
      socket.on("error", () => resolve(0));
      socket.once("unexpected-response", (request, reply) => {
        reply.resume();
        request.destroy();
        resolve(present(reply.statusCode));
      });
      return promise;
    };
    assert.equal(await upgrade("/sendspin"), 401);
    const headers = { Cookie: present(cookie.split(";")[0]) };
    for (const path of ["/sendspin", `/api/audio/${identity.token}/sendspin`]) {
      assert.equal(
        await upgrade(path, { ...headers, Origin: "https://evil.example" }),
        403
      );
      assert.equal(
        await upgrade(path, { ...headers, Host: "evil.example" }),
        403
      );
      assert.equal(
        await upgrade(path, headers),
        101,
        "non-browser clients may omit Origin but still need their token"
      );
    }
    assert.equal(
      await statusOf(
        fetch(`${f.hub.origin}/api/devices/${identity.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${"h".repeat(64)}` },
        })
      ),
      200
    );
    assert.equal(
      await upgrade("/sendspin", headers),
      401,
      "revocation also invalidates a retained cookie"
    );
  }
);

void test(
  "plaintext hello cannot claim another device behind an authenticated token",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture(),
      identity = present(f.identities[1]);
    const socket = new WebSocket(
      `${f.hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`
    );
    socket.on("error", () => {});
    t.after(async () => {
      socket.terminate();
      await f.close();
    });
    await once(socket, "open");
    const received: string[] = [];
    socket.on("message", (data) => received.push(textIn(data)));
    socket.send(
      JSON.stringify({
        type: "client/hello",
        payload: {
          client_id: present(f.identities[0]).id,
          version: 1,
          supported_roles: ["controller@v1"],
        },
      })
    );
    await once(socket, "close");
    assert.deepEqual(received, []);
  }
);

void test(
  "after twenty wrong codes pairing waits, whoever tries",
  { timeout: 10_000 },
  async (t) => {
    const f = await liveFixture();
    t.after(() => f.close());
    const body = {
      code: "wrong",
      id: Identity.generate().peerId,
      name: "Unpaired",
    };
    for (let attempt = 0; attempt < 21; attempt++) {
      const response = await fetch(`${f.hub.origin}/api/pair`, {
        method: "POST",
        headers: { Origin: f.hub.origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, attempt < 20 ? 401 : 429);
    }
  }
);
