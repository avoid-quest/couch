import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";

import { constVoid } from "effect/Function";
import { Agent, RetryAgent } from "undici";

import { lookupPublic } from "./public-network";

const hopHeaders = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
function forwarded(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const connection = String(headers.connection ?? "")
    .toLowerCase()
    .split(",")
    .map((name) => name.trim());
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !hopHeaders.has(name) && !connection.includes(name)
    )
  );
}

export async function createPublicMediaProxy(
  signal: AbortSignal,
  localRelay?: string,
  lookup: typeof lookupPublic = lookupPublic
): Promise<{
  url: string;
  failure: Promise<Error>;
  close: () => Promise<void>;
}> {
  signal.throwIfAborted();
  const local = localRelay ? new URL(localRelay) : undefined;
  const playback =
    local &&
    /^\/api\/relay\/(?<playback>[\w-]{1,80})\/(?:playlist|bytes)\/[\w-]+(?:\.[a-z0-9]+)?$/u.exec(
      local.pathname
    )?.groups?.playback;
  if (
    local &&
    (local.protocol !== "http:" ||
      !["127.0.0.1", "[::1]"].includes(local.hostname) ||
      local.username ||
      local.password ||
      local.hash ||
      !playback)
  )
    throw new Error("Use a signed loopback playback relay.");
  const password = randomBytes(32).toString("base64url");
  const authorization = Buffer.from(
    `Basic ${Buffer.from(`couch:${password}`).toString("base64")}`
  );
  const authenticated = (value: string | undefined) => {
    const supplied = Buffer.from(value ?? "");
    return (
      supplied.length === authorization.length &&
      timingSafeEqual(supplied, authorization)
    );
  };
  const requests = new RetryAgent(
    new Agent({ headersTimeout: 0, bodyTimeout: 0 }),
    {
      methods: ["GET", "HEAD"],
    }
  );
  const failure = Promise.withResolvers<Error>();
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", constVoid);
    return socket;
  };
  let closed = false;
  async function destination(hostname: string) {
    const [address] = await lookup(hostname.replace(/^\[|\]$/gu, ""));
    signal.throwIfAborted();
    if (closed || !address) throw new Error("Extractor proxy closed.");
    return address;
  }
  const relay = async (incoming: IncomingMessage, response: ServerResponse) => {
    if (!authenticated(incoming.headers["proxy-authorization"])) {
      response.writeHead(407, {
        "Proxy-Authenticate": 'Basic realm="Couch extractor"',
        Connection: "close",
      });
      response.end();
      return;
    }
    try {
      const target = new URL(incoming.url ?? "");
      if (
        target.protocol !== "http:" ||
        target.username ||
        target.password ||
        target.hash
      )
        throw new Error("Invalid proxy target.");
      const address =
        local &&
        target.origin === local.origin &&
        target.pathname.startsWith(`/api/relay/${playback}/`)
          ? {
              address: local.hostname.replace(/^\[|\]$/gu, ""),
              family: local.hostname === "127.0.0.1" ? 4 : 6,
            }
          : await destination(target.hostname);
      if (incoming.destroyed) return;
      const cancellation = new AbortController();
      incoming.once("aborted", () => cancellation.abort());
      response.once("close", () => cancellation.abort());
      const source = await requests
        .request({
          origin: `http://${address.family === 6 ? `[${address.address}]` : address.address}:${Number(target.port || 80)}`,
          method: incoming.method ?? "GET",
          path: `${target.pathname}${target.search}`,
          headers: { ...forwarded(incoming.headers), host: target.host },
          body:
            incoming.headers["transfer-encoding"] ||
            Number(incoming.headers["content-length"]) > 0
              ? incoming
              : undefined,
          signal: AbortSignal.any([signal, cancellation.signal]),
        })
        .catch(() => {
          if (!response.headersSent) response.writeHead(502);
          response.end();
          return null;
        });
      if (!source) return;
      response.writeHead(source.statusCode, forwarded(source.headers));
      let missing = Number(source.headers["content-length"]);
      source.body.on("data", (bytes: Buffer) => (missing -= bytes.length));
      source.body.once("error", () => {
        if (missing === 0) return void response.end();
        if (
          incoming.method === "GET" &&
          !closed &&
          !signal.aborted &&
          !cancellation.signal.aborted
        )
          failure.resolve(
            new Error(
              "The media stream was interrupted and could not be resumed."
            )
          );
        response.destroy();
      });
      source.body.pipe(response);
    } catch {
      if (!response.headersSent)
        response.writeHead(403, { Connection: "close" });
      response.end();
    }
  };
  const tunnel = async (
    incoming: IncomingMessage,
    client: Duplex,
    head: Buffer
  ) => {
    if (!authenticated(incoming.headers["proxy-authorization"])) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Couch extractor"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
      );
      return;
    }
    try {
      const target = new URL(`https://${incoming.url}`);
      if (
        target.username ||
        target.password ||
        target.pathname !== "/" ||
        target.search ||
        target.hash
      )
        throw new Error("Invalid CONNECT target.");
      const address = await destination(target.hostname);
      if (client.destroyed) return;
      const upstream = track(
        connect({
          host: address.address,
          family: address.family,
          port: Number(target.port || 443),
          signal,
        })
      );
      upstream.once("error", () => client.destroy());
      client.once("close", () => upstream.destroy());
      upstream.once("connect", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
    } catch {
      client.end(
        "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
      );
    }
  };
  const server = createServer(
    { maxHeaderSize: 16 * 1024 },
    (incoming, response) => {
      void relay(incoming, response);
    }
  );
  server.on("connection", track);
  server.on("connect", (incoming, client, head) => {
    void tunnel(incoming, client, head);
  });
  server.maxConnections = 64;
  server.headersTimeout = 5000;
  const started = Promise.withResolvers<void>();
  server.once("error", started.reject);
  server.listen(0, "127.0.0.1", started.resolve);
  await started.promise;
  server.unref();
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      closed = true;
      signal.removeEventListener("abort", abort);
      for (const socket of sockets) socket.destroy();
      const ended = Promise.withResolvers<void>();
      server.close(() => ended.resolve());
      await Promise.all([requests.destroy(), ended.promise]);
    })());
  const abort = () => {
    void close();
  };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) {
    await close();
    signal.throwIfAborted();
  }
  const address = server.address();
  if (!address || typeof address === "string") {
    await close();
    throw new Error("Extractor proxy did not start.");
  }
  return {
    url: `http://couch:${password}@127.0.0.1:${address.port}`,
    failure: failure.promise,
    close,
  };
}
