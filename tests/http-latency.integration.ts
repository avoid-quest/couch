import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import { WebSocket } from "ws";
import { certificate } from "../src/server/certificate";
import { serve } from "../src/server/http";
import { createPassThrough } from "../src/server/pass-through";
import { createSendspin } from "../src/server/sendspin";
import { percentile, writeEvidence } from "./evidence";

// A shared HTTP/HTTPS listener must not add a delayed-ACK round trip to every
// small response. Linux exposed this as a repeatable ~44ms cost on the TV.
test(
  "shared HTTP and HTTPS keep-alive responses retain plain HTTP latency",
  { skip: process.platform !== "linux" },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "couch-http-latency-"));
    try {
      const tls = await certificate(directory, ["localhost", "127.0.0.1"]);
      const medians: number[] = [],
        measured: Record<string, object> = {};
      for (const mode of ["plain", "shared-http", "shared-https"]) {
        const server = await serve({
          hostname: "127.0.0.1",
          port: 0,
          ...(mode === "plain" ? {} : { tls }),
          maxRequestBodySize: 4096,
          fetch: async () => Response.json({ player: "idle" }),
          websocket: { maxPayload: 4096, open() {}, message() {}, close() {} },
        });
        const secure = mode === "shared-https";
        // Trust only this fixture's leaf, including Electron's BoringSSL runtime.
        const agent = secure
          ? new https.Agent({ keepAlive: true, ca: tls.cert, allowPartialTrustChain: true })
          : new http.Agent({ keepAlive: true });
        try {
          const samples: number[] = [];
          for (let i = 0; i < 25; i++) {
            const started = performance.now();
            await new Promise<void>((resolve, reject) => {
              const request = (secure ? https : http).get(
                `${secure ? "https" : "http"}://127.0.0.1:${server.port}/`,
                { agent },
                (response) => {
                  let body = "";
                  response.setEncoding("utf8");
                  response.on("data", (chunk) => {
                    body += chunk;
                  });
                  response.once("error", reject);
                  response.once("end", () => {
                    try {
                      assert.equal(response.statusCode, 200);
                      assert.deepEqual(JSON.parse(body), { player: "idle" });
                      resolve();
                    } catch (error) {
                      reject(error);
                    }
                  });
                },
              );
              request.setTimeout(5_000, () => request.destroy(new Error("Response timed out")));
              request.once("error", reject);
            });
            if (i >= 5) samples.push(performance.now() - started);
          }
          samples.sort((a, b) => a - b);
          medians.push(samples[Math.floor(samples.length / 2)]!);
          measured[mode] = {
            n: samples.length,
            medianMs: medians.at(-1),
            p95Ms: percentile(samples, 0.95),
            maxMs: samples.at(-1),
          };
          t.diagnostic(`${mode}: n=${samples.length}, median=${medians.at(-1)!.toFixed(3)}ms`);
        } finally {
          agent.destroy();
          await server.stop();
        }
      }
      await writeEvidence("http-latency", {
        input:
          "Node keep-alive requests to an in-process listener over loopback; 5 warm-up requests excluded",
        measured,
        untested: ["network between devices", "browser and app clients", "Core's real routes"],
      });
      for (const [index, name] of ["HTTP", "HTTPS"].entries()) {
        assert.ok(
          medians[index + 1]! < medians[0]! + 20,
          `${name} median ${medians[index + 1]}ms exceeds plain ${medians[0]}ms by a delayed-ACK interval`,
        );
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("the sound Core passes on goes out between the questions of pages that ask together", async (t) => {
  let turns = 0;
  const count = () => {
    turns++;
    counting = setImmediate(count);
  };
  let counting = setImmediate(count);
  const heard: number[] = [];
  const server = await serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 4096,
    fetch: async () => {
      heard.push(turns);
      return new Response();
    },
    websocket: { maxPayload: 4096, open() {}, message() {}, close() {} },
  });
  const pages = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const page = net.connect(server.port, "127.0.0.1");
      await once(page, "connect");
      return page;
    }),
  );
  t.after(async () => {
    clearImmediate(counting);
    for (const page of pages) page.destroy();
    await server.stop();
  });
  const ask = () => {
    const answers = pages.map((page) => once(page, "data"));
    for (const page of pages) page.write("GET / HTTP/1.1\r\nHost: couch\r\n\r\n");
    return Promise.all(answers);
  };
  // New connections come in one by one, open ones all at once.
  await ask();
  heard.length = 0;
  await ask();
  assert.equal(new Set(heard).size, pages.length);
});

