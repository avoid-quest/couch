import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request } from "node:http";
import {
  createServer as createTcpServer,
  type Server,
  type Socket,
} from "node:net";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { RetryAgent } from "undici";

import { createPublicMediaProxy } from "../src/server/public-media-proxy";
import { lookupPublic } from "../src/server/public-network";
import {
  present,
  closed,
  listening,
  connects,
  statusOf,
  firstOf,
} from "./values.fixture";

async function listen(server: Server): Promise<number> {
  await listening(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}
const stop = (server: Server) => closed(server);
const auth = (proxy: string) =>
  `Basic ${Buffer.from(`${new URL(proxy).username}:${new URL(proxy).password}`).toString("base64")}`;
function get(
  proxy: string,
  target: string,
  authorized = true
): Promise<{ status: number; body: string; location?: string }> {
  const address = new URL(proxy);
  const { promise, resolve, reject } = Promise.withResolvers<{
    status: number;
    body: string;
    location?: string;
  }>();
  const req = request(
    {
      hostname: address.hostname,
      port: address.port,
      path: target,
      headers: authorized ? { "Proxy-Authorization": auth(proxy) } : {},
    },
    (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: present(response.statusCode),
          body: Buffer.concat(chunks).toString(),
          location: response.headers.location,
        })
      );
    }
  );
  req.on("error", reject);
  req.end();
  return promise;
}
function tunnel(
  proxy: string,
  target: string,
  authorized = true
): Promise<{ status: number; socket: Socket }> {
  const address = new URL(proxy);
  const { promise, resolve, reject } = Promise.withResolvers<{
    status: number;
    socket: Socket;
  }>();
  const req = request({
    hostname: address.hostname,
    port: address.port,
    method: "CONNECT",
    path: target,
    headers: authorized ? { "Proxy-Authorization": auth(proxy) } : {},
  });
  req.on("connect", (response, socket) =>
    resolve({ status: present(response.statusCode), socket })
  );
  req.on("error", reject);
  req.end();
  return promise;
}

async function interrupted(mode = "resume") {
  const bytes = Buffer.from(
    Array.from({ length: 65_536 }, (_, index) => index % 251)
  );
  const contacts: { range?: string; etag?: string }[] = [];
  const { promise: disconnected, resolve: cut } = Promise.withResolvers<void>();
  const upstream = createServer((req, response) => {
    contacts.push({ range: req.headers.range, etag: req.headers["if-match"] });
    const range = /^bytes=(?<from>\d+)-(?<to>\d*)$/u.exec(
      req.headers.range ?? ""
    )?.groups;
    const from = range ? Number(range.from) : 0;
    const to = range?.to ? Number(range.to) : bytes.length - 1;
    const retry = contacts.length > 1;
    if (mode === "upload")
      return req.resume().once("end", () => response.destroy());
    response.writeHead(mode === "ignored" && retry ? 200 : 206, {
      "Content-Length": to - from + 1,
      ETag: mode === "changed" && retry ? '"new"' : '"same"',
      "Content-Range": `bytes ${mode === "wrong" && retry ? from + 1 : from}-${to}/${bytes.length}`,
    });
    if (retry) response.end(bytes.subarray(from, to + 1));
    else {
      response.write(bytes.subarray(from, from + 4096));
      setTimeout(() => {
        response.destroy();
        cut();
      }, 20);
    }
  });
  const port = await listen(upstream);
  const cancellation = new AbortController();
  const proxy = await createPublicMediaProxy(
    cancellation.signal,
    undefined,
    (hostname) =>
      Promise.try(() => {
        assert.equal(hostname, "public.test");
        return [{ address: "127.0.0.1", family: 4 }];
      })
  );
  const failures: Error[] = [];
  void proxy.failure.then((failure) => failures.push(failure));
  let received = 0;
  const read = (range = "bytes=0-", signal?: AbortSignal, method = "GET") => {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const address = new URL(proxy.url);
    const req = request(
      {
        hostname: address.hostname,
        port: address.port,
        path: `http://public.test:${port}/segment.ts`,
        method,
        headers: { "Proxy-Authorization": auth(proxy.url), range },
        signal,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          received += chunk.length;
          chunks.push(chunk);
        });
        response.once("end", () => resolve(Buffer.concat(chunks)));
        response.once("error", reject);
      }
    );
    req.once("error", reject);
    req.end(method === "POST" ? "upload" : undefined);
    return promise;
  };
  return {
    bytes,
    contacts,
    failures,
    disconnected,
    cancellation,
    proxy,
    read,
    get received() {
      return received;
    },
    async close() {
      await proxy.close();
      upstream.closeAllConnections();
      await stop(upstream);
    },
  };
}

