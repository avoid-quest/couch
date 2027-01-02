import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir, networkInterfaces } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { connect as connectTLS, TLSSocket } from "node:tls";

import WebSocket from "ws";

import { certificate } from "../src/server/certificate";
import { afterResponse, serve } from "../src/server/http";
import { firstOf, textIn } from "./values.fixture";

type Mode = "plain" | "shared-http" | "shared-https";
const modes: Mode[] = ["plain", "shared-http", "shared-https"];
async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => late.reject(new Error(`${label} did not complete within 1000ms`)),
    1000
  );
  try {
    return await Promise.race([promise, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

async function fixture(
  t: TestContext,
  mode: Mode,
  fetch: Parameters<typeof serve<string>>[0]["fetch"] = () =>
    Promise.resolve(new Response("ok")),
  hostname = "127.0.0.1"
) {
  const directory = await mkdtemp(join(tmpdir(), "couch-http-shutdown-"));
  const tls = await certificate(directory, ["localhost", "127.0.0.1"]);
  const generic = { opens: 0, closes: 0 },
    genericClosed = Promise.withResolvers<void>();
  const listener = await serve<string>({
    hostname,
    port: 0,
    ...(mode === "plain" ? {} : { tls: { ...tls, securePort: 8443 } }),
    maxRequestBodySize: 8,
    fetch,
    websocket: {
      maxPayload: 1024,
      open(socket) {
        generic.opens++;
        assert.equal(socket.data, "generic");
      },
      message(socket, message) {
        socket.send(message ?? "binary");
      },
      close() {
        generic.closes++;
        genericClosed.resolve();
      },
    },
  });
  const clients: Array<Socket | WebSocket> = [];
  t.after(async () => {
    for (const peer of clients) {
      if (peer instanceof WebSocket) peer.terminate();
      else peer.destroy();
    }
    try {
      await bounded(listener.stop(), "fixture cleanup");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  async function client(secure = mode === "shared-https", host = "127.0.0.1") {
    const socket = secure
      ? connectTLS({
          host,
          port: listener.port,
          ca: tls.cert,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        })
      : connect(listener.port, host);
    clients.push(socket);
    socket.on("error", () => {});
    await bounded(
      once(socket, secure ? "secureConnect" : "connect"),
      "client connection"
    );
    assert.ok(
      !secure || (socket instanceof TLSSocket && socket.authorized),
      "trusted"
    );
    return socket;
  }
  async function ws(path: string) {
    const socket = new WebSocket(
      `${mode === "shared-https" ? "wss" : "ws"}://127.0.0.1:${listener.port}${path}`,
      { ca: tls.cert, allowPartialTrustChain: true, rejectUnauthorized: true }
    );
    clients.push(socket);
    socket.on("error", () => {});
    await bounded(once(socket, "open"), "WebSocket upgrade");
    return socket;
  }
  return {
    listener,
    client,
    ws,
    generic,
    genericClosed: genericClosed.promise,
  };
}

function request(socket: Socket, path = "/", extra = "", method = "GET") {
  socket.write(
    `${method} ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n${extra}\r\n`
  );
}
function dataUntil(socket: Socket, predicate: (text: string) => boolean) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let text = "";
  const data = (chunk: Buffer) => {
    text += chunk.toString();
    if (predicate(text)) {
      cleanup();
      resolve(text);
    }
  };
  const close = () => {
    cleanup();
    reject(new Error(`Client closed before expected response: ${text}`));
  };
  const cleanup = () => {
    socket.off("data", data);
    socket.off("close", close);
  };
  socket.on("data", data);
  socket.once("close", close);
  return bounded(promise, "response");
}
async function stopped(
  listener: Awaited<ReturnType<typeof serve>>,
  socket: Socket
) {
  const closed = once(socket, "close");
  await bounded(
    Promise.all([listener.stop(), closed]),
    "stop and client close"
  );
  assert.equal(socket.destroyed, true);
}

for (const mode of modes) {
  void test(
    `${mode}: completed keep-alive closes before concurrent and repeated stop settle`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t, mode);
      const socket = await f.client();
      for (let i = 0; i < 2; i++) {
        const response = dataUntil(socket, (text) =>
          text.endsWith("0\r\n\r\n")
        );
        request(socket);
        assert.match(await response, /^HTTP\/1.1 200/u);
        assert.equal(socket.destroyed, false);
      }
      const closed = once(socket, "close");
      await bounded(
        Promise.all([f.listener.stop(), f.listener.stop(), closed]),
        "concurrent stop"
      );
      await bounded(f.listener.stop(), "repeated stop");
      assert.equal(socket.destroyed, true);
      const probe = connect(f.listener.port, "127.0.0.1");
      probe.on("error", () => {});
      try {
        const error = await bounded(
          firstOf(once(probe, "error")),
          "closed listener"
        );
        assert.ok(error instanceof Error && "code" in error);
        assert.equal(error.code, "ECONNREFUSED");
      } finally {
        probe.destroy();
      }
    }
  );

  void test(
    `${mode}: stop aborts an in-flight handler`,
    { timeout: 5000 },
    async (t) => {
      const entered = Promise.withResolvers<void>(),
        aborted = Promise.withResolvers<void>();
      const f = await fixture(t, mode, async (asked) => {
        asked.signal.addEventListener("abort", () => aborted.resolve(), {
          once: true,
        });
        entered.resolve();
        await aborted.promise;
        return new Response("aborted");
      });
      const socket = await f.client();
      request(socket);
      await bounded(entered.promise, "handler entry");
      await stopped(f.listener, socket);
      await bounded(aborted.promise, "request cancellation");
    }
  );

  void test(
    `${mode}: what waits for an answer runs when its page has left`,
    { timeout: 5000 },
    async (t) => {
      const entered = Promise.withResolvers<void>(),
        ran = Promise.withResolvers<void>();
      const f = await fixture(t, mode, async (asked) => {
        const left = once(asked.signal, "abort");
        entered.resolve();
        await left;
        afterResponse(asked, ran.resolve);
        return new Response();
      });
      const socket = await f.client();
      request(socket);
      await bounded(entered.promise, "handler entry");
      socket.destroy();
      await bounded(ran.promise, "what waited");
    }
  );

  void test(
    `${mode}: generic and custom WebSocket owners receive messages and close on stop`,
    { timeout: 5000 },
    async (t) => {
      let customCloses = 0;
      const customClosed = Promise.withResolvers<void>();
      const f = await fixture(t, mode, (asked, upgrade) =>
        Promise.try(() => {
          if (new URL(asked.url).pathname === "/custom")
            upgrade((socket) => {
              socket.on("message", (data) =>
                socket.send(`custom:${textIn(data)}`)
              );
              socket.once("close", () => {
                customCloses++;
                customClosed.resolve();
              });
            });
          else upgrade("generic");
          return undefined;
        })
      );
      const generic = await f.ws("/generic"),
        custom = await f.ws("/custom");
      const echo = once(generic, "message");
      generic.send("hello");
      const first = await firstOf(bounded(echo, "generic echo"));
      assert.equal(String(first), "hello");
      const customEcho = once(custom, "message");
      custom.send("hello");
      const second = await firstOf(bounded(customEcho, "custom echo"));
      assert.equal(String(second), "custom:hello");
      assert.equal(f.generic.opens, 1);
      const closes = [once(generic, "close"), once(custom, "close")];
      await bounded(
        Promise.all([
          f.listener.stop(),
          ...closes,
          f.genericClosed,
          customClosed.promise,
        ]),
        "WebSocket shutdown"
      );
      assert.equal(f.generic.closes, 1);
      assert.equal(customCloses, 1);
    }
  );

  void test(
    `${mode}: request conversion, HEAD, body limit and rejected upgrade remain intact`,
    { timeout: 5000 },
    async (t) => {
      const f = await fixture(t, mode, async (asked) => {
        const path = new URL(asked.url).pathname;
        assert.equal(
          new URL(asked.url).protocol,
          mode === "shared-https" ? "https:" : "http:"
        );
        if (path === "/upgrade")
          return new Response("denied", {
            status: 403,
            headers: { "X-Reason": "fixture" },
          });
        if (path === "/missing") return undefined;
        if (path === "/error") throw new Error("fixture");
        if (path === "/head")
          return new Response("hidden", { headers: { "X-Fixture": "head" } });
        return new Response(await asked.text(), {
          headers: { "Content-Type": "text/plain" },
        });
      });
      for (const [path, method, extra, body, status, expected] of [
        [
          "/",
          "POST",
          "Content-Length: 3\r\nX-Fixture: one\r\n",
          "abc",
          200,
          "abc",
        ],
        ["/head", "HEAD", "", "", 200, ""],
        ["/", "POST", "Content-Length: 9\r\n", "123456789", 413, ""],
        ["/missing", "GET", "", "", 404, ""],
        ["/error", "GET", "", "", 500, ""],
        [
          "/upgrade",
          "GET",
          "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
          "",
          403,
          "denied",
        ],
      ] as const) {
        const socket = await f.client();
        const response = dataUntil(
          socket,
          (text) =>
            text.includes("\r\n\r\n") && (!expected || text.includes(expected))
        );
        request(socket, path, extra, method);
        if (body) socket.write(body);
        const text = await response;
        assert.match(text, new RegExp(`^HTTP/1.1 ${status}`, "u"));
        if (method === "HEAD") assert.equal(text.split("\r\n\r\n")[1], "");
        socket.destroy();
      }
    }
  );
}

const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((address) => address?.family === "IPv4" && !address.internal)?.address;
void test(
  "shared listener retains the LAN HTTP redirect and refuses insecure upgrades",
  { skip: !lanAddress, timeout: 5000 },
  async (t) => {
    let calls = 0;
    const f = await fixture(
      t,
      "shared-http",
      () =>
        Promise.try(() => {
          calls++;
          return new Response("unexpected");
        }),
      "0.0.0.0"
    );
    const socket = await f.client(false, lanAddress),
      response = dataUntil(socket, (text) => text.includes("\r\n\r\n"));
    socket.write(
      "GET /a?b=c HTTP/1.1\r\nHost: couch.example:1234\r\nConnection: keep-alive\r\n\r\n"
    );
    const text = await response;
    assert.match(text, /^HTTP\/1.1 308/u);
    assert.ok(text.includes("Location: https://couch.example:8443/a?b=c"));
    const upgrade = await f.client(false, lanAddress),
      closed = once(upgrade, "close");
    request(
      upgrade,
      "/",
      "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
    );
    await bounded(closed, "insecure upgrade refusal");
    assert.equal(calls, 0);
  }
);

for (const mode of modes)
  void test(`${mode} goes on when a connection is reset, before its first byte or after it`, async (t) => {
    const { listener, client } = await fixture(t, mode);
    for (const sent of ["", "G", "\u0016"]) {
      const gone = await client(false);
      if (sent) gone.write(sent);
      await sleep(20);
      gone.resetAndDestroy();
    }
    await sleep(50);
    const socket = await client();
    const answer = dataUntil(socket, (text) => text.includes("ok"));
    request(socket);
    assert.match(await answer, /200 OK/u);
    await stopped(listener, socket);
  });
