import { readFileSync, realpathSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig, type Plugin } from "vite";
import { fileURLToPath } from "node:url";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { openDawAssetsPlugin, openDawManualChunks } from "@avoid.quest/media/opendaw/vite";
import { lateParts } from "@avoid.quest/ui/vite";
import { sentryDefines, uploadSourceMaps } from "./scripts/sentry.ts";
import { frontendPaths } from "./src/shared/page-paths.ts";
import { isolationHeaders } from "./src/server/frontend.ts";
import { version } from "./package.json" with { type: "json" };

// Development serves every file from Vite's own origin, so each may say same-origin only.
export const devIsolationHeaders = {
  ...isolationHeaders,
  "Cross-Origin-Resource-Policy": "same-origin",
};

// scripts/build.ts writes the release identity before the client build runs;
// a standalone `vite build` falls back to an unsigned identity. Development
// always uses an unsigned identity so old release output cannot block its API.
const buildInfo = (() => {
  try {
    return readFileSync("build/build-info.json", "utf8");
  } catch {
    return JSON.stringify({ version: "0.0.0-dev", revision: null, dataFormat: 1, packaged: false });
  }
})();
// index.html preloads the latin Inter Tight and Mona Sans so the first paint is in them. The build resolves those paths to
// the assets the stylesheet uses; the dev server serves them where the stylesheet asks, under /@fs/.
const fonts = [
  "node_modules/@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2",
  "node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2",
];
// The hidden capture page (capture-audio.html) and all it runs, which stays out of the client's one first file: that page
// must not load Couch, and a file that Couch and it share must not import Couch back.
const capturePage = fileURLToPath(new URL("./src/client/capture-audio.html", import.meta.url));
const homePage = fileURLToPath(new URL("./src/client/sections/home/HomePage.tsx", import.meta.url));
/** A page's file and all that it imports. */
const modulesOf = (page: string) => {
  let found: Set<string> | undefined;
  return (graph: { getModuleInfo: (id: string) => { importedIds: string[] } | null }) => {
    if (found) return found;
    found = new Set([page]);
    for (const id of found)
      for (const next of graph.getModuleInfo(id)?.importedIds ?? []) found.add(next);
    return found;
  };
};
const captureModules = modulesOf(capturePage),
  homeModules = modulesOf(homePage);
