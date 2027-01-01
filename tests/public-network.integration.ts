import assert from "node:assert/strict";
import dns from "node:dns";
import { once } from "node:events";
import http from "node:http";
import net, { type LookupFunction } from "node:net";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import tls from "node:tls";

import { isSourceError } from "@avoid.quest/sources";

import { hlsPreview } from "../src/server/hls-preview";
import { createPassThrough } from "../src/server/pass-through";
import {
  createPreviewImages,
  playbackPreviewResponse,
} from "../src/server/playback-preview";
import {
  createPreviewResolver,
  vttPreview,
} from "../src/server/preview-manifest";
import {
  lookupPublic,
  publicFetch,
  publicLookup,
  publicResponseContext,
  PublicNetworkError,
} from "../src/server/public-network";
import { createRadio, RadioError } from "../src/server/radio";
import { publicSite } from "./public-site.fixture";

void test("lookup returns the exact checked answers and rejects mixed or empty DNS results", async (t) => {
  let answers: dns.LookupAddress[] = [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ];
  let calls = 0;
  t.mock.method(
    dns.promises,
    "lookup",
    async (_host: string, options: dns.LookupOptions) => {
      calls++;
      assert.equal(options.all, true);
      return answers;
    }
  );
  assert.deepEqual(await lookupPublic("public.test"), answers);
  assert.equal(calls, 1);
  const all = await new Promise((resolve, reject) =>
    publicLookup("public.test", { all: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses)
    )
  );
  assert.deepEqual(all, answers);
  const single = await new Promise((resolve, reject) =>
    publicLookup("public.test", {}, (error, address, family) =>
      error ? reject(error) : resolve({ address, family })
    )
  );
  assert.deepEqual(single, answers[0]);
  answers = [...answers, { address: "127.0.0.1", family: 4 }];
  await assert.rejects(() => lookupPublic("public.test"), PublicNetworkError);
  answers = [];
  await assert.rejects(() => lookupPublic("public.test"), PublicNetworkError);
});

void test("literal and DNS private targets never reach a local sentinel", async (t) => {
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits++;
    response.end("must not be reached");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const port = (server.address() as AddressInfo).port;
  let lookups = 0;
  t.mock.method(
    dns.promises,
    "lookup",
    async (_host: string, _options: dns.LookupOptions) => {
      lookups++;
      return [{ address: "127.0.0.1", family: 4 }];
    }
  );
  for (const host of [
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0x7f000001",
    "0177.0.0.1",
    "[::ffff:127.0.0.1]",
    "[::ffff:7f00:1]",
    "private.test",
  ])
    await assert.rejects(
      () => publicFetch(`http://${host}:${port}/`),
      PublicNetworkError
    );
  assert.equal(lookups, 1);
  assert.equal(hits, 0);
});

void test("Kit's sources leave Core's runtime through Kit's pinned client, which never reaches a private target", async (t) => {
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits++;
    response.end("[]");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const port = (server.address() as AddressInfo).port;
  t.mock.method(dns.promises, "lookup", async () => [
    { address: "127.0.0.1", family: 4 },
  ]);
  for (const host of ["127.0.0.1", "[::ffff:127.0.0.1]", "private.test"]) {
    const radio = createRadio({
      databasePath: ":memory:",
      servers: [`http://${host}:${port}`],
    });
    t.after(() => radio.close());
    await assert.rejects(
      radio.search({ q: "jazz" }),
      (error: unknown) =>
        error instanceof RadioError &&
        isSourceError(error.cause) &&
        /non-public/i.test(error.cause.message)
    );
  }
  assert.equal(hits, 0);
});

void test("Kit's sources send no trace headers to a third party through Core's runtime", async (t) => {
  const received: http.IncomingHttpHeaders[] = [];
  publicSite(t, "directory.public.test", (request, response) => {
    received.push(request.headers);
    response.end("[]");
  });
  t.mock.method(dns.promises, "lookup", async () => [
    { address: "93.184.216.34", family: 4 },
  ]);
  for (const fetch of [undefined, publicFetch]) {
    const radio = createRadio({
      databasePath: ":memory:",
      servers: ["http://directory.public.test"],
      ...(fetch ? { fetch } : {}),
    });
    t.after(() => radio.close());
    await radio.search({ q: "jazz" });
  }
  assert.equal(received.length, 4);
  for (const headers of received)
    for (const name of ["b3", "traceparent", "tracestate"])
      assert.equal(headers[name], undefined, name);
});

