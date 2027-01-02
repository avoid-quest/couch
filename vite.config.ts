import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  openDawAssetsPlugin,
  openDawManualChunks,
} from "@avoid.quest/media/opendaw/vite";
import { lateParts } from "@avoid.quest/ui/vite";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

import { version } from "./package.json" with { type: "json" };
import { sentryDefines, uploadSourceMaps } from "./scripts/sentry.ts";
import { isolationHeaders } from "./src/server/frontend.ts";
import { frontendPaths } from "./src/shared/page-paths.ts";

export const devIsolationHeaders = {
  ...isolationHeaders,
  "Cross-Origin-Resource-Policy": "same-origin",
};

const buildInfo = (() => {
  try {
    return readFileSync("build/build-info.json", "utf8");
  } catch {
    return JSON.stringify({
      version: "0.0.0-dev",
      revision: null,
      dataFormat: 1,
      packaged: false,
    });
  }
})();
const font =
  "node_modules/@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2";
const capturePage = fileURLToPath(
  new URL("./src/client/capture-audio.html", import.meta.url)
);
const homePage = fileURLToPath(
  new URL("./src/client/sections/home/HomePage.tsx", import.meta.url)
);
const modulesOf = (page: string) => {
  let found: Set<string> | undefined;
  return (graph: {
    getModuleInfo: (id: string) => { importedIds: string[] } | null;
  }) => {
    if (found) return found;
    found = new Set([page]);
    for (const id of found)
      for (const next of graph.getModuleInfo(id)?.importedIds ?? [])
        found.add(next);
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
const leaveOutCmdkDialog = {
  name: "couch-leave-out-cmdk-dialog",
  transform: {
    filter: { id: /\/cmdk\/dist\/index\.mjs$/u },
    handler: (code) =>
      code.replaceAll(
        /\b(?:Object\.assign|t\.forwardRef)\(/gu,
        "/* @__PURE__ */ $&"
      ),
  },
} satisfies Plugin;
export default defineConfig(({ command }) => ({
  clearScreen: false,
  root: "src/client",
  base: "/",
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src/client", import.meta.url)) },
  },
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
    lateParts(),
    devIsolation,
    openDawAssetsPlugin(),
    {
      name: "couch-font-preload",
      apply: "serve",
      transformIndexHtml: {
        order: "pre",
        handler: (html) =>
          html.replace(`../../${font}`, `/@fs${realpathSync(font)}`),
      },
    },
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null,
      includeAssets: [
        "icons/pwa-192.png",
        "icons/pwa-512.png",
        "icons/pwa-maskable-512.png",
      ],
      manifest: {
        name: "Couch",
        short_name: "Couch",
        description: "A media player everyone shares",
        theme_color: "#080807",
        background_color: "#080807",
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
          (path) =>
            new RegExp(
              `^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\?.*)?$`,
              "u"
            )
        ),
        navigateFallbackDenylist: [/^\/api(?:\/|$)/u],
        globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
        globIgnores: [
          "opendaw/**",
          "assets/@opendaw/**",
          "assets/vendor-opendaw-studio-*",
          "assets/vendor-audio-*",
          "assets/runtime-*",
          "assets/opendaw-*",
          "assets/*opendaw*",
          "assets/pitch-shifter-*",
          "assets/{renderer,insert-switch,station,mixer,open,pcm-queue,hls,mpegts,libopus-decoder}-*",
          "assets/{sendspin,client-identity,dist}-*",
          "assets/live-{player,feed,buffer,worklet,pcm,video}-*",
          "assets/live-????????.js",
          "assets/sentry-*",
          "client/**",
        ],
      },
    }),
  ],
  define: {
    ...sentryDefines(
      "client",
      command === "serve" ? "development" : "production"
    ),
    COUCH_BUILD_INFO:
      command === "serve"
        ? JSON.stringify({
            version,
            revision: null,
            dataFormat: 1,
            packaged: false,
          })
        : buildInfo,
    COUCH_TV_OVERRIDE: JSON.stringify(
      command === "serve" || process.env.COUCH_TV_OVERRIDE === "1"
    ),
  },
  server: {
    port: 1420,
    strictPort: true,
    headers: devIsolationHeaders,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.COUCH_PORT ?? 4100}`,
        ws: true,
        changeOrigin: true,
        headers: {
          origin: `http://127.0.0.1:${process.env.COUCH_PORT ?? 4100}`,
        },
        bypass: (request) =>
          /\.(?:ts|tsx|js|jsx|css|png|svg|woff2?)(?:\?|$)/u.test(
            request.url ?? ""
          )
            ? request.url
            : undefined,
      },
    },
  },
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    rolldownOptions: {
      treeshake: {
        moduleSideEffects: [
          { test: /@sendspin\/sendspin-js/u, sideEffects: false },
        ],
      },
      input: {
        main: "src/client/index.html",
        capture: "src/client/capture-audio.html",
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "preload-helper", test: /preload-helper/u, priority: 2 },
            { name: (id) => openDawManualChunks(id) ?? null, priority: 1 },
            {
              name: (id, graph) =>
                /\/client\/(?:index\.html|main\.tsx)$/u.test(id) ||
                captureModules(graph).has(id)
                  ? null
                  : "app",
              tags: ["$initial"],
              includeDependenciesRecursively: false,
            },
            {
              name: (id, graph) =>
                homeModules(graph).has(id) && !captureModules(graph).has(id)
                  ? "home"
                  : null,
              test: /\/src\/client\//u,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
}));
