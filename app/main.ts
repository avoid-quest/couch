import {
  createHash,
  randomBytes,
  randomUUID,
  X509Certificate,
} from "node:crypto";
import { lookup } from "node:dns/promises";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect as connectTls } from "node:tls";

import { Predicate } from "effect";
import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MenuItem,
  nativeImage,
  nativeTheme,
  net,
  screen,
  session,
  shell,
  utilityProcess,
  type IpcMainInvokeEvent,
  type Rectangle,
  type UtilityProcess,
} from "electron";

import {
  isTrayStatus,
  type AppMode,
  type TrayAction,
} from "../src/shared/app-bridge";
import {
  defaultDeviceSharing,
  isDeviceSharing,
} from "../src/shared/device-sharing";
import type { DisplayAction, DisplayState } from "../src/shared/display";
import { messageOf } from "../src/shared/message-of";
import type { AppMessage, CoreMessage } from "../src/shared/protocol";
import { createCapture } from "./capture";
import { readDeviceName, saveDeviceName } from "./device-name";
import { appDiagnostic, diagnosticHost, logAppError } from "./diagnostics";
import { createLiveAudio } from "./live-audio";
import { createLiveOutput } from "./live-output";
import { startLog } from "./log-file";
import { desktopNavigation, loadCouch } from "./navigation";
import { rendererStatus } from "./renderer-status";
import { flushReports, setDesktopReporting } from "./sentry";
import { createTray } from "./tray";
import { startUpdates } from "./update";

const isMac = process.platform === "darwin";
if (isMac) app.commandLine.appendSwitch("audio-buffer-size", "128");
if (process.platform !== "win32")
  app.commandLine.appendSwitch(
    "enable-features",
    [
      app.commandLine.getSwitchValue("enable-features"),
      ...(isMac ? ["MacCatapCaptureAllDevices"] : []),
      "AudioOutputControllerRequestBeforeRead",
    ]
      .filter(Boolean)
      .join(",")
  );

const manifest: unknown = JSON.parse(
  readFileSync(join(app.getAppPath(), "package.json"), "utf8")
);
if (!Predicate.isObject(manifest) || typeof manifest.identifier !== "string")
  throw new Error("The app's package.json names no identifier.");
const identifier = manifest.identifier,
  appIcon =
    typeof manifest.icon === "string"
      ? manifest.icon
      : "packaging/icons/icon.png";
if (process.platform === "win32") app.setAppUserModelId(identifier);
const base =
  process.platform === "linux"
    ? process.env.XDG_DATA_HOME?.startsWith("/")
      ? process.env.XDG_DATA_HOME
      : join(homedir(), ".local/share")
    : app.getPath("appData");
const dataDir = resolve(
  process.env.COUCH_DATA_DIR ??
    (app.isPackaged ? join(base, identifier) : ".data")
);
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
app.setPath("userData", join(dataDir, "app"));
const primary = app.requestSingleInstanceLock();
const run = randomUUID();
const logPath = join(dataDir, "logs/couch.log");
mkdirSync(dirname(logPath), { recursive: true });
const log = !primary
  ? () => undefined
  : startLog(
      logPath,
      5_000_000,
      (file) =>
        `${new Date().toISOString()} main info: Couch ${app.getVersion()} run ${run} pid ${process.pid} log ${file}\n`
    );
for (const stream of [process.stdout, process.stderr]) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- `write` has several forms, and each call is handed on as it comes.
  const write = stream.write.bind(stream) as (
    chunk: unknown,
    ...rest: unknown[]
  ) => boolean;
  // oxlint-disable-next-line typescript/consistent-type-assertions -- `write` has several forms, and each call is handed on as it comes.
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    log(chunk);
    return write(chunk, ...rest);
  }) as typeof stream.write;
}
const liveOutput =
  process.platform === "linux" ? createLiveOutput(app.commandLine) : undefined;
if (liveOutput) process.env.ELECTRON_PA_APP_NAME = app.getName();
const appliance = process.env.COUCH_TV_PRESENTATION === "1";
const port = Number(process.env.COUCH_PORT ?? 4100);
const localOrigin = `http://localhost:${port}`;
const icons = join(app.getAppPath(), "packaging/icons");

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
};
const readText = (path: string) => {
  try {
    return readFileSync(path, "utf8").trim() || null;
  } catch {
    return null;
  }
};
const write = (path: string, text: string) => {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
};

const reportingPath = join(dataDir, "error-reporting.json");
let errorReporting = readJson(reportingPath) === true;
if (primary) setDesktopReporting(errorReporting);