const devIsolation = {
  name: "couch-dev-isolation",
  apply: "serve",
  enforce: "pre",
  configureServer(server) {
    server.middlewares.use((_request, response, next) => {
      for (const [name, value] of Object.entries(devIsolationHeaders))
        response.setHeader(name, value);
      next();
    });
  },
} satisfies Plugin;
// cmdk also brings a dialog of Radix's. Couch has its own, and with this the build sees that nothing uses that one.
const leaveOutCmdkDialog = {
  name: "couch-leave-out-cmdk-dialog",
  transform: {
    filter: { id: /\/cmdk\/dist\/index\.mjs$/ },
    handler: (code) =>
      code.replaceAll(/\b(?:Object\.assign|t\.forwardRef)\(/g, "/* @__PURE__ */ $&"),
  },
} satisfies Plugin;
export default defineConfig(({ command }) => ({
  clearScreen: false,
  root: "src/client",
  // Core serves the application at /. Relative asset/worker URLs would
  // instead resolve below a refreshed route.
  base: "/",
  resolve: { alias: { "@": fileURLToPath(new URL("./src/client", import.meta.url)) } },
  plugins: [
    tanstackRouter({
      autoCodeSplitting: true,
      routesDirectory: "./routes",
      generatedRouteTree: "./routeTree.gen.ts",
    }),
    react(),
    leaveOutCmdkDialog,
    command === "build" &&
      uploadSourceMaps &&
      sentryVitePlugin({
        org: process.env.SENTRY_ORG,
        project: "couch-client",
        release: { create: false, finalize: false, inject: false },
        sourcemaps: { delete: true },
        telemetry: false,
      }),
    tailwindcss(),
    // Safari never asks again for a part of the page that failed to load once, such as the player (parts.ts).
    lateParts(),
    // Before openDAW's assets, which its plugin answers ahead of Vite's own headers: the page and the worklets and
    // workers it starts all need the same ones to share memory.
    devIsolation,
    // Serves and emits openDAW's worklets and WASM at /opendaw, where FX's runtime loads them.
    openDawAssetsPlugin(),
    {
      name: "couch-font-preload",
      apply: "serve",
      transformIndexHtml: {
        order: "pre",
        handler: (html) =>
          fonts.reduce(
            (html, font) => html.replace(`../../${font}`, `/@fs${realpathSync(font)}`),
            html,
          ),
      },
    },
    // App-shell precache only (#338): the generated worker precaches the build's
    // static assets and leaves every API and WebSocket request on the network.
    // Registration is manual in the client entry so the app window never
    // registers it.
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null,
      includeAssets: ["icons/pwa-192.png", "icons/pwa-512.png", "icons/pwa-maskable-512.png"],
      manifest: {
        name: "Couch",
        short_name: "Couch",
        description: "A media player everyone shares",
        theme_color: "#000000",
        background_color: "#000000",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          { src: "icons/pwa-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/pwa-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icons/pwa-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        sourcemap: false,
        navigateFallback: "/index.html",
        navigateFallbackAllowlist: [...new Set(frontendPaths)].map(
          (path) => new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\?.*)?$`),
        ),
        navigateFallbackDenylist: [/^\/api(?:\/|$)/],
        globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
        // openDAW loads only when FX is on; its worklets and engine stay on the network.
        globIgnores: [
          "opendaw/**",
          "assets/@opendaw/**",
          "assets/vendor-opendaw-studio-*",
          "assets/vendor-audio-*",
          // kit's runtime that starts openDAW, its pitch shifter, and anything else named for openDAW.
          "assets/runtime-*",
          "assets/opendaw-*",
          "assets/*opendaw*",
          "assets/pitch-shifter-*",
          // What only a Device needs that plays, listens or shares (src/client/session/parts.ts): the browser keeps it
          // once it has it.
          "assets/{renderer,insert-switch,station,mixer,open,pcm-queue,hls,mpegts,libopus-decoder}-*",
          "assets/{sendspin,client-identity,dist}-*",
          "assets/live-{player,feed,buffer,worklet,pcm,video}-*",
          "assets/live-????????.js",
          // Only where error reports are on (src/client/error-reporting.ts).
          "assets/sentry-*",
          "client/**",
        ],
      },
    }),
  ],
  define: {
    ...sentryDefines("client", command === "serve" ? "development" : "production"),
    COUCH_BUILD_INFO: JSON.stringify(
      command === "serve"
        ? JSON.stringify({ version, revision: null, dataFormat: 1, packaged: false })
        : buildInfo,
    ),
    // Lets a browser tab opt into the TV presentation (src/client/session/presentation.ts) in development
    // and scratch builds only; a release build leaves the override out.
    COUCH_TV_OVERRIDE: JSON.stringify(command === "serve" || process.env.COUCH_TV_OVERRIDE === "1"),
  },
  // Browser clients are same-origin with Core; the dev proxy supplies that
  // origin so `vite` (and browser-driven loops) pair with `bun run server:dev`.
  server: {
    port: 1420,
    strictPort: true,
    headers: devIsolationHeaders,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.COUCH_PORT ?? 4100}`,
        ws: true,
        changeOrigin: true,
        // The server admits its own advertised origins only; present the
        // proxied loopback requests as the target origin.
        headers: { origin: `http://127.0.0.1:${process.env.COUCH_PORT ?? 4100}` },
        // src/client/api/*.ts modules are served from the same URL prefix as
        // the backend; only forward requests that are not module files.
        bypass: (request) =>
          /\.(ts|tsx|js|jsx|css|png|svg|woff2?)(\?|$)/.test(request.url ?? "")
            ? request.url
            : undefined,
      },
    },
  },
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    rolldownOptions: {
      // The SDK doesn't say that importing it does nothing, so its whole player would come with its keys.
      treeshake: { moduleSideEffects: [{ test: /@sendspin\/sendspin-js/, sideEffects: false }] },
      input: { main: "src/client/index.html", capture: "src/client/capture-audio.html" },
      // Named so the service worker can leave openDAW's lazy chunks out of its precache. Vite's preload
      // helper gets its own chunk first; inside openDAW's it would make every page load openDAW.
      output: {
        codeSplitting: {
          groups: [
            { name: "preload-helper", test: /preload-helper/, priority: 2 },
            { name: (id) => openDawManualChunks(id) ?? null, priority: 1 },
            // What every page starts with, in one file: a phone asks Core for six files at a time, a round trip each.
            // The entries stay out too, so loading it starts nothing.
            {
              name: (id, graph) =>
                /\/client\/(?:index\.html|main\.tsx)$/.test(id) || captureModules(graph).has(id)
                  ? null
                  : "app",
              tags: ["$initial"],
              includeDependenciesRecursively: false,
            },
            // What Home adds to it, in a second one: the other pages show the same rows and tiles.
            {
              name: (id, graph) =>
                homeModules(graph).has(id) && !captureModules(graph).has(id) ? "home" : null,
              test: /\/src\/client\//,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
}));
