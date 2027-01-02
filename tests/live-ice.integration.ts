import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { Identity } from "@sonn-audio/node-sendspin";
import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { liveTurnFromEnvironment } from "../src/server/live-ice";
import { openStore } from "../src/server/store";
import { textIn, present, statusOf, bodyOf, jsonIn } from "./values.fixture";

void test("TURN environment configuration is optional and requires a complete TURN URL and credentials", () => {
  assert.equal(liveTurnFromEnvironment({}), undefined);
  assert.deepEqual(
    liveTurnFromEnvironment({
      COUCH_LIVE_TURN_URL: "turn:relay.example:3478?transport=tcp",
      COUCH_LIVE_TURN_USERNAME: "fixture",
      COUCH_LIVE_TURN_CREDENTIAL: "fixture-credential",
    }),
    {
      urls: "turn:relay.example:3478?transport=tcp",
      username: "fixture",
      credential: "fixture-credential",
    }
  );
  for (const environment of [
    { COUCH_LIVE_TURN_URL: "https://relay.example" },
    { COUCH_LIVE_TURN_URL: "turn:relay.example:3478" },
    { COUCH_LIVE_TURN_CREDENTIAL: "fixture-credential" },
  ]) {
    assert.throws(
      () => liveTurnFromEnvironment(environment),
      (thrown) =>
        thrown instanceof Error &&
        !thrown.message.includes("fixture-credential")
    );
  }
});

void test("TURN credentials reach only admitted paired devices and never public discovery", async () => {
  const directory = await mkdtemp(join(tmpdir(), "couch-live-ice-"));
  const databasePath = join(directory, "couch.sqlite"),
    hostToken = "h".repeat(64);
  const store = openStore(databasePath, true);
  const id = Identity.generate().peerId,
    token = store.pair(id, "Receiver");
  store.close();
  const liveTurn = {
    urls: "turn:relay.example:3478?transport=tcp",
    username: "fixture",
    credential: "fixture-credential",
  };
  const hub = await createHub({
    databasePath,
    hostToken,
    hostname: "127.0.0.1",
    port: 0,
    liveTurn,
  });
  const request = (deviceToken?: string, origin = hub.origin) =>
    fetch(`${hub.origin}/api/live/ice-servers`, {
      headers: {
        Origin: origin,
        ...(deviceToken ? { Authorization: `Bearer ${deviceToken}` } : {}),
      },
    });
  try {
    assert.equal(await statusOf(request()), 401);
    assert.equal(await statusOf(request("invalid")), 401);
    assert.equal(
      await statusOf(request(token, "https://foreign.example")),
      403
    );
    const admitted = await request(token);
    assert.equal(admitted.status, 200);
    assert.equal(admitted.headers.get("cache-control"), "no-store");
    assert.deepEqual(await admitted.json(), [liveTurn]);
    const answer = await request(hostToken);
    assert.deepEqual(await answer.json(), [liveTurn]);
    const discovery = await fetch(`${hub.origin}/api/connection`).then(
      (response) => response.text()
    );
    assert.ok(!discovery.includes(liveTurn.username));
    assert.ok(!discovery.includes(liveTurn.credential));
    assert.equal(
      await statusOf(
        fetch(`${hub.origin}/api/devices/${id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${hostToken}`, Origin: hub.origin },
        })
      ),
      200
    );
    assert.equal(await statusOf(request(token)), 401);
    assert.deepEqual(
      await bodyOf(request(hostToken)),
      [liveTurn],
      "device removal must not change external relay settings"
    );
    const disabled = await fetch(`${hub.origin}/api/settings/sharing`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${hostToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(disabled.status, 200);
    const rejected = await request(token);
    assert.equal(rejected.status, 503);
    const all = await rejected.text();
    assert.ok(!all.includes(liveTurn.credential));
  } finally {
    await hub.close();
    await rm(directory, { recursive: true, force: true });
  }
});

