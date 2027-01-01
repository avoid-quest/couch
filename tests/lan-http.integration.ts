import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { get as getPlain } from "node:http";
import { get } from "node:https";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { selectLan } from "../src/server/lan-listener";
import {
  urlOf,
  textIn,
  present,
  answerTo,
  statusOf,
  bodyOf,
} from "./values.fixture";

async function readConnection(response: Response) {
  const connection = await bodyOf<{
    urls: string[];
    remoteControlEnabled: boolean;
  }>(response);
  return connection;
}
async function readToken(response: Response) {
  const { token } = await bodyOf<{ token: string }>(response);
  return token;
}

const candidate = Object.entries(networkInterfaces()).find(
  ([name, entries]) => {
    try {
      selectLan({ [name]: entries }, name);
      return true;
    } catch {
      return false;
    }
  }
);
const hostToken = "h".repeat(64),
  device = "t".repeat(43);
async function until(predicate: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 2500;
  while (!(await predicate())) {
    assert.ok(
      Date.now() < deadline,
      "LAN listener did not reach the expected state"
    );
    await sleep(10);
  }
}
async function fixture(t: TestContext, allowLanHttp = false) {
  const [name, entries] = present(candidate);
  const { address } = selectLan({ [name]: entries }, name);
  const directory = await mkdtemp(join(tmpdir(), "couch-lan-http-"));
  const previous = process.env.COUCH_LAN_INTERFACE,
    previousAddress = process.env.COUCH_LAN_ADDRESS;
  process.env.COUCH_LAN_INTERFACE = name;
  process.env.COUCH_LAN_ADDRESS = address;
  t.after(() => {
    if (previous === undefined) delete process.env.COUCH_LAN_INTERFACE;
    else process.env.COUCH_LAN_INTERFACE = previous;
    if (previousAddress === undefined) delete process.env.COUCH_LAN_ADDRESS;
    else process.env.COUCH_LAN_ADDRESS = previousAddress;
  });
  const fetchLocal = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      ["127.0.0.1", "localhost", address].includes(
        new URL(urlOf(input)).hostname
      )
        ? fetchLocal(input, init)
        : Promise.resolve(new Response(""))
  );
  let hub = await createHub({
    managedLan: true,
    allowLanHttp,
    advertisedUrls: [],
    databasePath: join(directory, "couch.sqlite"),
    port: 0,
    hostToken,
    pairingCode: "123456",
  });
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await hub.close();
    await rm(directory, { recursive: true, force: true });
  });
  const http = `http://${address}:${hub.server.port}`,
    https = http.replace("http:", "https:");
  await until(() => hub.urls.includes(https));
  const ca = await readFile(join(directory, "tls/cert.pem"), "utf8");
  const secure = () => {
    const { promise, resolve, reject } = Promise.withResolvers<
      number | undefined
    >();
    const request = get(
      `${https}/api/health`,
      { ca, allowPartialTrustChain: true, agent: false },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      }
    );
    request.on("error", reject);
    request.setTimeout(1000, () =>
      request.destroy(new Error("TLS request timed out"))
    );
    return promise;
  };
  const ws = (token: string, origin = http, id = device, tls = false) => {
    const socket = new WebSocket(
      `${(tls ? https : http).replace(/^http/u, "ws")}/api/ws?token=${token}&device=${id}`,
      { origin, ca, allowPartialTrustChain: true }
    );
    sockets.push(socket);
    socket.on("error", () => {});
    return socket;
  };
  const pair = (code: string, origin: string | null = http, id = device) =>
    fetch(`${http}/api/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(origin === null ? {} : { Origin: origin }),
      },
      body: JSON.stringify({ code, id, name: "TV browser" }),
    });
  const settings = (value?: unknown, path = "http") =>
    fetch(`${hub.origin}/api/settings/${path}`, {
      method: value === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${hostToken}`,
        "Content-Type": "application/json",
      },
      ...(value === undefined
        ? {}
        : { body: JSON.stringify({ enabled: value }) }),
    });
  const restart = async (allowsHttp = false) => {
    const port = hub.server.port;
    await hub.close();
    hub = await createHub({
      managedLan: true,
      allowLanHttp: allowsHttp,
      advertisedUrls: [],
      databasePath: join(directory, "couch.sqlite"),
      port,
      hostToken,
      pairingCode: "123456",
    });
    await until(() => hub.urls.includes(https));
  };
  return {
    get hub() {
      return hub;
    },
    http,
    https,
    secure,
    ws,
    pair,
    settings,
    restart,
  };
}