for (const [from, to] of [
  [0, 65_535],
  [9000, 19_000],
] as const)
  void test(`interrupted media resumes within its original byte range ${from}-${to}`, async () => {
    const f = await interrupted();
    try {
      assert.deepEqual(
        await f.read(`bytes=${from}-${to}`),
        f.bytes.subarray(from, to + 1)
      );
      assert.deepEqual(f.contacts, [
        { range: `bytes=${from}-${to}`, etag: undefined },
        { range: `bytes=${from + 4096}-${to}`, etag: '"same"' },
      ]);
      assert.deepEqual(f.failures, []);
    } finally {
      await f.close();
    }
  });

for (const mode of ["wrong", "ignored", "changed"])
  void test(`a ${mode} range response cannot append different bytes to an interrupted stream`, async () => {
    const f = await interrupted(mode);
    try {
      await assert.rejects(() => f.read());
      assert.equal(f.received, 4096);
      assert.ok((await f.proxy.failure) instanceof Error);
    } finally {
      await f.close();
    }
  });

for (const owner of ["consumer", "proxy", "signal"])
  void test(`${owner} cancellation during retry backoff cannot request more media`, async () => {
    const f = await interrupted();
    try {
      const consumer = new AbortController();
      const reading = assert.rejects(f.read("bytes=0-", consumer.signal));
      await f.disconnected;
      if (owner === "consumer") consumer.abort();
      else if (owner === "proxy") await f.proxy.close();
      else f.cancellation.abort();
      await reading;
      await delay(650);
      assert.equal(f.contacts.length, 1);
      assert.deepEqual(f.failures, []);
    } finally {
      await f.close();
    }
  });

void test("an interrupted POST upload is never replayed", async () => {
  const f = await interrupted("upload");
  try {
    await f.read("bytes=0-", undefined, "POST");
    assert.equal(f.contacts.length, 1);
    assert.deepEqual(f.failures, []);
  } finally {
    await f.close();
  }
});

void test("a read that fails after its last byte is whole, and one that fails before it ends the playback", async (t) => {
  let length = 8;
  t.mock.method(RetryAgent.prototype, "request", () =>
    Promise.try(() => ({
      statusCode: 200,
      headers: { "content-length": String(length) },
      body: Readable.from(
        (function* () {
          yield Buffer.from("segments");
          throw new Error("Request failed with status 416");
        })()
      ),
    }))
  );
  const proxy = await createPublicMediaProxy(
    new AbortController().signal,
    undefined,
    () => Promise.resolve([{ address: "127.0.0.1", family: 4 }])
  );
  try {
    const { body } = await get(proxy.url, "http://public.test/whole.ts");
    assert.equal(body, "segments");
    assert.equal(
      await Promise.race([proxy.failure, delay(50, "plays on")]),
      "plays on"
    );
    length = 9;
    void get(proxy.url, "http://public.test/cut.ts").catch(() => {});
    const { message } = await proxy.failure;
    assert.match(message, /interrupted/u);
  } finally {
    await proxy.close();
  }
});

void test("extractor proxy authenticates and rejects private HTTP and CONNECT destinations before contact", async () => {
  let contacts = 0;
  const upstream = createServer((_req, response) => {
    contacts++;
    response.end("private");
  });
  const port = await listen(upstream);
  const proxy = await createPublicMediaProxy(new AbortController().signal);
  try {
    assert.equal(
      await statusOf(get(proxy.url, `http://127.0.0.1:${port}/secret`, false)),
      407
    );
    assert.equal(
      await statusOf(get(proxy.url, `http://127.0.0.1:${port}/secret`)),
      403
    );
    assert.equal(
      await statusOf(
        get(proxy.url, `http://[::ffff:127.0.0.1]:${port}/secret`)
      ),
      403
    );
    const unauthenticated = await tunnel(proxy.url, `127.0.0.1:${port}`, false);
    assert.equal(unauthenticated.status, 407);
    unauthenticated.socket.destroy();
    const denied = await tunnel(proxy.url, `127.0.0.1:${port}`);
    assert.equal(denied.status, 403);
    denied.socket.destroy();
    assert.equal(contacts, 0);
  } finally {
    await proxy.close();
    await stop(upstream);
  }
});