type Choice = AppMode & { tvPresentation?: boolean };
const modePath = join(dataDir, "operating-mode.json");
let choice: Choice = {
  mode: null,
  address: null,
  targets: [],
  localSetupComplete: false,
  ...(existsSync(join(dataDir, "couch.sqlite")) && { pins: {} }),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Only `save` below writes this file.
  ...(readJson(modePath) as Partial<Choice>),
};
const tv = appliance || choice.tvPresentation === true;
const renderer = !primary
  ? null
  : rendererStatus(
      join(dataDir, "renderer-status.json"),
      { run, version: app.getVersion() },
      () => (choice.mode === "remote" ? "remote" : "local")
    );
const macChrome = process.platform === "darwin" && !tv;
const save = (next: Choice) => {
  next.targets = [
    ...new Set([...next.targets, ...(next.address ? [next.address] : [])]),
  ];
  write(modePath, JSON.stringify(next));
  return (choice = next);
};

let window: BrowserWindow | null = null;
const capture = createCapture(
  () => window?.webContents ?? null,
  () => (choice.mode === "remote" ? choice.address : localOrigin),
  localOrigin
);
const liveAudio = createLiveAudio(
  () => window?.webContents ?? null,
  capture,
  localOrigin,
  () => core?.token,
  process.platform === "darwin"
    ? join(
        app.isPackaged ? process.resourcesPath : import.meta.dirname,
        "live-audio",
        "couch-capture"
      )
    : undefined
);
let tray: ReturnType<typeof createTray> | null = null;
let quitting = false;
let updating = false;
let stopped = false;
let updatePlayback = "unavailable";
const reportPlayback = () => {
  if (appliance)
    write(
      join(dataDir, "update-playback"),
      `${Math.floor(Date.now() / 1000)} ${updatePlayback}\n`
    );
};

let restarting = false;
function setTvPresentation(enabled: unknown) {
  if (choice.mode !== "local")
    throw new Error("Change TV mode on the Couch this computer hosts.");
  if (typeof enabled !== "boolean")
    throw new Error("Choose whether to use TV mode.");
  if (appliance) throw new Error("TV mode is set by this app's launcher.");
  if (restarting || quitting)
    throw new Error("Couch is restarting or closing.");
  if (enabled === tv) return;
  save({ ...choice, tvPresentation: enabled });
  restarting = true;
  setTimeout(() => {
    app.relaunch();
    app.quit();
  }, 250);
}

const displayPath = join(dataDir, "display-output");
let preview: {
  token: string;
  previous: string | null;
  expiresAt: number;
  timer: NodeJS.Timeout;
} | null = null;
let notice: string | null = null;
const currentDisplay = () =>
  window ? String(screen.getDisplayMatching(window.getBounds()).id) : null;
function present(id?: string | null) {
  if (!window) return;
  const displays = screen.getAllDisplays();
  const target =
    displays.find((monitor) => String(monitor.id) === id) ??
    displays.find((monitor) => String(monitor.id) === readText(displayPath)) ??
    displays.find((monitor) => !monitor.internal) ??
    screen.getPrimaryDisplay();
  window.setFullScreen(false);
  window.setBounds(target.bounds);
  window.setFullScreen(true);
}
// oxlint-disable-next-line require-await -- Whoever asks gets each error as a refusal.
async function display(action: DisplayAction): Promise<DisplayState> {
  if (!tv || !window) throw new Error("Only in Couch's TV presentation.");
  if (action.op === "preview") {
    if (preview) throw new Error("Finish the current display preview first.");
    if (
      !screen
        .getAllDisplays()
        .some((monitor) => String(monitor.id) === action.output)
    )
      throw new Error("That screen is disconnected or disabled.");
    const previous = currentDisplay();
    preview = {
      token: randomUUID(),
      previous,
      expiresAt: Date.now() + 20_000,
      timer: setTimeout(() => {
        preview = null;
        notice = "Preview ended. Restored the previous screen.";
        present(previous);
      }, 20_000),
    };
    notice = null;
    present(action.output);
  } else if (action.op !== "read") {
    if (preview?.token !== action.token)
      throw new Error("This preview has ended. Choose a screen to try again.");
    clearTimeout(preview.timer);
    if (action.op === "confirm") {
      const shown = currentDisplay();
      if (!shown) throw new Error("Couch has no window on any screen.");
      write(displayPath, shown);
    } else present(preview.previous);
    notice = action.op === "cancel" ? "Restored the previous screen." : null;
    preview = null;
  }
  return {
    outputs: screen.getAllDisplays().map((monitor, index) => ({
      id: String(monitor.id),
      name: monitor.label || `Screen ${index + 1}`,
      connected: true,
      width: Math.round(monitor.size.width * monitor.scaleFactor),
      height: Math.round(monitor.size.height * monitor.scaleFactor),
      x: monitor.bounds.x,
      y: monitor.bounds.y,
      refresh: monitor.displayFrequency
        ? Math.round(monitor.displayFrequency)
        : null,
    })),
    saved: readText(displayPath),
    current: currentDisplay(),
    notice,
    preview: preview && { token: preview.token, expiresAt: preview.expiresAt },
  };
}

