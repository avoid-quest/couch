import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** How many turns the event loop has taken. */
function countTurns(t: TestContext) {
  let turns = 0;
  const count = () => {
    turns++;
    counting = setImmediate(count);
  };
  let counting = setImmediate(count);
  t.after(() => clearImmediate(counting));
  return () => turns;
}

test("the sound Core passes on goes out between the questions of pages that ask together", async (t) => {
  const turns = countTurns(t);
  const heard: number[] = [];
  const server = await serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 4096,
    fetch: async () => {
      heard.push(turns());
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

test("the sound Core passes on goes out between the pieces of media that comes in all at once", async (t) => {
  const turns = countTurns(t),
    pieces = 50,
    size = 16_384;
  let from = 0;
  const server = await serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 4096,
    fetch: async () => {
      let left = pieces;
      from = turns();
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (left-- > 0) controller.enqueue(new Uint8Array(size));
            else controller.close();
          },
        }),
      );
    },
    websocket: { maxPayload: 4096, open() {}, message() {}, close() {} },
  });
  t.after(() => server.stop());
  const answer = await fetch(`http://127.0.0.1:${server.port}`);
  assert.equal((await answer.arrayBuffer()).byteLength, pieces * size);
  // As much as a stream of Node's holds at once.
  const least = (pieces * size) / 65_536;
  assert.ok(turns() - from >= least, `${turns() - from} turns, not ${least}`);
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

test("the sound Core passes on goes out while it signs the links of a long playlist", async (t) => {
  const turns = countTurns(t),
    segments = Array.from({ length: 800 }, (_, i) => `#EXTINF:5,\nhttps://video.example/${i}.ts`);
  let from = 0;
  const site = async () => {
    from = turns();
    return new Response(["#EXTM3U", ...segments].join("\n"), {
      headers: { "Content-Type": "application/vnd.apple.mpegurl" },
    });
  };
  const relay = createPassThrough(() => true, site as typeof fetch);
  t.after(() => relay.close());
  const { source } = await relay.prepare(
    "video",
    { source: "https://video.example/main.m3u8", publicNetwork: true },
    {},
    { origin: await relay.coreOrigin(), userAgent: "Fixture", relay: true },
    AbortSignal.timeout(1_000),
  );
  const playlist = await (await fetch(source)).text();
  assert.equal(playlist.match(/\/api\/relay\//g)?.length, segments.length);
  assert.ok(turns() - from >= (2 * segments.length) / 32, `${turns() - from} turns`);
});

// Node says yes to a mark on a TLS socket and the packets leave without it: ask the kernel.
test(
  "Wi-Fi sends a Device's sound first while it plays Live, and only then",
  { skip: !!spawnSync("ss", ["-V"]).error, timeout: 20_000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "couch-wifi-first-"));
    const tls = await certificate(directory, ["127.0.0.1"]);
    const core = createSendspin({ name: "Priority", admit: () => true, changed() {} });
    const server = await serve({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      maxRequestBodySize: 4096,
      fetch: async (request, upgrade) => {
        const device = new URL(request.url).pathname.slice(1);
        const taken = upgrade(
          device
            ? { rawUpgrade: (message, socket, head) => core.upgrade(message, socket, head, device) }
            : {},
        );
        return taken ? undefined : new Response();
      },
      websocket: { maxPayload: 4096, open() {}, message() {}, close() {} },
    });
    t.after(async () => {
      await core.close();
      await server.stop();
      await rm(directory, { recursive: true, force: true });
    });
    const connect = async (scheme: "ws" | "wss", device: string) => {
      const socket = new WebSocket(`${scheme}://127.0.0.1:${server.port}/${device}`, {
        ca: tls.cert,
        allowPartialTrustChain: true,
      });
      socket.on("error", () => {});
      const [response] = await once(socket, "upgrade");
      const filter = `sport = :${server.port} and dport = :${response.socket.localPort}`;
      return () => /tos:\S+/.exec(String(spawnSync("ss", ["-tnH", "--tos", filter]).stdout))?.[0];
    };
    const marks = [
      await connect("wss", "phone"),
      await connect("ws", "phone"),
      await connect("wss", "other"),
      await connect("wss", ""),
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
    assert.equal((await connect("wss", "phone"))(), "tos:0xc0", "a connection opened during Live");
  },
);
