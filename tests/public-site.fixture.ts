import http from "node:http";
import net, { type AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import tls from "node:tls";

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
    const original = module.connect as (...args: unknown[]) => net.Socket;
    t.mock.method(
      module,
      "connect",
      (options: { host?: string }, ...rest: unknown[]) => {
        if (options.host !== hostname)
          return original.call(module, options, ...rest);
        const socket = new net.Socket();
        const connect = () =>
          socket.connect(
            (server.address() as AddressInfo).port,
            "127.0.0.1",
            () => {
              if (secure) socket.emit("secureConnect");
            }
          );
        if (server.listening) connect();
        else server.once("listening", connect);
        return socket;
      }
    );
  }
}