void test(
  "default LAN transport keeps HTTPS and refuses plaintext WebSockets",
  { skip: !candidate, timeout: 8000 },
  async (t) => {
    const f = await fixture(t);
    assert.deepEqual(f.hub.urls, [f.https]);
    const response = await fetch(`${f.http}/api/health?probe=1`, {
      redirect: "manual",
    });
    assert.equal(response.status, 308);
    assert.equal(
      response.headers.get("location"),
      `${f.https}/api/health?probe=1`
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    await assert.rejects(once(f.ws("unpaired"), "open"));
    assert.equal(await f.secure(), 200);
  }
);

void test(
  "opt-in HTTP preserves pairing, origin checks, host isolation and sharing shutdown",
  { skip: !candidate, timeout: 10000 },
  async (t) => {
    const f = await fixture(t, true);
    assert.deepEqual(f.hub.urls, [f.https, f.http]);
    const connection = await readConnection(
      await fetch(`${f.http}/api/connection`)
    );
    assert.deepEqual(connection.urls, [f.https, f.http]);
    assert.equal(await f.secure(), 200);
    assert.equal(await statusOf(f.pair("wrong")), 401);
    assert.equal(await statusOf(f.pair("123456", null)), 403);
    assert.equal(
      await statusOf(f.pair("123456", "http://foreign.example")),
      403
    );
    for (const path of [
      "/",
      "/api/health",
      "/api/subtitles/example.vtt",
      `${f.https}/`,
    ]) {
      for (const headers of [
        { Host: "foreign.example" },
        { Origin: "http://foreign.example" },
      ]) {
        const { statusCode } = await answerTo(
          getPlain(f.http, { path, headers, agent: false })
        );
        assert.equal(
          statusCode,
          403,
          `${path} with ${JSON.stringify(headers)}`
        );
      }
    }
    for (const token of ["unpaired", hostToken])
      await assert.rejects(once(f.ws(token), "open"), /401/u);
    const paired = await f.pair("123456");
    assert.equal(paired.status, 200);
    const token = await readToken(paired);
    await assert.rejects(
      once(f.ws(token, "http://foreign.example"), "open"),
      /403/u
    );
    const socket = f.ws(token);
    const ready = Promise.withResolvers<void>();
    socket.on("message", (data) => {
      const message: { type: string } = JSON.parse(textIn(data));
      if (message.type === "playback") ready.resolve();
    });
    await ready.promise;
    const controller = await readToken(
      await f.pair("123456", f.http, "v".repeat(43))
    );
    const sharing = (bearer: string) =>
      fetch(`${f.http}/api/settings/sharing`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bearer}`,
          "Content-Type": "application/json",
        },
        body: '{"enabled":false}',
      });
    assert.equal(await statusOf(sharing(controller)), 403);
    const closed = once(socket, "close");
    const response = await sharing(token);
    assert.equal(response.status, 200);
    assert.deepEqual(
      await response.json(),
      { enabled: false },
      "the admin gets its reply before the listener stops"
    );
    await closed;
    const { remoteControlEnabled } = await readConnection(
      await fetch(`${f.hub.origin}/api/connection`)
    );
    assert.equal(remoteControlEnabled, false);
    await until(async () =>
      fetch(`${f.http}/api/health`).then(
        () => false,
        () => true
      )
    );
    await assert.rejects(f.secure());
    assert.equal(await statusOf(fetch(`${f.hub.origin}/api/health`)), 200);
  }
);

void test("HTTP compatibility cannot opt an unrestricted listener into plaintext", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "couch-http-guard-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await assert.rejects(async () => {
    const hub = await createHub({
      allowLanHttp: true,
      databasePath: join(directory, "couch.sqlite"),
      hostname: "127.0.0.1",
      port: 0,
      hostToken,
    });
    await hub.close();
  }, /managed LAN listener/u);
});

void test(
  "saved HTTP setting applies live, closes plaintext only and overrides the startup flag",
  { skip: !candidate, timeout: 15000 },
  async (t) => {
    const f = await fixture(t);
    const response = await f.settings();
    assert.deepEqual(await response.json(), { enabled: false });
    assert.equal(await statusOf(f.settings("true")), 400);
    assert.equal(
      await statusOf(fetch(`${f.hub.origin}/api/settings/http`)),
      401
    );
    assert.equal(await statusOf(f.settings(true)), 200);
    assert.deepEqual(f.hub.urls, [f.https, f.http]);
    assert.equal(
      await statusOf(fetch(`${f.http}/api/health`, { redirect: "manual" })),
      200
    );
    assert.equal(await f.secure(), 200);
    const token = await readToken(await f.pair("123456"));
    const plain = f.ws(token);
    await once(plain, "message");
    const secureId = "u".repeat(43);
    const secureToken = await readToken(
      await f.pair("123456", f.http, secureId)
    );
    const http = (bearer: string, body?: string) =>
      fetch(`${f.http}/api/settings/http`, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${bearer}`,
          "Content-Type": "application/json",
        },
        ...(body ? { body } : {}),
      });
    const answer = await http(secureToken);
    assert.deepEqual(await answer.json(), { enabled: true });
    assert.equal(await statusOf(http(secureToken, '{"enabled":false}')), 403);
    const secure = f.ws(secureToken, f.https, secureId, true);
    await once(secure, "message");
    const closed = once(plain, "close");
    const off = await http(token, '{"enabled":false}');
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { enabled: false });
    await closed;
    assert.deepEqual(f.hub.urls, [f.https]);
    assert.equal(
      await statusOf(fetch(`${f.http}/api/health`, { redirect: "manual" })),
      308
    );
    await assert.rejects(once(f.ws(token), "open"));
    assert.equal(await f.secure(), 200);
    const pong = once(secure, "pong");
    secure.ping();
    await pong;
    assert.equal(secure.readyState, WebSocket.OPEN);
    await f.restart(true);
    assert.deepEqual(await bodyOf(f.settings()), { enabled: false });
    assert.equal(
      await statusOf(fetch(`${f.http}/api/health`, { redirect: "manual" })),
      308
    );
    assert.equal(await statusOf(f.settings(true)), 200);
    await f.restart();
    assert.deepEqual(await bodyOf(f.settings()), { enabled: true });
    assert.equal(
      await statusOf(fetch(`${f.http}/api/health`, { redirect: "manual" })),
      200
    );
    assert.equal(await statusOf(f.settings(false, "sharing")), 200);
    assert.equal(await statusOf(f.settings(false)), 200);
    assert.equal(await statusOf(f.settings(true)), 200);
    await assert.rejects(fetch(`${f.http}/api/health`));
    await assert.rejects(f.secure());
    assert.equal(await statusOf(f.settings(true, "sharing")), 200);
    assert.equal(await statusOf(fetch(`${f.http}/api/health`)), 200);
  }
);