void test(
  "a host can save a relay for paired playback and keep it across a normal restart",
  { timeout: 5000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "couch-live-relay-"));
    const databasePath = join(directory, "couch.sqlite"),
      hostToken = "h".repeat(64);
    const store = openStore(databasePath, true);
    const id = Identity.generate().peerId,
      token = store.pair(id, "Receiver");
    const controller = store.pair(Identity.generate().peerId, "Phone");
    store.close();
    const relay = {
      urls: "turn:relay.example:3478?transport=tcp",
      username: "fixture",
      credential: "fixture-credential",
    };
    let hub = await createHub({
      databasePath,
      hostToken,
      hostname: "127.0.0.1",
      port: 0,
    });
    const request = (path: string, bearer = hostToken, body?: unknown) =>
      fetch(`${hub.origin}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${bearer}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const socket = new WebSocket(
      `${hub.origin.replace("http", "ws")}/api/ws?token=${token}&device=${id}`,
      { headers: { Origin: hub.origin } }
    );
    type Update = { type: string; iceServers?: RTCIceServer[] };
    const updates: Update[] = [];
    socket.on("message", (data) => updates.push(jsonIn<Update>(textIn(data))));
    const waitUpdate = async (count: number) => {
      const deadline = Date.now() + 1000;
      while (
        updates.filter((message) => message.type === "liveIceServers").length <
        count
      ) {
        assert.ok(
          Date.now() < deadline,
          "connected devices receive current ICE without reloading"
        );
        await sleep(5);
      }
      return present(
        updates.filter((message) => message.type === "liveIceServers").at(-1)
      ).iceServers;
    };
    try {
      await once(socket, "open");
      assert.deepEqual(
        await waitUpdate(1),
        [],
        "socket admission closes the race after the initial ICE fetch"
      );
      const save = await request("/api/settings/live-relay", hostToken, {
        relay,
      });
      assert.equal(
        save.status,
        200,
        "normal packaged settings must configure the proven relay route without launch variables"
      );
      const answer = await request("/api/live/ice-servers", token);
      assert.deepEqual(await answer.json(), [relay]);
      assert.deepEqual(await waitUpdate(2), [relay]);
      socket.close();
      await once(socket, "close");
      assert.deepEqual(
        await bodyOf(request("/api/settings/live-relay", token)),
        {
          relay,
          source: "saved",
        }
      );
      for (const body of [undefined, { relay: null }]) {
        const refused = await request(
          "/api/settings/live-relay",
          controller,
          body
        );
        assert.equal(refused.status, 403);
        const all = await refused.text();
        assert.ok(!all.includes(relay.credential));
      }
      assert.equal(
        await statusOf(request("/api/settings/live-relay", "unpaired")),
        401
      );
      assert.equal(
        await statusOf(
          fetch(`${hub.origin}/api/devices/${id}/role`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${hostToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ role: "controller" }),
          })
        ),
        200
      );
      assert.equal(
        await statusOf(request("/api/settings/live-relay", token)),
        403
      );
      assert.equal(
        await statusOf(
          request("/api/settings/live-relay", token, { relay: null })
        ),
        403
      );
      assert.equal(
        await statusOf(request("/api/live/ice-servers", "invalid")),
        401
      );
      for (const path of ["/api/connection", "/api/health"]) {
        const body = await fetch(`${hub.origin}${path}`).then((response) =>
          response.text()
        );
        assert.ok(!body.includes(relay.credential));
      }
      const invalid = await request("/api/settings/live-relay", hostToken, {
        relay: { ...relay, urls: "https://invalid.example" },
      });
      assert.equal(invalid.status, 400);
      const refusal = await invalid.text();
      assert.ok(!refusal.includes(relay.credential));
      await hub.close();
      hub = await createHub({
        databasePath,
        hostToken,
        hostname: "127.0.0.1",
        port: 0,
      });
      assert.deepEqual(
        await bodyOf(request("/api/live/ice-servers", token)),
        [relay],
        "restart with no TURN launch configuration retains authenticated ICE"
      );
      assert.deepEqual(await bodyOf(request("/api/settings/live-relay")), {
        relay,
        source: "saved",
      });
      assert.equal(
        await statusOf(
          request("/api/settings/live-relay", hostToken, { relay: null })
        ),
        200
      );
      await hub.close();
      hub = await createHub({
        databasePath,
        hostToken,
        hostname: "127.0.0.1",
        port: 0,
        liveTurn: relay,
      });
      assert.deepEqual(
        await bodyOf(request("/api/live/ice-servers", token)),
        [],
        "saved removal overrides launch defaults"
      );
    } finally {
      socket.terminate();
      await hub.close();
      await rm(directory, { recursive: true, force: true });
    }
  }
);
