import type {
  LookupAddress,
  LookupAllOptions,
  LookupOneOptions,
  LookupOptions,
} from "node:dns";
import type { lookup } from "node:dns/promises";
import { once } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { connect, Socket, type AddressInfo, type Server } from "node:net";
import { promisify } from "node:util";

import type {
  Progress,
  SessionUpdateMetadata,
} from "@sonn-audio/node-sendspin";
import type { RawData } from "ws";

import { present } from "./page.fixture";

export { present, standIn, type Parts } from "./page.fixture";

export const wrongly = (
  run: (...given: never[]) => unknown,
  ...given: unknown[]
): unknown => Reflect.apply(run, undefined, given);

export function replaced(on: object, name: string, value: unknown) {
  const before = Object.getOwnPropertyDescriptor(on, name);
  Object.defineProperty(on, name, {
    configurable: true,
    writable: true,
    value,
  });
  return {
    [Symbol.dispose]: () => {
      if (before) Object.defineProperty(on, name, before);
      else Reflect.deleteProperty(on, name);
    },
  };
}

export const nothing = () => {};

export const never = <Value>() => Promise.withResolvers<Value>().promise;

export async function closed(server: {
  close: (done: (error?: Error) => void) => unknown;
  listening?: boolean;
}) {
  if (server.listening === false) return;
  const close = promisify(
    (done: (error?: Error) => void) => void server.close(done)
  );
  await close();
}

export const onUpgrade = (
  server: Server,
  take: (request: IncomingMessage, socket: Socket, head: Buffer) => void
) =>
  server.on("upgrade", (request: IncomingMessage, socket, head: Buffer) => {
    if (!(socket instanceof Socket)) throw new Error("This is no socket.");
    take(request, socket, head);
  });

export async function listening(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
}

export function portOf(server: { address: () => AddressInfo | string | null }) {
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("This server has no port.");
  return address.port;
}

export async function connects(address: string) {
  const { hostname, port } = new URL(address);
  const socket = connect({ host: hostname, port: Number(port) });
  try {
    await once(socket, "connect");
  } finally {
    socket.destroy();
  }
}

export const storageIn = (kept: Map<string, string>) => ({
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: kept.set.bind(kept),
});

export const urisIn = (playlist: string) =>
  [...playlist.matchAll(/URI="(?<uri>[^"]+)"/gu)].map(({ groups }) =>
    present(groups?.uri)
  );

export const urlOf = (asked: RequestInfo | URL) =>
  asked instanceof Request ? asked.url : asked.toString();

export const fetching = (
  answer: (url: string, init?: RequestInit) => Response | Promise<Response>
): typeof fetch =>
  Object.assign(
    (asked: RequestInfo | URL, init?: RequestInit) =>
      Promise.try(() => answer(urlOf(asked), init)),
    { preconnect() {} }
  );

export function textIn(data: RawData | string) {
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString();
  return Buffer.isBuffer(data) ? data.toString() : Buffer.from(data).toString();
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- JSON has no type: who reads it says what it is, through here.
export function jsonIn<Shape>(text: string): Shape {
  // oxlint-disable-next-line typescript/no-unsafe-return -- JSON has no type, and what a test reads of it, it also compares.
  return JSON.parse(text);
}

export async function bytesOf(event: Promise<unknown[]>) {
  const [bytes] = await event;
  if (!Buffer.isBuffer(bytes)) throw new Error("No bytes came.");
  return bytes;
}

export async function firstOf(event: Promise<unknown[]>) {
  const [first] = await event;
  return first;
}

export async function statusOf<Status>(answer: Promise<{ status: Status }>) {
  const { status } = await answer;
  return status;
}

export async function bodyOf<Shape>(
  answer: Body | Promise<Body>
): Promise<Shape> {
  const response = await answer;
  return jsonIn(await response.text());
}

export async function answerTo(request: ClientRequest) {
  const answered = Promise.withResolvers<IncomingMessage>();
  request.once("response", answered.resolve);
  request.once("error", answered.reject);
  request.end();
  const response = await answered.promise;
  const { statusCode, headers } = response;
  const { localAddress } = response.socket;
  response.resume();
  await once(response, "end");
  return { statusCode, headers, localAddress };
}

export function lookupOf(
  addressesOf: (name: string) => string[]
): typeof lookup {
  function answer(
    name: string,
    options: LookupAllOptions
  ): Promise<LookupAddress[]>;
  function answer(
    name: string,
    options?: LookupOneOptions | number | null
  ): Promise<LookupAddress>;
  function answer(
    name: string,
    options: LookupOptions
  ): Promise<LookupAddress | LookupAddress[]>;
  function answer(name: string, options?: LookupOptions | number | null) {
    const all = addressesOf(name).map((address) => ({ address, family: 4 }));
    const [first] = all;
    if (!first)
      return Promise.reject(
        Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), {
          code: "ENOTFOUND",
        })
      );
    const wantsAll = typeof options === "object" && options?.all;
    return Promise.resolve(wantsAll ? all : first);
  }
  return answer;
}

export function progressOf(
  metadata: SessionUpdateMetadata | undefined
): Progress | undefined {
  const progress = metadata?.progress;
  return typeof progress === "object" && progress ? progress : undefined;
}
