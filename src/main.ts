import { chmod, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { logger } from "@sentry/node";
import { SecureRandom } from "effect/crypto";

import { linuxBluetooth } from "./server/bluetooth-linux";
import { buildInfo } from "./server/build-info";
import { createNativeDisplay } from "./server/display-native";
import { createHelperUpdates } from "./server/helper-updates";
import { startHelpers } from "./server/helpers";
import { createHub } from "./server/hub";
import { liveTurnFromEnvironment } from "./server/live-ice";
import { runtime } from "./server/runtime";
import { setCoreReporting } from "./server/sentry";
import { createNativeTvMode } from "./server/tv-mode-native";
import { createNativeUpdates } from "./server/updates-native";
import type { AppMessage, CoreMessage } from "./shared/protocol";

if (process.argv.includes("--version")) {
  process.stdout.write(`${JSON.stringify(buildInfo)}\n`);
  process.exit(0);
}

type ParentPort = {
  postMessage(message: CoreMessage): void;
  on(event: "message", listener: (event: { data: AppMessage }) => void): void;
};
const host: { pid: number; parentPort?: ParentPort } = process;
const app = host.parentPort;
const native = !!app;
setCoreReporting(native && process.env.COUCH_ERROR_REPORTING === "1");
const allowLanHttp = process.env.COUCH_ALLOW_HTTP === "1";
const adminRecoveryCode = process.env.COUCH_ADMIN_RECOVERY_CODE;
delete process.env.COUCH_ADMIN_RECOVERY_CODE;
const liveTurn = liveTurnFromEnvironment(process.env);
delete process.env.COUCH_LIVE_TURN_CREDENTIAL;
if (native && !process.env.COUCH_HOST_TOKEN)
  throw new Error("The Couch app must supply its private token");
const dataDir = process.env.COUCH_DATA_DIR ?? ".data";

const bluetooth =
  native && process.platform === "linux" ? linuxBluetooth() : undefined;
const nativeDisplay = createNativeDisplay(
  app &&
    ((requestId, action) =>
      app.postMessage({ type: "display", requestId, action }))
);
const nativeUpdates = createNativeUpdates(
  app &&
    ((requestId, action) =>
      app.postMessage({ type: "updates", requestId, action }))
);
const nativeTvMode = createNativeTvMode(
  app &&
    ((requestId, enabled) =>
      app.postMessage({ type: "tvMode", requestId, enabled }))
);
await mkdir(dataDir, { recursive: true, mode: 0o700 });
if (process.geteuid) {
  const { uid } = await stat(dataDir);
  if (uid === process.geteuid()) await chmod(dataDir, 0o700);
}
startHelpers(join(dataDir, "helpers"));
const helperUpdates = createHelperUpdates(join(dataDir, "helpers"));
const hub = await createHub({
  managedLan: native || allowLanHttp,
  allowLanHttp,
  onAddresses: (urls) => app?.postMessage({ type: "addresses", urls }),
  remoteControlEnabled: !native,
  native,
  helperUpdates,
  nativeDisplay: (action) => nativeDisplay.request(action),
  ...(native
    ? {
        nativeUpdates: (action) => nativeUpdates.request(action),
        nativeTvMode: (enabled) => nativeTvMode.request(enabled),
      }
    : {}),
  ...(bluetooth
    ? { nativeBluetooth: (action) => bluetooth.request(action) }
    : {}),
  hostname: process.env.COUCH_HOST ?? "0.0.0.0",
  port: Number(process.env.COUCH_PORT ?? 4100),
  databasePath: join(dataDir, "couch.sqlite"),
  adminRecoveryCode,
  liveTurn,
  relayExecutable:
    process.env.COUCH_RELAY_PATH ??
    join(
      import.meta.dirname,
      "live-relay",
      process.platform === "win32" ? "couch-relay.exe" : "couch-relay"
    ),
  airplayExecutable:
    process.env.COUCH_AIRPLAY_PATH ??
    join(import.meta.dirname, "airplay", "uxplay"),
  hostToken: process.env.COUCH_HOST_TOKEN ?? SecureRandom.uuidV4Unsafe(),
  advertisedUrls: process.env.COUCH_ADVERTISE_URLS?.split(",")
    .map((value) => value.trim())
    .filter(Boolean),
});

logger.info("Couch Core ready");
if (app)
  app.postMessage({
    type: "ready",
    origin: hub.origin,
    urls: hub.urls,
    pairingCode: hub.pairingCode,
  });
else {
  process.stderr.write(
    `Couch: ${hub.urls.join(" · ")}\nPairing code: ${hub.pairingCode}\n`
  );
}

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  nativeDisplay.close();
  nativeUpdates.close();
  nativeTvMode.close();
  bluetooth?.close();
  try {
    await hub.close();
  } finally {
    await runtime.dispose();
    process.exit(0);
  }
}
process.on("SIGINT", () => void close());
process.on("SIGTERM", () => void close());
app?.on("message", ({ data }) => {
  if (data.type === "display") nativeDisplay.receive(data);
  else if (data.type === "updates") nativeUpdates.receive(data);
  else if (data.type === "tvMode") nativeTvMode.receive(data);
  else if (data.type === "errorReporting") setCoreReporting(data.enabled);
  else if (data.type === "renamed") hub.renamed();
  else if (data.type === "shutdown") void close();
});