test("text is compressed as the browser offers it, and pictures and finished encodings go as they are", async () => {
  const text = JSON.stringify({ items: Array.from({ length: 200 }, (_, id) => ({ id })) });
  const answers: Record<string, () => Response> = {
    "/items": () => new Response(text, { headers: { "Content-Type": "application/json" } }),
    "/picture": () => new Response(text, { headers: { "Content-Type": "image/png" } }),
    "/encoded": () =>
      new Response(text, {
        headers: { "Content-Type": "application/json", "Content-Encoding": "identity" },
      }),
  };
  const server = await serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 4096,
    fetch: async (request) => answers[new URL(request.url).pathname]!(),
    websocket: { maxPayload: 4096, open() {}, message() {}, close() {} },
  });
  const read = async (path: string, offered: string) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      headers: { "Accept-Encoding": offered },
    });
    assert.equal(await response.text(), text);
    return response.headers.get("content-encoding");
  };
  try {
    assert.equal(await read("/items", "gzip, deflate, br, zstd"), "br");
    // Browsers don't offer Brotli over plain HTTP.
    assert.equal(await read("/items", "gzip, deflate"), "gzip");
    assert.equal(await read("/items", "identity"), null);
    assert.equal(await read("/picture", "gzip, br"), null);
    assert.equal(await read("/encoded", "gzip, br"), "identity");
  } finally {
    await server.stop();
  }
});

test(
  "a live stream that its server calls a page is relayed as it comes",
  { timeout: 5_000 },
  async (t) => {
    const sound = new Uint8Array(1600);
    const station = async () =>
      new Response(new ReadableStream({ start: (stream) => stream.enqueue(sound) }), {
        headers: { "Content-Type": "text/html" },
      });
    const relay = createPassThrough(() => true, station as typeof fetch);
    t.after(() => relay.close());
    const { source } = await relay.prepare(
      "station",
      { source: "https://radio.example/live", publicNetwork: true },
      {},
      { origin: await relay.coreOrigin(), userAgent: "Fixture" },
      AbortSignal.timeout(1_000),
      true,
    );
    const { body } = await fetch(source);
    assert.equal((await body!.getReader().read()).value?.length, sound.length);
  },
);

// Couch's web server with its sound behind it: a Device's sound connection is /<its ID>.
async function soundServer(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "couch-sound-server-"));
  const tls = await certificate(directory, ["127.0.0.1"]);
  const core = createSendspin({ name: "Sound", admit: () => true, changed() {} });
  const taken: net.Socket[] = [];
  const server = await serve({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    maxRequestBodySize: 4096,
    fetch: async (request, upgrade) => {
      const device = new URL(request.url).pathname.slice(1);
      const upgraded = upgrade(
        device
          ? {
              rawUpgrade: (message, socket, head) => {
                taken.push(socket);
                core.upgrade(message, socket, head, device);
              },
            }
          : {},
      );
      return upgraded ? undefined : new Response();
    },
    websocket: { maxPayload: 4096, open() {}, message() {}, close() {} },
  });
  t.after(async () => {
    await core.close();
    await server.stop();
    await rm(directory, { recursive: true, force: true });
  });
  return {
    core,
    port: server.port,
    /** Core's ends of the sound connections. */
    taken,
    connect(scheme: "ws" | "wss", device: string) {
      const socket = new WebSocket(`${scheme}://127.0.0.1:${server.port}/${device}`, {
        ca: tls.cert,
        allowPartialTrustChain: true,
      });
      socket.on("error", () => {});
      return socket;
    },
  };
}