void test("public HLS relay rejects signed private variants, keys and segments before sentinel contact", async (t) => {
  let contacts = 0;
  const sentinel = http.createServer((_request, response) => {
    contacts++;
    response.end("private sentinel");
  });
  sentinel.listen(0, "127.0.0.1");
  await once(sentinel, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        sentinel.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const local = `http://127.0.0.1:${(sentinel.address() as AddressInfo).port}`;
  const master = "https://public-media.test/master.m3u8";
  const manifests = [
    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n${local}/variant.m3u8\n`,
    `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-KEY:METHOD=AES-128,URI="${local}/key"\n#EXTINF:1,\n${local}/segment.ts\n#EXT-X-ENDLIST\n`,
  ];
  const denied: string[] = [];
  for (const manifest of manifests) {
    const request = (async (input, init) => {
      if (String(input) !== master) return publicFetch(input, init);
      const response = new Response(manifest, {
        headers: { "Content-Type": "application/vnd.apple.mpegurl" },
      });
      Object.defineProperty(response, "url", { value: master });
      return response;
    }) as typeof fetch;
    const relay = createPassThrough((id) => id === "guarded", request);
    const media = await relay.prepare(
      "guarded",
      { source: master, publicNetwork: true },
      {},
      { origin: "https://couch.test", userAgent: "Security fixture" },
      AbortSignal.timeout(1000)
    );
    const rewritten = await (
      await relay.serve(new Request(media.source))
    ).text();
    const children = [...rewritten.matchAll(/URI="([^"]+)"/g)].map(
      (match) => match[1]!
    );
    children.push(
      ...rewritten.split("\n").filter((line) => line && !line.startsWith("#"))
    );
    for (const child of children) {
      const upstream = new URL(child).searchParams.get("url")!;
      denied.push(new URL(upstream).pathname);
      assert.equal(
        (
          await relay.serve(
            new Request(child, { signal: AbortSignal.timeout(1000) })
          )
        ).status,
        502
      );
    }
  }
  assert.deepEqual(denied, ["/variant.m3u8", "/key", "/segment.ts"]);
  assert.equal(contacts, 0);
});

void test("Core's media listener is literal loopback, guarded and media-only", async (t) => {
  let contacts = 0;
  const sentinel = http.createServer((_request, response) => {
    contacts++;
    response.end("private sentinel");
  });
  sentinel.listen(0, "127.0.0.1");
  await once(sentinel, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        sentinel.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const port = (sentinel.address() as AddressInfo).port;
  const master = "https://public-media.test/master.m3u8";
  const request = (async (input, init) => {
    if (String(input) !== master) return publicFetch(input, init);
    const response = new Response(
      `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nhttp://127.0.0.1:${port}/private.m3u8\n`,
      { headers: { "Content-Type": "application/vnd.apple.mpegurl" } }
    );
    Object.defineProperty(response, "url", { value: master });
    return response;
  }) as typeof fetch;
  const relay = createPassThrough((id) => id === "core", request);
  t.after(() => relay.close());
  const origin = await relay.coreOrigin();
  assert.equal(new URL(origin).protocol, "http:");
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const media = await relay.prepare(
    "core",
    { source: master, publicNetwork: true },
    {},
    { origin, userAgent: "Core fixture" },
    AbortSignal.timeout(1000)
  );
  const masterResponse = await fetch(media.source);
  assert.equal(masterResponse.status, 200);
  const child = (await masterResponse.text())
    .split("\n")
    .find((line) => line && !line.startsWith("#"))!;
  assert.equal(new URL(child).origin, origin);
  assert.equal((await fetch(child)).status, 502);
  assert.equal((await fetch(`${origin}/api/settings`)).status, 404);
  assert.equal(contacts, 0);
});

type Spec = {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array | Readable;
};
type Call = {
  url: URL;
  options: {
    method: string;
    headers: http.IncomingHttpHeaders;
    lookup: unknown;
  };
  upload: string;
  response?: http.ServerResponse;
};

function transport(t: TestContext, route: (call: Call) => Spec) {
  const calls: Call[] = [];
  const protocols = new Map<number, string>();
  let lookup: unknown;
  const server = http.createServer((request, response) => {
    const protocol = protocols.get(request.socket.remotePort!) ?? "http:";
    const call: Call = {
      url: new URL(`${protocol}//${request.headers.host}${request.url}`),
      options: { method: request.method!, headers: request.headers, lookup },
      upload: "",
    };
    calls.push(call);
    request.on("data", (chunk) => {
      call.upload += chunk.toString();
    });
    request.on("end", () => {
      const spec = route(call);
      call.response = response;
      response.shouldKeepAlive = false;
      response.writeHead(spec.status ?? 200, "OK", spec.headers ?? {});
      if (spec.body instanceof Readable) spec.body.pipe(response);
      else response.end(spec.body ?? "");
    });
  });
  server.listen(0, "127.0.0.1");
  const listening = once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      })
  );
  t.mock.method(dns.promises, "lookup", async () => [
    { address: "93.184.216.34", family: 4 },
  ]);
  const connect =
    (protocol: string) =>
    (options: { host: string; lookup: LookupFunction }) => {
      const socket = new net.Socket();
      lookup = options.lookup;
      const resolve: LookupFunction = net.isIP(options.host)
        ? (host, _options, callback) =>
            callback(null, "93.184.216.34", net.isIP(host))
        : options.lookup;
      resolve(options.host, { all: false }, (error, address) => {
        if (error) return void socket.destroy(error);
        assert.equal(address, "93.184.216.34");
        void listening.then(() =>
          socket.connect(
            (server.address() as AddressInfo).port,
            "127.0.0.1",
            () => {
              protocols.set(socket.localPort!, protocol);
              if (protocol === "https:") socket.emit("secureConnect");
            }
          )
        );
      });
      return socket;
    };
  t.mock.method(net, "connect", connect("http:"));
  t.mock.method(tls, "connect", connect("https:"));
  return calls;
}

