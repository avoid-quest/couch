import http from "node:http";
import net, { type AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import tls from "node:tls";

/** Serves one public hostname from a local site: Core's connections to it reach `handler`, not the network. */
export function publicSite(t: TestContext, hostname: string, handler: http.RequestListener) {
  const server = http.createServer((request, response) => {
    // One answer per connection, so no pooled socket outlives the test.
    response.shouldKeepAlive = false;
    handler(request, response);
  });
  server.listen(0, "127.0.0.1");
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  for (const [module, secure] of [
    [net, false],
    [tls, true],
  ] as const) {
    const original = module.connect as (...args: unknown[]) => net.Socket;
    t.mock.method(module, "connect", (options: { host?: string }, ...rest: unknown[]) => {
      if (options.host !== hostname) return original.call(module, options, ...rest);
      const socket = new net.Socket();
      const connect = () =>
        socket.connect((server.address() as AddressInfo).port, "127.0.0.1", () => {
          if (secure) socket.emit("secureConnect");
        });
      if (server.listening) connect();
      else server.once("listening", connect);
      return socket;
    });
  }
}