void test("HTTP forwarding pins the checked address, preserves Host and rechecks redirect requests", async () => {
  let contacts = 0;
  const upstream = createServer((req, response) => {
    contacts++;
    assert.equal(req.headers.host, `public.test:${port}`);
    assert.equal(req.headers["proxy-authorization"], undefined);
    if (req.url === "/redirect") {
      response.writeHead(302, {
        Location: `http://private.test:${port}/secret`,
      });
      response.end();
    } else response.end("public fixture");
  });
  const port = await listen(upstream);
  const names: string[] = [];
  const proxy = await createPublicMediaProxy(
    new AbortController().signal,
    undefined,
    (hostname) =>
      Promise.try(() => {
        names.push(hostname);
        if (hostname !== "public.test") throw new Error("private address");
        return [{ address: "127.0.0.1", family: 4 }];
      })
  );
  try {
    const { body } = await get(proxy.url, `http://public.test:${port}/media`);
    assert.equal(body, "public fixture");
    const redirect = await get(
      proxy.url,
      `http://public.test:${port}/redirect`
    );
    assert.equal(redirect.status, 302);
    assert.equal(
      await statusOf(get(proxy.url, present(redirect.location))),
      403
    );
    assert.deepEqual(names, ["public.test", "public.test", "private.test"]);
    assert.equal(contacts, 2);
  } finally {
    await proxy.close();
    await stop(upstream);
  }
});

void test("CONNECT uses the checked address and closes established tunnels on cancellation", async () => {
  const upstream = createTcpServer();
  const sockets = new Set<Socket>();
  upstream.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("data", (data) => socket.write(data));
  });
  const port = await listen(upstream);
  const cancellation = new AbortController();
  const names: string[] = [];
  const proxy = await createPublicMediaProxy(
    cancellation.signal,
    undefined,
    (hostname) =>
      Promise.try(() => {
        names.push(hostname);
        return [{ address: "127.0.0.1", family: 4 }];
      })
  );
  try {
    const established = await tunnel(proxy.url, `public.test:${port}`);
    assert.equal(established.status, 200);
    const data = once(established.socket, "data");
    established.socket.write("tunnel bytes");
    const bytes = await firstOf(data);
    assert.equal(String(bytes), "tunnel bytes");
    assert.deepEqual(names, ["public.test"]);
    const ended = once(established.socket, "close");
    cancellation.abort();
    await ended;
    await proxy.close();
    await assert.rejects(connects(proxy.url), { code: "ECONNREFUSED" });
  } finally {
    await proxy.close();
    for (const socket of sockets) socket.destroy();
    await stop(upstream);
  }
});

void test("a native task may reach only its configured loopback relay playback subtree", async () => {
  const requests: string[] = [];
  const upstream = createServer((req, response) => {
    requests.push(present(req.url));
    response.end("relay fixture");
  });
  const port = await listen(upstream);
  const origin = `http://127.0.0.1:${port}`;
  const relay = `${origin}/api/relay/current/playlist/signature?url=https%3A%2F%2Fpublic.test%2Fmaster.m3u8`;
  const proxy = await createPublicMediaProxy(
    new AbortController().signal,
    relay
  );
  try {
    const { body } = await get(proxy.url, relay);
    assert.equal(body, "relay fixture");
    const segment = await get(
      proxy.url,
      `${origin}/api/relay/current/bytes/child-signature?url=https%3A%2F%2Fpublic.test%2Fsegment.ts`
    );
    assert.equal(segment.body, "relay fixture");
    for (const target of [
      `${origin}/api/settings`,
      `${origin}/api/relay/other/bytes/signature`,
      `${origin}/api/relay/current/../other/bytes/signature`,
      `${origin}/api/relay/current/%2e%2e/other/bytes/signature`,
      `http://127.0.0.1:${port + 1}/api/relay/current/bytes/signature`,
      `https://127.0.0.1:${port}/api/relay/current/bytes/signature`,
    ])
      assert.equal(await statusOf(get(proxy.url, target)), 403, target);
    const denied = await tunnel(proxy.url, `127.0.0.1:${port}`);
    assert.equal(denied.status, 403);
    denied.socket.destroy();
    assert.equal(requests.length, 2);
    for (const invalid of [
      `${origin}/api/settings`,
      `${origin}/api/relay/current/bytes/signature#fragment`,
      relay.replace("127.0.0.1", "localhost"),
      relay.replace("http:", "https:"),
      relay.replace("http://", "http://name:secret@"),
    ])
      await assert.rejects(
        () => createPublicMediaProxy(new AbortController().signal, invalid),
        /signed loopback playback relay/u
      );
  } finally {
    await proxy.close();
    await stop(upstream);
  }
});

