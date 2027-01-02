import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, rename, rm } from "node:fs/promises";
import { createConnection } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { selectLan } from "../src/server/lan-listener";
import { openStore } from "../src/server/store";
import type { LiveRelay } from "../src/shared/live-relay";
import {
  textIn,
  present,
  statusOf,
  bodyOf,
  firstOf,
  jsonIn,
} from "./values.fixture";

type IceServer = Partial<LiveRelay> & Pick<LiveRelay, "urls">;
const isRelay = (server: IceServer): server is LiveRelay =>
  server.urls.startsWith("turn:") && !!server.username && !!server.credential;

type OwnRelay = {
  enabled: boolean;
  status: string;
  error?: string;
  relay?: LiveRelay;
};
const readRelay = async (response: Response) => {
  const relay = await bodyOf<OwnRelay>(response);
  return relay;
};

const relayExecutable = join(
  process.cwd(),
  "build/live-relay",
  process.platform === "win32" ? "couch-relay.exe" : "couch-relay"
);
const network = Object.entries(networkInterfaces()).flatMap(
  ([name, entries]) => {
    try {
      return [selectLan({ [name]: entries }, name)];
    } catch {
      return [];
    }
  }
)[0];
const reachable = (url: string) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const [host, port] = present(url.slice(5).split("?")[0]).split(":");
  const socket = createConnection({ host, port: Number(port) });
  socket.once("connect", () => {
    socket.destroy();
    resolve(true);
  });
  socket.once("error", () => resolve(false));
  return promise;
};

