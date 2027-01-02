import { once } from "node:events";
import {
  createServer,
  STATUS_CODES,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createServer as createNetServer, Socket as NetSocket } from "node:net";
import { Readable, type Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { TLSSocket } from "node:tls";
import { constants, createBrotliCompress, createGzip } from "node:zlib";

import { Predicate } from "effect";
import { constVoid } from "effect/Function";
import { WebSocketServer, type WebSocket } from "ws";

import { loopbackPeer } from "./lan-listener";
import { createTurns } from "./turns";

export type Socket<T> = WebSocket & { data: T };
type SocketHandler = (socket: WebSocket, request: IncomingMessage) => void;
type RawUpgrade = {
  rawUpgrade: (
    request: IncomingMessage,
    socket: NetSocket,
    head: Buffer
  ) => void;
};
export type Upgrade<T> = (data: T | SocketHandler | RawUpgrade) => boolean;
const isSocketHandler = (data: unknown): data is SocketHandler =>
  typeof data === "function";
const isRawUpgrade = (data: unknown): data is RawUpgrade =>
  Predicate.isObjectOrArray(data) &&
  "rawUpgrade" in data &&
  typeof data.rawUpgrade === "function";
export type Listener = {
  port: number;
  setAllowHttp: (enabled: boolean, current?: Request) => void;
  stop: () => Promise<void>;
};
type Options<T> = {
  hostname: string;
  port: number;
  tls?: { key: string; cert: string; securePort?: number; allowHttp?: boolean };
  maxRequestBodySize: number;
  fetch: (
    request: Request,
    upgrade: Upgrade<T>
  ) => Promise<Response | undefined>;
  websocket: {
    maxPayload: number;
    open: (socket: Socket<T>) => void;
    message: (socket: Socket<T>, message: string | null) => void;
    close: (socket: Socket<T>) => void;
  };
};

const peers = new WeakMap<Request, string>();
const responses = new WeakMap<Request, ServerResponse>();
export const requestPeer = (request: Request) => peers.get(request) ?? "";
export function afterResponse(request: Request, run: () => void) {
  const response = responses.get(request);
  if (response && !response.closed) response.once("close", run);
  else setImmediate(run);
}

const encrypted = (message: IncomingMessage) =>
  message.socket instanceof TLSSocket;
function toRequest(
  message: IncomingMessage,
  body?: Buffer<ArrayBuffer>,
  signal?: AbortSignal
) {
  const headers = new Headers();
  for (const [name, values] of Object.entries(message.headersDistinct))
    for (const value of values ?? []) headers.append(name, value);
  const request = new Request(
    new URL(
      message.url ?? "/",
      `${encrypted(message) ? "https" : "http"}://${message.headers.host ?? "localhost"}`
    ),
    {
      method: message.method,
      headers,
      ...(body ? { body } : {}),
      ...(signal ? { signal } : {}),
    }
  );
  peers.set(request, message.socket.remoteAddress ?? "");
  return request;
}

const compressible =
  /^(?:text\/(?:html|css|javascript|plain)|application\/(?:json|wasm|manifest\+json)|image\/svg\+xml)\b/u;
function compressor(message: IncomingMessage, result: Response) {
  if (
    result.headers.has("Content-Encoding") ||
    /\bno-transform\b/u.test(result.headers.get("Cache-Control") ?? "") ||
    !compressible.test(result.headers.get("Content-Type") ?? "")
  )
    return;
  result.headers.append("Vary", "Accept-Encoding");
  const accepted = message.headers["accept-encoding"] ?? "";
  if (/\bbr\b/u.test(accepted))
    return {
      encoding: "br",
      stream: createBrotliCompress({
        params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
      }),
    };
  if (/\bgzip\b/u.test(accepted))
    return { encoding: "gzip", stream: createGzip() };
}

async function readBody(message: IncomingMessage, limit: number) {
  const body: AsyncIterable<Buffer> = message;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    if ((size += chunk.length) > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function serve<T>({
  hostname,
  port,
  tls,
  maxRequestBodySize,
  fetch,
  websocket,
}: Options<T>): Promise<Listener> {
  let allowHttp = !!tls?.allowHttp;
  const plaintext = new Set<NetSocket>();
  const securePort = tls && (tls.securePort ?? port);
  const insecure = (message: IncomingMessage) =>
    securePort !== undefined &&
    !allowHttp &&
    !encrypted(message) &&
    !loopbackPeer(message.socket.remoteAddress ?? "");
  const inTurn = createTurns();
  const handle = async (message: IncomingMessage, response: ServerResponse) => {
    try {
      if (insecure(message)) {
        const { hostname: host } = new URL(`http://${message.headers.host}`);
        response
          .writeHead(308, {
            Location: `https://${host}:${securePort}${message.url ?? "/"}`,
            "Cache-Control": "no-store",
          })
          .end();
        return;
      }
      const aborted = new AbortController();
      response.once("close", () => {
        if (!response.writableFinished) aborted.abort();
      });
      const body =
        message.method === "GET" || message.method === "HEAD"
          ? undefined
          : await readBody(message, maxRequestBodySize);
      if (body === null) {
        response.writeHead(413, { Connection: "close" }).end();
        return;
      }
      await inTurn();
      const request = toRequest(message, body, aborted.signal);
      responses.set(request, response);
      const result =
        (await fetch(request, () => false)) ??
        new Response(null, { status: 404 });
      const compress = result.body ? compressor(message, result) : undefined;
      if (compress) {
        result.headers.set("Content-Encoding", compress.encoding);
        result.headers.delete("Content-Length");
      }
      response.writeHead(result.status, [...result.headers].flat());
      if (!result.body || message.method === "HEAD") {
        await result.body?.cancel();
        response.end();
      } else {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- one class in Node, which types it apart from the one of the Fetch API
        const stream = Readable.fromWeb(result.body as ReadableStream);
        await (compress
          ? pipeline(stream, compress.stream, response)
          : pipeline(stream, response));
      }
    } catch {
      if (!response.headersSent) response.writeHead(500).end();
      else response.destroy();
    }
  };
  const keepAliveTimeout = 75_000;
  const answer = (message: IncomingMessage, response: ServerResponse) => {
    void handle(message, response);
  };
  const plain = createServer({ keepAliveTimeout }, answer);
  plain.on("connection", (socket) => {
    plaintext.add(socket);
    socket.once("close", () => plaintext.delete(socket));
  });
  const secure =
    tls &&
    createSecureServer(
      { key: tls.key, cert: tls.cert, keepAliveTimeout },
      answer
    );
  const server = !secure
    ? plain
    : createNetServer({ noDelay: true }, (socket) => {
        socket.on("error", constVoid);
        socket.setTimeout(10_000, () => socket.destroy());
        socket.once("readable", function first() {
          const byte: unknown = socket.read(1);
          if (!Buffer.isBuffer(byte))
            return void socket.once("readable", first);
          socket.setTimeout(0);
          socket.unshift(byte);
          (byte[0] === 0x16 ? secure : plain).emit("connection", socket);
        });
      });
  const connections = new Set<NetSocket>();
  server.on("connection", (socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: websocket.maxPayload,
  });
  const alive = new WeakSet<WebSocket>();
  const upgrade = async (
    message: IncomingMessage,
    stream: Duplex,
    head: Buffer
  ) => {
    let upgraded = false;
    stream.on("error", constVoid);
    if (insecure(message)) return void stream.destroy();
    try {
      const result = await fetch(toRequest(message), (data) => {
        upgraded = true;
        if (isRawUpgrade(data)) {
          if (stream instanceof NetSocket)
            data.rawUpgrade(message, stream, head);
          else stream.destroy();
          return true;
        }
        sockets.handleUpgrade(message, stream, head, (raw) => {
          alive.add(raw);
          raw.on("pong", () => alive.add(raw));
          raw.on("error", constVoid);
          if (isSocketHandler(data)) return data(raw, message);
          const socket = Object.assign(raw, { data });
          socket.on("message", (value, binary) =>
            websocket.message(
              socket,
              binary || !Buffer.isBuffer(value) ? null : value.toString()
            )
          );
          socket.on("close", () => websocket.close(socket));
          websocket.open(socket);
        });
        return true;
      });
      if (upgraded) return;
      const status = result?.status ?? 404;
      const body = result
        ? Buffer.from(await result.arrayBuffer())
        : Buffer.alloc(0);
      const headers = [...(result?.headers ?? [])]
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join("");
      stream.end(
        Buffer.concat([
          Buffer.from(
            `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\n${headers}Content-Length: ${body.length}\r\nConnection: close\r\n\r\n`
          ),
          body,
        ])
      );
    } catch {
      if (!upgraded) stream.destroy();
    }
  };
  for (const each of [plain, secure])
    each?.on("upgrade", (message, stream, head) => {
      void upgrade(message, stream, head);
    });
  server.listen(port, hostname);
  await once(server, "listening");
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!alive.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, 30_000);
  heartbeat.unref();
  const stop = () => {
    const closed = Promise.withResolvers<void>();
    clearInterval(heartbeat);
    for (const socket of sockets.clients) socket.terminate();
    server.close(() => closed.resolve());
    for (const socket of connections) socket.destroy();
    return closed.promise;
  };
  let stopping: Promise<void> | undefined;
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Couch's server has no port.");
  return {
    port: address.port,
    setAllowHttp: (enabled, current) => {
      allowHttp = enabled;
      const serving = current && responses.get(current)?.socket;
      if (tls && !enabled)
        for (const socket of plaintext)
          if (!loopbackPeer(socket.remoteAddress ?? "")) {
            if (current && socket === serving)
              afterResponse(current, () => socket.destroy());
            else socket.destroy();
          }
    },
    stop: () => (stopping ??= stop()),
  };
}