void test(
  "FFmpeg follows named signed relays with encoded upstream tokens but cannot follow private HLS children",
  { skip: !process.env.COUCH_TEST_FFMPEG },
  async () => {
    const ffmpeg = present(process.env.COUCH_TEST_FFMPEG);
    const segment = execFileSync(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "0.1",
      "-c:a",
      "aac",
      "-f",
      "mpegts",
      "pipe:1",
    ]);
    let privateContacts = 0;
    const privateServer = createServer((_req, response) => {
      privateContacts++;
      response.end(segment);
    });
    const privatePort = await listen(privateServer);
    let malicious = false;
    const gateway = createServer((req, response) => {
      if (req.url?.startsWith("/api/relay/current/bytes/")) {
        response.writeHead(200, { "Content-Type": "video/mp2t" });
        response.end(segment);
        return;
      }
      response.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl",
      });
      response.end(
        `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:0.1,\n${malicious ? `http://127.0.0.1:${privatePort}/secret.ts` : `http://127.0.0.1:${port}/api/relay/current/bytes/segment-signature.ts?${new URLSearchParams({ url: "https://public.test/segment.ts?expires=1999999999&token=fixture" })}`}\n#EXT-X-ENDLIST\n`
      );
    });
    const port = await listen(gateway);
    const relay = `http://127.0.0.1:${port}/api/relay/current/playlist/signature.m3u8?url=https%3A%2F%2Fpublic.test%2Fmaster.m3u8`;
    const checked: string[] = [];
    const proxy = await createPublicMediaProxy(
      new AbortController().signal,
      relay,
      async (hostname) => {
        checked.push(hostname);
        return lookupPublic(hostname);
      }
    );
    const decode = async () => {
      const child = spawn(
        ffmpeg,
        [
          "-hide_banner",
          "-nostdin",
          "-loglevel",
          "error",
          "-protocol_whitelist",
          "http,https,tcp,tls,crypto,httpproxy",
          "-rw_timeout",
          "3000000",
          "-http_proxy",
          proxy.url,
          "-format_whitelist",
          "aac,ac3,aiff,ape,asf,flac,flv,hls,matroska,webm,mov,mp3,mpeg,mpegts,ogg,wav,wv",
          "-i",
          relay,
          "-t",
          "0.05",
          "-f",
          "null",
          "-",
        ],
        {
          signal: AbortSignal.timeout(8000),
          stdio: ["ignore", "ignore", "pipe"],
          env: {
            ...process.env,
            http_proxy: proxy.url,
            https_proxy: proxy.url,
            NO_PROXY: "",
            no_proxy: "",
          },
        }
      );
      const [stderr, code] = await Promise.all([
        text(child.stderr),
        firstOf(once(child, "close")),
      ]);
      return { code, stderr };
    };
    try {
      const allowed = await decode();
      assert.equal(allowed.code, 0, allowed.stderr);
      malicious = true;
      const denied = await decode();
      assert.notEqual(denied.code, 0);
      assert.match(
        denied.stderr,
        /Error when loading first segment.*secret\.ts/u
      );
      assert.ok(
        checked.includes("127.0.0.1"),
        "the nested request reached the proxy's public-address policy"
      );
      assert.equal(privateContacts, 0);
    } finally {
      await proxy.close();
      await stop(gateway);
      await stop(privateServer);
    }
  }
);