type Ready = Extract<CoreMessage, { type: "ready" }>;
let core: {
  child: UtilityProcess;
  token: string;
  ready: Promise<Ready>;
  stopping: boolean;
} | null = null;
let urls: string[] = [];

function startCore() {
  if (core) return core.ready;
  const token = randomBytes(32).toString("hex");
  const child = utilityProcess.fork(join(import.meta.dirname, "core.mjs"), [], {
    serviceName: "Couch Core",
    stdio: "pipe",
    env: {
      ...process.env,
      COUCH_ERROR_REPORTING: errorReporting ? "1" : "0",
      COUCH_RELAY_PATH: join(
        app.isPackaged ? process.resourcesPath : import.meta.dirname,
        "live-relay",
        process.platform === "win32" ? "couch-relay.exe" : "couch-relay"
      ),
      COUCH_AIRPLAY_PATH: join(
        app.isPackaged ? process.resourcesPath : import.meta.dirname,
        "airplay",
        "uxplay"
      ),
      COUCH_HOST_TOKEN: token,
      UV_THREADPOOL_SIZE: "8",
      COUCH_DATA_DIR: dataDir,
      COUCH_PORT: String(port),
      COUCH_TV_PRESENTATION: tv ? "1" : "0",
      COUCH_TV_APPLIANCE: appliance ? "1" : "0",
    },
  });
  child.stdout?.pipe(process.stdout, { end: false });
  child.stderr?.pipe(process.stderr, { end: false });
  const current = {
    child,
    token,
    stopping: false,
    // oxlint-disable-next-line promise/avoid-new -- It comes later, and something else waits for it.
    ready: new Promise<Ready>((done, reject) => {
      child.on("message", (message: CoreMessage) => {
        if (message.type === "ready") {
          urls = message.urls;
          done(message);
        } else if (message.type === "addresses") {
          urls = message.urls;
          window?.webContents.send("couch:addresses", urls);
        } else if (message.type === "display")
          void display(message.action).then(
            (state) =>
              child.postMessage({
                type: "display",
                requestId: message.requestId,
                state,
              } satisfies AppMessage),
            (reason: unknown) =>
              child.postMessage({
                type: "display",
                requestId: message.requestId,
                error: messageOf(reason),
              } satisfies AppMessage)
          );
        else if (message.type === "updates")
          void updates.action(message.action, 250).then(
            (state) =>
              child.postMessage({
                type: "updates",
                requestId: message.requestId,
                state,
              } satisfies AppMessage),
            (reason: unknown) =>
              child.postMessage({
                type: "updates",
                requestId: message.requestId,
                error: messageOf(reason),
              } satisfies AppMessage)
          );
        else if (message.type === "tvMode") {
          try {
            setTvPresentation(message.enabled);
            child.postMessage({
              type: "tvMode",
              requestId: message.requestId,
            } satisfies AppMessage);
          } catch (error) {
            child.postMessage({
              type: "tvMode",
              requestId: message.requestId,
              error: messageOf(error),
            } satisfies AppMessage);
          }
        }
      });
      child.once("exit", (code) => {
        reject(new Error(`Couch stopped with code ${code}.`));
        if (core === current) core = null;
        if (current.stopping || quitting) return;
        logAppError("main", `Couch Core exited with code ${code}`);
        void flushReports().finally(() => {
          if (!tv)
            dialog.showErrorBox(
              "Couch stopped",
              `Couch stopped unexpectedly (code ${code}). Open Couch again.`
            );
          app.exit(1);
        });
      });
    }),
  };
  core = current;
  return current.ready;
}

async function stopCore() {
  const current = core;
  if (!current) return;
  current.stopping = true;
  // oxlint-disable-next-line promise/avoid-new -- It comes later, and something else waits for it.
  const exited = new Promise((done) => current.child.once("exit", done));
  current.child.postMessage({ type: "shutdown" } satisfies AppMessage);
  await Promise.race([exited, sleep(10_000)]);
  current.child.kill();
}