void test(
  "device removal retires cached TURN credentials and existing allocations, and refreshes surviving devices",
  { skip: !network, timeout: 30000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "couch-relay-revoke-"));
    const clientExecutable = join(
      directory,
      process.platform === "win32" ? "turn-client.exe" : "turn-client"
    );
    const executable = join(
      directory,
      process.platform === "win32" ? "relay.exe" : "relay"
    );
    await copyFile(relayExecutable, executable);
    execFileSync("go", ["test", "-c", "-o", clientExecutable, "."], {
      cwd: "native/live-relay",
      stdio: "pipe",
    });
    const previous = process.env.COUCH_LAN_INTERFACE,
      previousAddress = process.env.COUCH_LAN_ADDRESS;
    process.env.COUCH_LAN_INTERFACE = present(network).name;
    process.env.COUCH_LAN_ADDRESS = present(network).address;
    const databasePath = join(directory, "couch.sqlite"),
      hostToken = "h".repeat(64),
      removedId = "r".repeat(43),
      survivorId = "s".repeat(43);
    const store = openStore(databasePath, true);
    store.saveLocalRelayEnabled(true);
    const removedToken = store.pair(removedId, "Removed"),
      survivorToken = store.pair(survivorId, "Survivor");
    store.close();
    const hub = await createHub({
      databasePath,
      hostToken,
      port: 0,
      managedLan: true,
      advertisedUrls: [],
      relayExecutable: executable,
      liveTurn: {
        urls: "turn:external.invalid:3478",
        username: "external",
        credential: "external-test",
      },
    });
    t.after(async () => {
      await hub.close();
      if (previous === undefined) delete process.env.COUCH_LAN_INTERFACE;
      else process.env.COUCH_LAN_INTERFACE = previous;
      if (previousAddress === undefined) delete process.env.COUCH_LAN_ADDRESS;
      else process.env.COUCH_LAN_ADDRESS = previousAddress;
      await rm(directory, { recursive: true, force: true });
    });
    const request = (path: string, token = hostToken, method = "GET") =>
      fetch(`${hub.origin}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, Origin: hub.origin },
      });
    const currentRelay = async (token: string) => {
      const all = await bodyOf<IceServer[]>(
        request("/api/live/ice-servers", token)
      );
      return all.find(isRelay);
    };
    const deadline = Date.now() + 4000;
    let original: LiveRelay | undefined;
    while (!(original = await currentRelay(removedToken))) {
      assert.ok(Date.now() < deadline);
      await sleep(10);
    }
    const client = async (relay: LiveRelay) => {
      const child = spawn(
        clientExecutable,
        ["-test.run=^TestRevocationClientProcess$"],
        {
          env: { ...process.env, COUCH_TEST_REVOCATION_CLIENT: "1" },
          stdio: ["pipe", "pipe", "pipe"],
        }
      );
      const exited = once(child, "close");
      t.after(() => {
        child.kill();
      });
      const lines = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
      ]();
      child.stdin.on("error", () => {});
      child.stdin.write(`${JSON.stringify(relay)}\n`);
      const response = async () => {
        const { value } = await lines.next();
        return jsonIn<{
          allocated?: boolean;
          released?: boolean;
        }>(value ?? "null");
      };
      const { allocated } = await response();
      return {
        allocated,
        async released() {
          child.stdin.end('"released"\n');
          const { released } = await response();
          assert.equal(released, true);
          const code = await firstOf(exited);
          assert.equal(code, 0);
        },
        async close() {
          child.stdin.end();
          const code = await firstOf(exited);
          assert.equal(code, 0);
        },
      };
    };
    const existing = await client(original);
    assert.equal(
      existing.allocated,
      true,
      "cached credentials can relay real data before removal"
    );
    const updates: LiveRelay[][] = [];
    const socket = new WebSocket(
      `${hub.origin.replace("http", "ws")}/api/ws?token=${survivorToken}&device=${survivorId}`,
      { origin: hub.origin }
    );
    t.after(() => socket.terminate());
    socket.on("message", (data) => {
      const message = jsonIn<{ type: string; iceServers?: IceServer[] }>(
        textIn(data)
      );
      if (message.type === "liveIceServers")
        updates.push(present(message.iceServers).filter(isRelay));
    });
    await once(socket, "open");
    assert.equal(
      await statusOf(request(`/api/devices/${removedId}`, hostToken, "DELETE")),
      200
    );
    assert.equal(
      await statusOf(request("/api/live/ice-servers", removedToken)),
      401
    );
    await existing.released();
    const cached = await client(original);
    assert.equal(
      cached.allocated,
      false,
      "old endpoint must refuse new allocations"
    );
    await cached.close();
    const fresh = await currentRelay(survivorToken);
    assert.ok(
      fresh && fresh.credential !== original.credential,
      "remaining device receives rotated credentials"
    );
    const replay = await client({ ...original, urls: fresh.urls });
    assert.equal(
      replay.allocated,
      false,
      "cached credentials must also fail against the replacement endpoint"
    );
    await replay.close();
    const admitted = await client(fresh);
    assert.equal(
      admitted.allocated,
      true,
      "surviving device can relay real data with fresh credentials"
    );
    const updateDeadline = Date.now() + 2000;
    while (
      !updates.some((values) =>
        values.some((value) => value.credential === fresh.credential)
      )
    ) {
      assert.ok(
        Date.now() < updateDeadline,
        "surviving socket must receive fresh ICE"
      );
      await sleep(10);
    }
    assert.ok(
      updates.some((values) => values.length === 0),
      "old credentials are withdrawn during rotation"
    );
    await rename(executable, `${executable}.retired`);
    assert.equal(
      await statusOf(
        request(`/api/devices/${survivorId}`, hostToken, "DELETE")
      ),
      200
    );
    await admitted.released();
    assert.equal(
      await statusOf(request("/api/live/ice-servers", survivorToken)),
      401
    );
    assert.equal(await currentRelay(hostToken), undefined);
    assert.equal(
      await statusOf(
        readRelay(await request("/api/settings/live-relay/local"))
      ),
      "error"
    );
  }
);

void test(
  "the bundled relay is opt-in, persisted, and stops with network sharing and Core",
  { skip: !network, timeout: 10000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "couch-builtin-relay-"));
    const previousInterface = process.env.COUCH_LAN_INTERFACE;
    process.env.COUCH_LAN_INTERFACE = present(network).name;
    const hostToken = "h".repeat(64),
      databasePath = join(directory, "couch.sqlite");
    const options = {
      databasePath,
      hostToken,
      port: 0,
      managedLan: true,
      advertisedUrls: [],
      relayExecutable,
    };
    let hub = await createHub(options);
    const request = (path: string, body?: unknown, token = hostToken) =>
      fetch(`${hub.origin}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    t.after(async () => {
      await hub.close();
      if (previousInterface === undefined)
        delete process.env.COUCH_LAN_INTERFACE;
      else process.env.COUCH_LAN_INTERFACE = previousInterface;
      await rm(directory, { recursive: true, force: true });
    });
    const initial = await request("/api/settings/live-relay/local");
    assert.equal(
      initial.status,
      200,
      "normal app must offer its own relay without external infrastructure"
    );
    const { enabled } = await readRelay(initial);
    assert.equal(enabled, false);
    const external = {
      urls: "turn:external.invalid:3478",
      username: "external",
      credential: "external-test",
    };
    await request("/api/settings/live-relay", { relay: external });
    const state = () =>
      request("/api/settings/live-relay/local").then(readRelay);
    const ice = () => bodyOf<RTCIceServer[]>(request("/api/live/ice-servers"));
    const turns = async () => {
      const all = await ice();
      return all.filter((value) => String(value.urls).startsWith("turn:"));
    };
    const running = async () => {
      const deadline = Date.now() + 3000;
      for (;;) {
        const current = await state();
        if (current.status === "running")
          return { ...current, relay: present(current.relay) };
        assert.ok(Date.now() < deadline, "bundled relay must become ready");
        assert.notEqual(current.status, "error", current.error);
        await sleep(10);
      }
    };
    assert.equal(
      await statusOf(
        request("/api/settings/live-relay/local", { enabled: true })
      ),
      200
    );
    const first = await running();
    assert.equal(await reachable(first.relay.urls), true);
    assert.ok(first.relay.urls.startsWith(`turn:${present(network).address}:`));
    const all = await ice();
    assert.deepEqual(
      all.filter((value) => String(value.urls).startsWith("turn:")),
      [first.relay],
      "built-in On never quietly uses external TURN"
    );
    assert.equal(
      await statusOf(request("/api/live/ice-servers", undefined, "unpaired")),
      401
    );
    assert.equal(
      await statusOf(request("/api/settings/sharing", { enabled: false })),
      200
    );
    assert.equal(
      await reachable(first.relay.urls),
      false,
      "sharing Off releases helper listener"
    );
    assert.equal(await statusOf(state()), "waiting");
    assert.deepEqual(await turns(), []);
    await request("/api/settings/sharing", { enabled: true });
    const second = await running();
    assert.notEqual(
      first.relay.credential,
      second.relay.credential,
      "every run gets new private credentials"
    );
    await hub.close();
    assert.equal(
      await reachable(second.relay.urls),
      false,
      "Core close releases helper listener"
    );
    hub = await createHub(options);
    const restarted = await running();
    assert.equal(
      restarted.enabled,
      true,
      "toggle persists across ordinary restart"
    );
    await request("/api/settings/live-relay/local", { enabled: false });
    assert.equal(
      await reachable(restarted.relay.urls),
      false,
      "toggle Off stops helper"
    );
    assert.deepEqual(await turns(), [external]);
    await hub.close();
    hub = await createHub(options);
    assert.equal(await statusOf(state()), "off", "saved Off persists");
    const pair = (id: string) =>
      fetch(`${hub.origin}/api/pair`, {
        method: "POST",
        headers: { Origin: hub.origin, "Content-Type": "application/json" },
        body: JSON.stringify({ code: hub.pairingCode, id, name: "Receiver" }),
      }).then(async (response) => {
        const { token } = await bodyOf<{ token?: string }>(response);
        return present(token);
      });
    const admin = await pair("p".repeat(43)),
      controller = await pair("q".repeat(43));
    assert.ok(admin && controller);
    assert.equal(
      await statusOf(
        request("/api/settings/live-relay/local", undefined, controller)
      ),
      403
    );
    assert.equal(
      await statusOf(
        request("/api/settings/live-relay/local", { enabled: true }, controller)
      ),
      403
    );
    assert.equal(await statusOf(state()), "off");
    assert.equal(
      await statusOf(
        request("/api/settings/live-relay/local", undefined, admin)
      ),
      200
    );
    assert.equal(
      await statusOf(
        request("/api/settings/live-relay/local", { enabled: false }, admin)
      ),
      200
    );
    await hub.close();
    hub = await createHub({
      ...options,
      relayExecutable: "/missing/couch-relay",
    });
    await request("/api/settings/live-relay/local", { enabled: true });
    const deadline = Date.now() + 2000;
    while ((await statusOf(state())) !== "error") {
      assert.ok(Date.now() < deadline);
      await sleep(10);
    }
    const { error } = await state();
    assert.match(present(error), /could not be launched/u);
    assert.deepEqual(
      await turns(),
      [],
      "failed built-in start must not use external fallback"
    );
    assert.equal(
      await statusOf(fetch(`${hub.origin}/api/health`)),
      200,
      "relay failure leaves Core available"
    );
  }
);
