import { expect, test } from "bun:test";
import { createServer } from "vite";

// Vite's own `server.headers` don't reach files a plugin's middleware answers first, as openDAW's does.
test("the dev server serves openDAW's worklets and workers typed and cross-origin isolated", async () => {
  const server = await createServer({
    configFile: "vite.config.ts",
    logLevel: "silent",
    server: { port: 0, strictPort: false, hmr: false, ws: false },
  });
  try {
    await server.listen();
    const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
    expect(origin).toBeDefined();
    for (const path of ["/opendaw/processors.js", "/opendaw/wasm-offline-worker.js", "/"]) {
      const response = await fetch(`${origin}${path}`);
      await response.arrayBuffer();
      expect(response.status, path).toBe(200);
      if (path !== "/")
        expect(response.headers.get("Content-Type"), path).toBe("application/javascript");
      expect(response.headers.get("Cross-Origin-Opener-Policy"), path).toBe("same-origin");
      expect(response.headers.get("Cross-Origin-Embedder-Policy"), path).toBe("credentialless");
      expect(response.headers.get("Cross-Origin-Resource-Policy"), path).toBe("same-origin");
    }
  } finally {
    await server.close();
  }
}, 30_000);