async function interruption() {
  if (!core) return null;
  const response = await fetch(`http://127.0.0.1:${port}/api/connection`, {
    signal: AbortSignal.timeout(3_000),
  });
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The Core that answers here comes with this app.
  const details = (await response.json()) as {
    player: string;
    remoteControlEnabled: boolean;
  };
  const playing = ![
    "idle",
    "stopped",
    "ended",
    "error",
    "unavailable",
  ].includes(details.player);
  return playing && details.remoteControlEnabled
    ? "playback,sharing"
    : playing
      ? "playback"
      : details.remoteControlEnabled
        ? "sharing"
        : null;
}

const lan = (ip: string) =>
  /^(?:10\.|127\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(
    ip.replace(/^::ffff:/iu, "")
  ) || /^(?:::1$|f[cd]|fe[89ab])/iu.test(ip);
async function lanOrigin(input: unknown) {
  const text = typeof input === "string" ? input.trim() : "";
  let url: URL;
  try {
    url = new URL(text.includes("://") ? text : `http://${text}`);
  } catch {
    throw new Error("Enter the address that Couch shows.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("Enter only the address that Couch shows.");
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  const addresses = isIP(host)
    ? [host]
    : await Promise.race([
        lookup(host, { all: true }).then((found) =>
          found.map((entry) => entry.address)
        ),
        sleep(4_000).then(() => null),
      ]).catch(() => {
        throw new Error(
          "Can't find that address. Check the current address on that Couch."
        );
      });
  if (!addresses)
    throw new Error("That Couch didn't answer. Check the address.");
  if (!addresses.length || !addresses.every(lan))
    throw new Error("The app joins only a Couch on your own network.");
  return url.origin;
}

const spki = (certificate: X509Certificate) =>
  createHash("sha256")
    .update(certificate.publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
function served(origin: string) {
  const { hostname, port: servedPort } = new URL(origin);
  const host = hostname.replace(/^\[|\]$/gu, "");
  // oxlint-disable-next-line promise/avoid-new -- An error while it is set up has to refuse it as well.
  return new Promise<string>((done, reject) => {
    const socket = connectTls(
      {
        host,
        port: Number(servedPort || 443),
        ...(isIP(host) ? {} : { servername: host }),
        rejectUnauthorized: false,
        timeout: 4_000,
      },
      () => {
        const certificate = socket.getPeerX509Certificate();
        if (!certificate)
          return socket.destroy(new Error("That Couch showed no certificate."));
        done(spki(certificate));
        socket.end();
      }
    );
    socket
      .once("error", reject)
      .once("timeout", () =>
        socket.destroy(
          new Error("That Couch didn't answer. Check the address.")
        )
      );
  });
}
async function trust(address: string, again: boolean) {
  let origin = address;
  if (address.startsWith("http:")) {
    const response = await fetch(address, {
      redirect: "manual",
      signal: AbortSignal.timeout(4_000),
    });
    const location = response.headers.get("location");
    origin = new URL(
      location?.startsWith("https://")
        ? location
        : address.replace(/^http:/u, "https:")
    ).origin;
  }
  const { hostname } = new URL(origin);
  const known = again ? undefined : choice.pins?.[hostname];
  const pin = known ? known : await served(origin);
  if (origin !== address || pin !== choice.pins?.[hostname])
    save({
      ...choice,
      address: choice.address === address ? origin : choice.address,
      targets: choice.targets.map((target) =>
        target === address ? origin : target
      ),
      pins: { ...choice.pins, [hostname]: pin },
    });
  return origin;
}

function show() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function load(newConnection = false) {
  if (!window) return;
  if (choice.mode !== "remote") {
    if (!(await startCore().catch(() => null))) return;
    await loadCouch(window, `${localOrigin}/`, newConnection).catch(
      (error: unknown) =>
        logAppError("main", `Couldn't load Couch: ${messageOf(error)}`)
    );
    return;
  }
  await stopCore();
  let { address } = choice;
  if (address === null) throw new Error("No other Couch's address is saved.");
  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- The next try follows only when this one failed.
      await loadCouch(
        window,
        // oxlint-disable-next-line no-await-in-loop -- The next try follows only when this one failed.
        (address = await trust(address, false)),
        newConnection
      );
      return;
    } catch (error) {
      if (!window || choice.address !== address || choice.mode !== "remote")
        return;
      renderer?.unreachable();
      // oxlint-disable-next-line no-console -- The app's log is what it prints, and that goes to couch.log.
      console.error(
        appDiagnostic(
          "main",
          "error",
          `Couldn't reach Couch host=${diagnosticHost(address)}: ${messageOf(error)}`
        )
      );
      const reachable = new AbortController();
      let answered = false;
      // oxlint-disable-next-line no-loop-func -- `answered` belongs to this try alone.
      void (async () => {
        while (!answered) {
          // oxlint-disable-next-line no-await-in-loop -- It looks again only once some time has passed.
          await sleep(5_000);
          if (
            !answered &&
            // oxlint-disable-next-line no-await-in-loop -- It looks again only once some time has passed.
            (await trust(address, false)
              .then((origin) =>
                net.fetch(new URL("/api/connection", origin).href, {
                  signal: AbortSignal.timeout(3_000),
                })
              )
              .then(
                (response) => response.ok,
                () => false
              ))
          )
            return reachable.abort();
        }
      })();
      show();
      // oxlint-disable-next-line no-await-in-loop -- The next try follows what the person chooses.
      const { response } = await dialog.showMessageBox(window, {
        type: "warning",
        message: `Can't reach ${new URL(address).host}`,
        detail: `${messageOf(error)}\nCouch keeps trying.`,
        buttons: ["Try again", "Change address", "Use this computer"],
        defaultId: 0,
        cancelId: 0,
        signal: reachable.signal,
      });
      answered = true;
      if (response === 1) {
        save({ ...choice, mode: null });
        return load(true);
      }
      if (response === 2) {
        save({ ...choice, mode: "local" });
        return load(true);
      }
    }
  }
}

const statePath = join(dataDir, "window-state.json");
type WindowState = { main?: Rectangle & { maximized?: boolean } };
// oxlint-disable-next-line typescript/consistent-type-assertions -- Only `saveBounds` below writes this file.
const windowState = () => readJson(statePath) as WindowState;
function savedBounds(): Rectangle | undefined {
  const saved = windowState().main;
  if (!saved?.width || !saved.height) return;
  for (const monitor of screen.getAllDisplays()) {
    const scaled = (value: number) => Math.round(value / monitor.scaleFactor);
    const x = scaled(saved.x),
      y = scaled(saved.y),
      width = scaled(saved.width),
      height = scaled(saved.height);
    const { bounds } = monitor;
    if (
      x >= bounds.x &&
      x < bounds.x + bounds.width &&
      y >= bounds.y &&
      y < bounds.y + bounds.height
    )
      return { x, y, width, height };
  }
}
function saveBounds() {
  if (!window || tv) return;
  const bounds = window.getNormalBounds();
  const scale = screen.getDisplayMatching(bounds).scaleFactor;
  write(
    statePath,
    JSON.stringify({
      main: {
        ...Object.fromEntries(
          Object.entries(bounds).map(([key, value]) => [
            key,
            Math.round(value * scale),
          ])
        ),
        maximized: window.isMaximized(),
      },
    })
  );
}

const interfaceSizePath = join(dataDir, "desktop-interface-size");
const interfaceSizes = [1, 1.15, 1.3];
const interfaceSize = () =>
  interfaceSizes.find(
    (value) => value === Number(readText(interfaceSizePath))
  ) ?? 1;
const controlsPosition = () => ({
  x: 16,
  y: Math.round(28 * interfaceSize() - 7),
});
const titleBarOverlay = { color: "#01000000", symbolColor: "#ffffff" };

function createWindow() {
  window = new BrowserWindow({
    ...(tv
      ? { fullscreen: true, frame: false }
      : { width: 1280, height: 800, ...savedBounds() }),
    ...(tv
      ? {}
      : {
          titleBarStyle: "hidden",
          ...(macChrome
            ? { trafficLightPosition: controlsPosition() }
            : { titleBarOverlay }),
        }),
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: app.getName(),
    backgroundColor: "#000000",
    autoHideMenuBar: true,
    ...(process.platform !== "darwin"
      ? {
          icon: join(
            app.getAppPath(),
            process.platform === "win32"
              ? appIcon.replace(/\.png$/u, ".ico")
              : appIcon
          ),
        }
      : {}),
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      autoplayPolicy: "no-user-gesture-required",
      backgroundThrottling: false,
      additionalArguments: [
        ...(tv ? ["--couch-tv-presentation"] : []),
        ...(capture.systemAudio() ? ["--couch-system-audio"] : []),
        ...(liveOutput ? ["--couch-live-output"] : []),
      ],
    },
  });
  if (!tv && windowState().main?.maximized) window.maximize();
  if (tv) present();
  window.once("ready-to-show", show);
  window.on("leave-full-screen", () => {
    if (tv) window?.setFullScreen(true);
  });
  if (!tv) {
    const fullScreen = () =>
      window?.webContents.send("couch:full-screen", window.isFullScreen());
    window.on("enter-full-screen", fullScreen);
    window.on("leave-full-screen", () => {
      pageFullScreen = false;
      fullScreen();
    });
    window.webContents.on("dom-ready", fullScreen);
  }
  window.on("close", (event) => {
    saveBounds();
    if (quitting || updating || tv) return;
    event.preventDefault();
    void liveAudio.stop();
    void capture.prepare(null).catch(() => undefined);
    window?.webContents.send("couch:window-closed");
    if (process.platform === "linux") window?.minimize();
    else window?.hide();
  });
  window.on("closed", () => {
    window = null;
  });
  const contents = window.webContents;
  renderer?.watch(contents);
  contents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (!mainFrame || inPlace) return;
    if (pageFullScreen) {
      pageFullScreen = false;
      window?.setFullScreen(false);
    }
    capture.clear();
    tray?.show(null);
    updatePlayback = "loading";
  });
  contents.on("console-message", (details) => {
    if (details.level === "error" && details.frame === contents.mainFrame) {
      logAppError(
        "renderer",
        `host=${diagnosticHost(contents.mainFrame.url)}: ${details.message}`
      );
    }
  });
  let gone: number[] = [];
  contents.on("render-process-gone", (_event, { reason }) => {
    updatePlayback = "unavailable";
    if (
      ["crashed", "oom", "memory-eviction"].includes(reason) ||
      (reason === "killed" && !quitting)
    )
      logAppError("main", `Couch's page stopped: ${reason}`);
    else
      // oxlint-disable-next-line no-console -- The app's log is what it prints, and that goes to couch.log.
      console.error(
        appDiagnostic("main", "error", `Couch's page stopped: ${reason}`)
      );
    gone = [...gone.filter((at) => Date.now() - at < 60_000), Date.now()];
    const died =
      ["crashed", "oom", "abnormal-exit"].includes(reason) ||
      (reason === "killed" && !quitting);
    if (died && gone.length <= 3) void load();
  });
  contents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== new URL(contents.getURL()).origin) {
      event.preventDefault();
      renderer?.cancelled();
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//u.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  void load();
  return window;
}

