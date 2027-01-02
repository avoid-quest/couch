import http from "node:http";
import net from "node:net";
import type { TestContext } from "node:test";
import tls from "node:tls";

import { portOf } from "./values.fixture";

export function publicSite(
  t: TestContext,
  hostname: string,
  handler: http.RequestListener
) {
  const server = http.createServer((request, response) => {
    response.shouldKeepAlive = false;
    handler(request, response);
  });
  server.listen(0, "127.0.0.1");
  t.after(() => {
    const { promise, resolve } = Promise.withResolvers<void>();
    server.closeAllConnections();
    server.close(() => resolve());
    return promise;
  });
  for (const [module, secure] of [
    [net, false],
    [tls, true],
  ] as const) {
    const original = module.connect;
    t.mock.method(
      module,
      "connect",
      (options: { host?: string }, ...rest: unknown[]) => {
        if (options.host !== hostname) {
          const other: unknown = Reflect.apply(original, module, [
            options,
            ...rest,
          ]);
          return other;
        }
        const socket = new net.Socket();
        const connect = () =>
          socket.connect(portOf(server), "127.0.0.1", () => {
            if (secure) socket.emit("secureConnect");
          });
        if (server.listening) connect();
        else server.once("listening", connect);
        return socket;
      }
    );
  }
}