void test("public fetch preserves the original URL host and streams its response", async (t) => {
  const calls = transport(t, () => ({
    headers: { "Content-Type": "text/plain", "Set-Cookie": "anonymous=yes" },
    body: "public content",
  }));
  const response = await publicFetch("https://media.public.test:8443/video", {
    headers: { Host: "private.test" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.url, "https://media.public.test:8443/video");
  assert.equal(response.redirected, false);
  assert.equal(response.headers.getSetCookie()[0], "anonymous=yes");
  assert.equal(await response.text(), "public content");
  assert.equal(calls[0]?.url.hostname, "media.public.test");
  assert.equal(
    (calls[0]!.options.headers as Record<string, string>).host,
    "media.public.test:8443"
  );
  assert.equal(typeof calls[0]?.options.lookup, "function");
});

void test("public fetch reaches a public host on a port the Fetch spec calls bad", async (t) => {
  publicSite(t, "radio.public.test", (request, response) =>
    response.end(request.url)
  );
  const response = await publicFetch("http://radio.public.test:6666/stream");
  assert.equal(response.status, 200);
  assert.equal(response.url, "http://radio.public.test:6666/stream");
  assert.equal(await response.text(), "/stream");
});

void test(
  "a HEAD response has a null body and releases its connection",
  { timeout: 2_000 },
  async (t) => {
    let released: Promise<unknown> | undefined;
    publicSite(t, "head.public.test", (request, response) => {
      response.shouldKeepAlive = true;
      released = once(request.socket, "close");
      response.writeHead(200, { "Content-Length": "5" });
      response.end();
    });
    const head = await publicFetch("http://head.public.test/stream", {
      method: "HEAD",
    });
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    await released;
  }
);

void test(
  "a status the Fetch API can't represent is refused and releases its connection",
  { timeout: 2_000 },
  async (t) => {
    let released: Promise<unknown> | undefined;
    publicSite(t, "odd.public.test", (request, response) => {
      released = once(request.socket, "close");
      response.writeHead(600, "Odd");
      response.write("partial");
    });
    await assert.rejects(
      publicFetch("http://odd.public.test/stream"),
      RangeError
    );
    await released;
  }
);

void test("preview manifests and their image children retain DNS and redirect public-network guards", async (t) => {
  for (const phase of ["manifest", "image"])
    for (const destination of [
      "http://127.0.0.1/private",
      "http://169.254.169.254/private",
      "https://rebound.test/private",
    ]) {
      const calls = transport(t, (call) =>
        call.url.pathname === "/preview.vtt" && phase === "image"
          ? { body: "WEBVTT\n\n00:00.000 --> 00:01.000\nimage.jpg\n" }
          : { status: 302, headers: { Location: destination } }
      );
      t.mock.method(
        dns.promises,
        "lookup",
        async (host: string, _options: dns.LookupOptions) => [
          {
            address: host === "rebound.test" ? "127.0.0.1" : "93.184.216.34",
            family: 4,
          },
        ]
      );
      const source = vttPreview("https://public.test/preview.vtt")!;
      const request = new Request(
        `https://couch.test/api/playback-preview?playbackId=one${phase === "image" ? "&image=0" : ""}`
      );
      const response = await playbackPreviewResponse(
        request,
        async () => source,
        () => {},
        createPreviewImages(),
        createPreviewResolver()
      );
      assert.equal(response.status, 503);
      assert.ok(
        calls
          .filter((call) => call.response)
          .every((call) => call.url.hostname === "public.test")
      );
      t.mock.restoreAll();
    }
});

void test("every HLS preview hop retains public DNS and redirect checks, without playback credentials", async (t) => {
  for (const phase of ["master", "media", "playlist", "image"])
    for (const destination of [
      "http://127.0.0.1/private",
      "http://169.254.169.254/private",
      "https://rebound.test/private",
    ]) {
      const calls = transport(t, (call) => {
        const headers = call.options.headers as Record<string, string>;
        assert.equal(headers["user-agent"], "Couch");
        assert.equal(headers.authorization, undefined);
        assert.equal(headers.cookie, undefined);
        if (call.url.pathname === "/master.m3u8" && phase !== "master")
          return {
            body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nmedia.m3u8\n#EXT-X-IMAGE-STREAM-INF:BANDWIDTH=10,RESOLUTION=160x90,CODECS="jpeg",URI="images.m3u8"\n',
          };
        if (call.url.pathname === "/media.m3u8" && phase !== "media")
          return {
            body: "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nvideo.ts\n#EXT-X-ENDLIST\n",
          };
        if (call.url.pathname === "/images.m3u8" && phase !== "playlist")
          return {
            body: "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-IMAGES-ONLY\n#EXTINF:1,\nimage.jpg\n#EXT-X-ENDLIST\n",
          };
        return { status: 302, headers: { Location: destination } };
      });
      t.mock.method(
        dns.promises,
        "lookup",
        async (host: string, _options: dns.LookupOptions) => [
          {
            address: host === "rebound.test" ? "127.0.0.1" : "93.184.216.34",
            family: 4,
          },
        ]
      );
      const request = new Request(
        `https://couch.test/api/playback-preview?playbackId=one${phase === "image" ? "&image=0" : ""}`
      );
      const response = await playbackPreviewResponse(
        request,
        async () => hlsPreview("https://public.test/master.m3u8"),
        () => {},
        createPreviewImages(),
        createPreviewResolver()
      );
      assert.equal(response.status, 503);
      assert.ok(
        calls
          .filter((call) => call.response)
          .every((call) => call.url.hostname === "public.test")
      );
      t.mock.restoreAll();
    }
});

void test("redirects cannot reach private literals, credentials or a rebound DNS answer", async (t) => {
  for (const destination of [
    "http://127.0.0.1/private",
    "http://[::ffff:127.0.0.1]/private",
    "http://169.254.169.254/key",
    "https://user:secret@public.test/private",
    "file:///etc/passwd",
  ]) {
    const calls = transport(t, () => ({
      status: 302,
      headers: { Location: destination },
    }));
    await assert.rejects(() => publicFetch("https://public.test/master.m3u8"));
    assert.equal(calls.length, 1);
    t.mock.restoreAll();
  }
  const calls = transport(t, () => ({
    status: 302,
    headers: { Location: "https://rebound.test/child.m3u8" },
  }));
  let lookups = 0;
  t.mock.method(
    dns.promises,
    "lookup",
    async (_host: string, _options: dns.LookupOptions) => [
      { address: ++lookups === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 },
    ]
  );
  await assert.rejects(
    () => publicFetch("https://public.test/master.m3u8"),
    PublicNetworkError
  );
  assert.equal(calls.length, 1);
  assert.equal(lookups, 2);
});

void test("public redirects strip credentials, change POST to GET, and expose the final URL", async (t) => {
  const calls = transport(t, (call) =>
    call.url.hostname === "public.test"
      ? { status: 303, headers: { Location: "https://cdn.public.test/final" } }
      : { body: "done" }
  );
  const response = await publicFetch("https://public.test/start", {
    method: "POST",
    body: "payload",
    headers: {
      Authorization: "Bearer private",
      Cookie: "session=private",
      "Proxy-Authorization": "Basic private",
      "X-Api-Key": "private key",
      "X-Auth-Token": "private token",
      Referer:
        "https://user:password@provider.test/private-path?token=private#private-fragment",
      "User-Agent": "Couch fixture",
      Range: "bytes=0-10",
    },
  });
  assert.equal(await response.text(), "done");
  assert.equal(response.url, "https://cdn.public.test/final");
  assert.equal(response.redirected, true);
  assert.equal(calls[0]?.upload, "payload");
  assert.equal(calls[1]?.options.method, "GET");
  assert.equal(calls[1]?.upload, "");
  const headers = calls[1]?.options.headers as Record<string, string>;
  assert.equal(headers.host, "cdn.public.test");
  assert.equal(headers.authorization, undefined);
  assert.equal(headers.cookie, undefined);
  for (const name of ["proxy-authorization", "x-api-key", "x-auth-token"])
    assert.equal(headers[name], undefined);
  assert.equal(headers.referer, "https://provider.test/");
  assert.equal(headers["user-agent"], "Couch fixture");
  assert.equal(headers.range, "bytes=0-10");
  assert.equal(headers["content-type"], undefined);
  const sent = publicResponseContext(response)!.headers;
  for (const [name, value] of Object.entries(sent))
    assert.equal(headers[name], value, name);
  assert.equal(sent.referer, "https://provider.test/");
  assert.equal(response.headers.has("connectionIpFamily"), false);
});

void test("redirects keep same-origin credentials but never restore them after an origin change", async (t) => {
  const calls = transport(t, (call) => {
    const next =
      call.url.pathname === "/start"
        ? "/same"
        : call.url.pathname === "/same"
          ? "https://cdn.public.test/away"
          : call.url.pathname === "/away"
            ? "https://public.test/final"
            : undefined;
    return next
      ? { status: 307, headers: { Location: next } }
      : { body: "done" };
  });
  const referer =
    "https://user:password@provider.test/private-path?token=private#private-fragment";
  const response = await publicFetch("https://public.test/start", {
    method: "POST",
    body: "{}",
    headers: {
      Authorization: "Bearer private",
      "X-Api-Key": "private key",
      "Content-Type": "application/json",
      Referer: referer,
    },
  });
  assert.equal(await response.text(), "done");
  assert.equal(calls.length, 4);
  for (const [index, call] of calls.entries()) {
    const headers = call.options.headers as Record<string, string>;
    assert.equal(
      headers.authorization,
      index < 2 ? "Bearer private" : undefined
    );
    assert.equal(headers["x-api-key"], index < 2 ? "private key" : undefined);
    assert.equal(
      headers.referer,
      index < 2 ? referer : "https://provider.test/"
    );
    assert.equal(headers["content-type"], "application/json");
    assert.equal(call.upload, "{}");
  }
});

for (const [label, referer, expected] of [
  [
    "HTTP origin and port",
    "http://user:password@provider.test:8080/private-path?token=private#private-fragment",
    "http://provider.test:8080/",
  ],
  ["malformed URL", "not a URL", undefined],
  ["file URL", "file:///private-path", undefined],
] as const) {
  void test(`cross-origin redirects sanitize referrers containing ${label}`, async (t) => {
    const calls = transport(t, (call) =>
      call.url.hostname === "public.test"
        ? {
            status: 307,
            headers: { Location: "https://cdn.public.test/final" },
          }
        : { body: "done" }
    );
    assert.equal(
      await (
        await publicFetch("https://public.test/start", {
          headers: { rEfErEr: referer },
        })
      ).text(),
      "done"
    );
    assert.equal(
      (calls[0]!.options.headers as Record<string, string>).referer,
      referer
    );
    assert.equal(
      (calls[1]!.options.headers as Record<string, string>).referer,
      expected
    );
  });
}

void test("a redirect to plain HTTP for a URL that requires SSL stays on HTTPS", async (t) => {
  const calls = transport(t, (call) =>
    call.url.hostname === "rr5.public.test"
      ? {
          status: 302,
          headers: {
            Location:
              "http://rr2.public.test/videoplayback?requiressl=yes&sig=1",
          },
        }
      : { body: "media" }
  );
  const response = await publicFetch(
    "https://rr5.public.test/videoplayback?requiressl=yes&sig=1"
  );
  assert.equal(await response.text(), "media");
  assert.equal(
    response.url,
    "https://rr2.public.test/videoplayback?requiressl=yes&sig=1"
  );
  assert.equal(calls[1]?.url.protocol, "https:");
});

void test("manual and forbidden redirects do not issue another request; loops are bounded", async (t) => {
  const calls = transport(t, () => ({
    status: 302,
    headers: { Location: "/next" },
  }));
  const response = await publicFetch("https://public.test/start", {
    redirect: "manual",
  });
  assert.equal(response.status, 302);
  await response.body?.cancel();
  assert.equal(calls.length, 1);
  await assert.rejects(
    () => publicFetch("https://public.test/start", { redirect: "error" }),
    /redirected/
  );
  assert.equal(calls.length, 2);
  await assert.rejects(
    () => publicFetch("https://public.test/start"),
    /redirected/
  );
  assert.equal(calls.length, 23);
});