const isHere = ({ senderFrame }: IpcMainInvokeEvent) => {
  if (!senderFrame) throw new Error("The page that asked is gone.");
  return new URL(senderFrame.url).origin === localOrigin;
};
function handle(
  name: string,
  work: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
) {
  ipcMain.handle(`couch:${name}`, async (event, ...args: unknown[]) => {
    try {
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== event.sender.mainFrame
      )
        throw new Error("Only the Couch window can do this.");
      return { value: await work(event, ...args) };
    } catch (error) {
      return { error: messageOf(error) };
    }
  });
}
handle("mode", () => choice);
let pageFullScreen = false;
handle("full-screen", (_event, enter) => {
  if (tv || !window) throw new Error("Fullscreen is unavailable.");
  if (typeof enter === "boolean") {
    pageFullScreen = enter;
    window.setFullScreen(enter);
  }
  return window.isFullScreen();
});
handle("capture-sources", () => capture.sources());
handle("prepare-capture", (_event, selection) => capture.prepare(selection));
handle("live-audio", (_event, action) => liveAudio.action(action));
handle("native-audio-inputs", () => liveAudio.inputs());
handle("live-output", (event, open) => {
  if (!liveOutput)
    throw new Error("This computer's sound can't be any quicker.");
  const page = event.sender.getOSProcessId();
  return open ? liveOutput.stays(page) : liveOutput.opens(page);
});
handle("capture-access", (_event, kind) => capture.access(kind));
handle("capture-settings", (_event, kind) => capture.openSettings(kind));
handle("device-name", (_event, name) => {
  if (name === undefined) return readDeviceName(join(dataDir, "couch.sqlite"));
  const saved = saveDeviceName(join(dataDir, "couch.sqlite"), name);
  if (core && !core.stopping)
    core.child.postMessage({ type: "renamed" } satisfies AppMessage);
  return saved;
});
handle("error-reporting", (event, enabled) => {
  if (enabled === undefined) return errorReporting;
  if (typeof enabled !== "boolean")
    throw new Error("Choose whether to send error reports.");
  if (enabled && (choice.mode === "remote" || !isHere(event)))
    throw new Error(
      "To turn on error reports, choose This computer under Couch."
    );
  write(reportingPath, JSON.stringify(enabled));
  errorReporting = enabled;
  setDesktopReporting(enabled);
  core?.child.postMessage({
    type: "errorReporting",
    enabled,
  } satisfies AppMessage);
  return enabled;
});
const sharingPath = join(dataDir, "device-sharing.json");
handle("device-sharing", (_event, sharing) => {
  if (sharing === undefined) {
    const saved: unknown = readJson(sharingPath);
    return isDeviceSharing(saved)
      ? saved
      : { ...defaultDeviceSharing, chosen: false };
  }
  if (!isDeviceSharing(sharing))
    throw new Error("Choose which outputs to share.");
  write(sharingPath, JSON.stringify(sharing));
  return sharing;
});
handle("choose", async (event, mode, address, confirm) => {
  if (mode === "remote") {
    const origin = await lanOrigin(address);
    const reason = confirm ? null : await interruption().catch(() => "unknown");
    if (reason) throw new Error(`confirmation-required:${reason}`);
    const secured = await trust(origin, true).catch(() => origin);
    save({ ...choice, mode, address: secured });
  } else if (mode === "local") {
    const here = choice.mode !== "remote" && isHere(event);
    save({ ...choice, mode });
    if (here) return choice;
  } else throw new Error("Choose This computer or another Couch.");
  void load(true);
  return null;
});
handle("forget", async (_event, address) => {
  if (typeof address !== "string") throw new Error("Choose a Couch to forget.");
  const current = choice.address === address;
  const { [new URL(address).hostname]: _pin, ...pins } = choice.pins ?? {};
  save({
    ...choice,
    pins,
    targets: choice.targets.filter((target) => target !== address),
    ...(current
      ? { address: null, mode: choice.mode === "remote" ? null : choice.mode }
      : {}),
  });
  await session.defaultSession
    .clearStorageData({ origin: address, storages: ["localstorage"] })
    .catch(() => undefined);
  if (!current || choice.mode !== null) return choice;
  void load(true);
  return null;
});
handle("complete-local-setup", () => {
  if (choice.mode !== "local") throw new Error("Choose This computer first.");
  return save({ ...choice, localSetupComplete: true });
});
handle("connection", async (event) => {
  if (choice.mode === "remote" || !isHere(event))
    throw new Error("Only this computer's Couch can connect as its host.");
  const ready = await startCore();
  if (!core) throw new Error("Couch stopped while it started.");
  return {
    origin: localOrigin,
    token: core.token,
    pairingCode: ready.pairingCode,
    urls,
  };
});
let updates: ReturnType<typeof startUpdates>;
handle("updates", () => updates.state());
handle("update-action", (_event, action) => updates.action(action, 250));
handle("check-for-updates", () => updates.check());
handle("set-update-channel", (_event, channel) =>
  updates.action({ op: "channel", channel })
);
handle("install-update", (_event, version) =>
  updates.action(
    {
      op: "install",
      version: version === undefined ? updates.state().available : version,
    },
    250
  )
);
handle("show-logs", () => shell.showItemInFolder(logPath));
handle("shell-ready", () => renderer?.acknowledge() ?? false);
handle("tray-status", (_event, status) => {
  if (!isTrayStatus(status)) throw new Error("Invalid tray status.");
  tray?.show(status);
});
handle("quit", () => {
  setImmediate(() => app.quit());
});
handle("update-playback", (_event, status) => {
  if (
    typeof status !== "string" ||
    ![
      "unavailable",
      "idle",
      "loading",
      "playing",
      "paused",
      "ended",
      "error",
    ].includes(status)
  )
    throw new Error("Invalid playback status.");
  if (updatePlayback !== status) {
    updatePlayback = status;
    reportPlayback();
  }
});
handle("interface-size", (_event, size) => {
  if (size === undefined) return interfaceSize();
  const chosen = interfaceSizes.find((value) => value === size);
  if (chosen === undefined)
    throw new Error("Choose a supported interface size.");
  write(interfaceSizePath, String(chosen));
  if (macChrome) window?.setWindowButtonPosition(controlsPosition());
  return chosen;
});