// Core reads what it passes on into two buffers that take turns. One it used again too early would send later bytes in
// place of earlier ones. Over HTTPS Node encrypts each packet at once: only over HTTP does one wait in its buffer.
for (const [scheme, stops] of [
  ["wss", false],
  ["wss", true],
  ["ws", true],
] as const)
  test(
    `every byte reaches a listener over ${scheme === "wss" ? "HTTPS" : "HTTP"}${stops ? " that stops reading for a while" : ""}`,
    { timeout: 30_000 },
    async (t) => {
      const { connect, taken } = await soundServer(t);
      const listener = connect(scheme, "listener");
      await once(listener, "open");
      const asked: string[] = [],
        answered: string[] = [];
      // The answer to a question about Core's clock repeats what the listener wrote as its own time.
      listener.on("message", (data) => {
        const answer =
          /^{"type":"server\/time","payload":{"client_transmitted":"(.*)","server_received":\d+,"server_transmitted":\d+}}$/.exec(
            String(data),
          );
        if (answer) answered.push(answer[1]!);
      });
      const say = (type: string, payload: object) =>
        listener.send(JSON.stringify({ type, payload }));
      const ask = (times: number) => {
        for (let i = 0; i < times; i++) {
          const text = `${asked.length} `.padStart(6).repeat(5000);
          asked.push(text);
          say("client/time", { client_transmitted: text });
        }
      };
      say("client/hello", {
        client_id: "listener",
        version: 1,
        name: "Listener",
        supported_roles: ["metadata@v1"],
      });
      await once(listener, "message"); // Core greets back, and takes questions from then on.
      if (stops) {
        listener.pause();
        const socket = taken[0]!;
        while (!socket.writableNeedDrain) {
          ask(8);
          await sleep(50);
        }
        ask(64);
        await sleep(500);
        assert.ok(
          socket.writableLength < 256 * 1024,
          `Core stops reading with the listener, but holds ${socket.writableLength} bytes`,
        );
        listener.resume();
      }
      ask(64);
      const end = performance.now() + 15_000;
      while (
        answered.length < asked.length &&
        listener.readyState === WebSocket.OPEN &&
        performance.now() < end
      )
        await sleep(10);
      const wrong = asked.findIndex((text, i) => answered[i] !== text);
      assert.equal(wrong, -1, `answer ${wrong} of ${asked.length} is wrong or missing`);
    },
  );

// Node says yes to a mark on a TLS socket and the packets leave without it: ask the kernel.
test(
  "Wi-Fi sends a Device's sound first while it plays Live, and only then",
  { skip: !!spawnSync("ss", ["-V"]).error, timeout: 20_000 },
  async (t) => {
    const { core, port, connect } = await soundServer(t);
    const markOf = async (scheme: "ws" | "wss", device: string) => {
      const [response] = await once(connect(scheme, device), "upgrade");
      const filter = `sport = :${port} and dport = :${response.socket.localPort}`;
      return () => /tos:\S+/.exec(String(spawnSync("ss", ["-tnH", "--tos", filter]).stdout))?.[0];
    };
    const marks = [
      await markOf("wss", "phone"),
      await markOf("ws", "phone"),
      await markOf("wss", "other"),
      await markOf("wss", ""),
    ];
    const marked = () => marks.map((mark) => mark() === "tos:0xc0");
    const phone = [{ deviceId: "phone", level: 100 }];
    const load = (group: ReturnType<typeof core.group>, captureIntent?: "live" | "relaxed") =>
      group.send({ type: "load", playbackId: "item", source: "", captureIntent });
    assert.deepEqual(marked(), [false, false, false, false]);
    for (const next of [
      (group) => load(group, "relaxed"),
      (group) => load(group),
      (group) => group.members([]),
      (group) => group.send({ type: "stop" }),
      (group) => group.close(),
    ] satisfies ((group: ReturnType<typeof core.group>) => void)[]) {
      const group = core.group("playback", () => {});
      load(group, "live");
      group.members(phone);
      assert.deepEqual(marked(), [true, true, false, false], "both of its sound connections");
      next(group);
      assert.deepEqual(marked(), [false, false, false, false], String(next));
    }
    const group = core.group("playback", () => {});
    group.members(phone);
    load(group, "live");
    assert.equal((await markOf("wss", "phone"))(), "tos:0xc0", "a connection opened during Live");
  },
);