async function quit() {
  if (quitting) return;
  quitting = true;
  await liveAudio.stop();
  saveBounds();
  await stopCore();
  stopped = true;
  app.quit();
}

if (!primary) app.quit();
else {
  app.on("second-instance", show);
  app.on("activate", show);
  autoUpdater.on("before-quit-for-update", () => {
    updating = true;
  });
  app.on("before-quit", (event) => {
    if (!stopped) {
      event.preventDefault();
      void quit();
    }
  });
  void app.whenReady().then(() => {
    nativeTheme.themeSource = "dark";
    const menu =
      process.platform !== "darwin"
        ? tv
          ? null
          : Menu.buildFromTemplate([
              {
                label: "File",
                submenu: [
                  {
                    role: "quit",
                    label: "Quit Couch",
                    accelerator: "Control+Q",
                  },
                ],
              },
              { role: "editMenu" },
            ])
        : Menu.buildFromTemplate([
            {
              role: "appMenu",
              submenu: [
                { role: "about" },
                { label: "Show Couch", click: show },
                { type: "separator" },
                { role: "services" },
                { type: "separator" },
                { role: "hide" },
                { role: "hideOthers" },
                { role: "unhide" },
                { type: "separator" },
                { role: "quit" },
              ],
            },
            { role: "editMenu" },
            { label: "View", submenu: [{ role: "togglefullscreen" }] },
            { role: "windowMenu" },
          ]);
    screen.on("display-added", () => {
      if (tv && !preview) present();
    });
    screen.on("display-removed", () => {
      if (tv && !preview) present();
    });
    capture.install();
    session.defaultSession.setCertificateVerifyProc(
      ({ hostname, certificate }, answer) => {
        const pin = choice.pins?.[hostname];
        answer(
          pin && pin === spki(new X509Certificate(certificate.data)) ? 0 : -3
        );
      }
    );
    const googlevideo = { urls: ["https://*.googlevideo.com/*"] };
    session.defaultSession.webRequest.onBeforeSendHeaders(
      googlevideo,
      ({ requestHeaders }, answer) => {
        const start = /^bytes=(?<start>\d+)-$/u.exec(
          requestHeaders.Range ?? ""
        )?.[1];
        answer({
          requestHeaders:
            start === undefined
              ? requestHeaders
              : {
                  ...requestHeaders,
                  Range: `bytes=${start}-${Number(start) + 10_485_759}`,
                },
        });
      }
    );
    session.defaultSession.webRequest.onHeadersReceived(
      googlevideo,
      ({ responseHeaders = {} }, answer) => {
        const headers = Object.fromEntries(
          Object.entries(responseHeaders).filter(
            // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and another header would go as well
            ([name]) => !/^access-control-allow-origin$/i.test(name)
          )
        );
        answer({
          responseHeaders: { ...headers, "Access-Control-Allow-Origin": ["*"] },
        });
      }
    );
    const first = createWindow();
    if (!tv) menu?.insert(2, new MenuItem(desktopNavigation(first)));
    Menu.setApplicationMenu(menu);
    if (appliance)
      setInterval(() => {
        try {
          reportPlayback();
        } catch (error) {
          logAppError(
            "main",
            `Couldn't report playback for updates: ${messageOf(error)}`
          );
        }
      }, 5_000).unref();
    updates = startUpdates({
      channelPath: join(dataDir, "update-channel"),
      tv: appliance,
      playing: async () => {
        if (["loading", "playing", "paused"].includes(updatePlayback))
          return true;
        const reason = await interruption();
        return !!reason?.includes("playback");
      },
      onState: (state) => {
        window?.webContents.send("couch:updates", state);
        tray?.render();
      },
    });
    if (!tv) {
      const icon =
        process.platform === "darwin"
          ? nativeImage.createFromBuffer(
              readFileSync(join(icons, "tray-template.png")),
              {
                scaleFactor: 2,
              }
            )
          : nativeImage
              .createFromPath(join(app.getAppPath(), appIcon))
              .resize({ width: 32, height: 32 });
      icon.setTemplateImage(process.platform === "darwin");
      const act = (action: TrayAction) => {
        if (action !== "stop-sharing") show();
        window?.webContents.send("couch:tray", action);
      };
      tray = createTray({
        icon,
        open: show,
        act,
        updates: () => updates.state(),
        checkForUpdates: () => void updates.check(),
        restartToUpdate: () =>
          // oxlint-disable-next-line promise/no-nesting -- It goes on by itself, and nothing waits for it.
          void updates
            .action({ op: "install", version: updates.state().available }, 250)
            .catch(() => act("updates")),
        quit: () => app.quit(),
      });
    }
  });
}
