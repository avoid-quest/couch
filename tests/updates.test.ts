import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import childProcess, {
  type ChildProcess,
  type SpawnOptions,
} from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { UpdateDownloadedEvent } from "electron-updater";
import { NsisUpdater } from "electron-updater/out/NsisUpdater";

import { swapScript, type Fetch } from "../app/app-update";
import { createUpdates, type Options } from "../app/updater";
import { isAppManifest } from "../src/shared/updates";
import { present, replaced, standIn, statusOf } from "./values.fixture";

const platform = present(Object.getOwnPropertyDescriptor(process, "platform"));
const resourcesPath = Object.getOwnPropertyDescriptor(process, "resourcesPath");
const nativeEvents = new EventEmitter();
let windowsUpdater: NsisUpdater | undefined;
let shellError: string;
let appQuits: number;
const app = Object.assign(new EventEmitter(), {
  isPackaged: false,
  getVersion: () => "0.3.0",
  quit: () => appQuits++,
});
let available: string | null;
let disabled: boolean;
let checkError: Error | null;
let installError: Error | null;
let downloadError: Error | null;
let downloads: string[];
let armed: boolean[];
let temporary: string;
let starts: string[][];
let installs: number;
let swaps: string[][];
let swapOptions: SpawnOptions | undefined;
let swapError: Error | null;
let notices: string[];
let answer: Fetch;
const updaterEvents = new EventEmitter();
const autoUpdater = Object.assign(updaterEvents, {
  logger: null,
  channel: "latest",
  autoDownload: true,
  autoInstallOnAppQuit: true,
  allowPrerelease: false,
  allowDowngrade: false,
  disableWebInstaller: false,
  checkForUpdates() {
    return Promise.try(() => {
      if (checkError) throw checkError;
      if (disabled) return null;
      return {
        isUpdateAvailable: available !== null,
        updateInfo: { version: available ?? app.getVersion() },
        downloadPromise:
          available && this.autoDownload
            ? Bun.sleep(1).then(() => this.downloadUpdate())
            : null,
      };
    });
  },
  downloadUpdate() {
    return Promise.try(() => {
      if (downloadError) throw downloadError;
      downloads.push(present(available));
      armed.push(this.autoInstallOnAppQuit);
      updaterEvents.emit("update-downloaded", { version: available });
      return [];
    });
  },
  quitAndInstall() {
    installs++;
    if (installError) updaterEvents.emit("error", installError);
  },
});
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- `electron-updater`'s own installer runs for real here and asks for Electron by itself, which only exists in the app.
void mock.module("electron", () => ({
  autoUpdater: nativeEvents,
  shell: { openPath: () => Promise.resolve(shellError) },
}));
const start = (options: Partial<Options> = {}) => {
  const updates = createUpdates(
    {
      channelPath: join(temporary, "update-channel"),
      tv: false,
      onState() {},
      ...options,
    },
    {
      app,
      autoUpdater: windowsUpdater ?? autoUpdater,
      notify: (title) => notices.push(title),
      fetch: (url) => answer(url),
      run: (command, args) =>
        Promise.try(() => {
          if (command !== "systemctl") throw new Error(`No ${command} here.`);
          if (args[0] === "is-active") throw new Error("inactive");
          if (args[0] === "start") starts.push(args);
        }),
      start: (command, args, given) => {
        swaps.push([command, ...args.slice(2)]);
        swapOptions = given;
        const helper = Object.assign(new EventEmitter(), { unref() {} });
        const [event, ...told] = swapError ? ["error", swapError] : ["spawn"];
        process.nextTick(() => helper.emit(event, ...told));
        return helper;
      },
    }
  );
  app.isPackaged = true;
  return updates;
};

beforeEach(() => {
  temporary = mkdtempSync(join(tmpdir(), "couch-update-test-"));
  downloads = [];
  armed = [];
  starts = [];
  installs = 0;
  appQuits = 0;
  swaps = [];
  swapOptions = undefined;
  swapError = null;
  notices = [];
  answer = () => Promise.reject(new Error("Nothing was asked for here."));
  available = null;
  disabled = false;
  checkError = null;
  installError = null;
  downloadError = null;
  windowsUpdater = undefined;
  shellError = "";
  app.isPackaged = false;
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: "linux",
  });
  app.removeAllListeners();
  autoUpdater.removeAllListeners();
  autoUpdater.on("error", () => {});
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
});
afterEach(() => {
  Object.defineProperty(process, "platform", platform);
  if (resourcesPath)
    Object.defineProperty(process, "resourcesPath", resourcesPath);
  else Reflect.deleteProperty(process, "resourcesPath");
  rmSync(temporary, { recursive: true, force: true });
});

const sha256 = (data: string) =>
  createHash("sha256").update(data).digest("hex");
const appRelease = (
  files: Record<string, unknown>,
  asar = "new app",
  version = "0.3.1"
) => {
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: "win32",
  });
  Object.defineProperty(process, "resourcesPath", {
    configurable: true,
    value: temporary,
  });
  const requests: string[] = [];
  answer = (url) =>
    Promise.try(() => {
      requests.push(url);
      if (url.endsWith(".app.json"))
        return Response.json({
          version,
          asar: { sha256: sha256("new app"), size: 7 },
          files,
        });
      return new Response(asar);
    });
  return requests;
};

test("Windows replaces only app.asar when a release changes nothing else", async () => {
  const requests = appRelease({});
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(requests).toEqual([
    "https://github.com/avoid-quest/couch/releases/download/v0.3.1/Couch-0.3.1-x64.app.json",
    "https://github.com/avoid-quest/couch/releases/download/v0.3.1/Couch-0.3.1-x64.app.asar",
  ]);
  expect(downloads).toEqual([]);
  expect(notices).toEqual(["Couch 0.3.1 is ready"]);
  expect(readFileSync(join(temporary, "app.next"), "utf8")).toBe("new app");
  expect(updates.state()).toMatchObject({
    status: "ready",
    available: "0.3.1",
    progress: null,
  });
  await updates.action({ op: "install", version: "0.3.1" });
  await Bun.sleep(10);
  expect(installs).toBe(0);
  expect(swaps).toEqual([
    [process.execPath, String(process.pid), temporary, process.execPath],
  ]);
  expect(appQuits).toBe(1);
  app.emit("quit", {}, 0);
  expect(swaps.length).toBe(1);
});

test("Windows uses the installer when a release changes other files", async () => {
  appRelease({ "resources/live-relay/couch-relay.exe": sha256("new relay") });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(downloads).toEqual(["0.3.1"]);
  expect(existsSync(join(temporary, "app.next"))).toBe(false);
});

test("Windows uses the installer when a release's manifest isn't whole", async () => {
  appRelease({ "resources/live-relay/couch-relay.exe": 7 });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(downloads).toEqual(["0.3.1"]);
  expect(updates.state()).toMatchObject({ status: "ready", error: null });
});

test("a Windows installer tried at Quit counts as refused if Couch starts on the old version", async () => {
  const requests = appRelease({
    "resources/live-relay/couch-relay.exe": sha256("new relay"),
  });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(updates.state().status).toBe("ready");
  void updates.check();
  expect(updates.state().status).toBe("checking");
  app.emit("quit", {}, 0);
  app.removeAllListeners();
  const checked = requests.length;
  const reopened = start();
  await reopened.check();
  expect(downloads).toEqual(["0.3.1"]);
  expect(requests.length).toBe(checked);
  expect(reopened.state()).toMatchObject({ status: "error", available: null });
  expect(reopened.state().error).toContain("Windows blocked the update");
});

test("a Windows installer a failed download replaced isn't counted as refused at Quit", async () => {
  appRelease({ "resources/live-relay/couch-relay.exe": sha256("new relay") });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(updates.state().status).toBe("ready");
  answer = () => Promise.resolve(new Response(null, { status: 404 }));
  available = "0.3.2-preview.1";
  downloadError = new Error("Connection reset");
  await updates.action({ op: "channel", channel: "preview" });
  await updates.check();
  expect(updates.state()).toMatchObject({
    status: "error",
    error: "Couldn't download the update. Try again later.",
  });
  app.emit("quit", {}, 0);
  expect(existsSync(join(temporary, "update-blocked"))).toBe(false);
});

test("a refused release that later installed is offered again", () => {
  appRelease({});
  writeFileSync(join(temporary, "update-blocked"), app.getVersion());
  start();
  expect(existsSync(join(temporary, "update-blocked"))).toBe(false);
});

test("an update's manifest counts only when it is whole", () => {
  const manifest = {
    version: "0.3.1",
    asar: { sha256: sha256("new app"), size: 7 },
    files: { "resources/relay.exe": sha256("relay") },
  };
  expect(isAppManifest(manifest)).toBe(true);
  expect(
    isAppManifest({ ...manifest, asar: { ...manifest.asar, size: 0 } })
  ).toBe(true);
  for (const broken of [
    null,
    [],
    { ...manifest, version: 31 },
    { ...manifest, asar: undefined },
    { ...manifest, asar: { size: 7 } },
    { ...manifest, asar: { ...manifest.asar, size: -1 } },
    { ...manifest, asar: { ...manifest.asar, size: Infinity } },
    { ...manifest, asar: { ...manifest.asar, size: 7.5 } },
    { ...manifest, files: undefined },
    { ...manifest, files: { "resources/relay.exe": 7 } },
  ])
    expect(isAppManifest(broken)).toBe(false);
});

test.each([
  ["another length", "tampered"],
  ["the right length but another content", "bad app"],
])("an app.asar download of %s is discarded", async (_what, asar) => {
  const requests = appRelease({}, asar);
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(requests).toHaveLength(2);
  expect(updates.state()).toMatchObject({ status: "error", available: null });
  expect(existsSync(join(temporary, "app.next"))).toBe(false);
  app.emit("quit", {}, 0);
  expect(swaps).toEqual([]);
});

test("a manifest that names another version than the one offered installs nothing", async () => {
  const requests = appRelease({}, "new app", "0.3.0");
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(requests).toHaveLength(1);
  expect(updates.state()).toMatchObject({ status: "error", available: null });
  expect(downloads).toEqual([]);
  expect(existsSync(join(temporary, "app.next"))).toBe(false);
});

test("Couch stays open when the program that replaces app.asar can't start, and Update works again", async () => {
  appRelease({});
  const updates = start();
  available = "0.3.1";
  await updates.check();
  swapError = new Error("spawn EPERM");
  await updates.action({ op: "install", version: "0.3.1" });
  await Bun.sleep(10);
  expect(swaps).toHaveLength(1);
  expect(appQuits).toBe(0);
  expect(updates.state()).toMatchObject({
    status: "ready",
    available: "0.3.1",
    error: "Couldn't install the update. Try again later.",
  });
  swapError = null;
  await updates.action({ op: "install", version: "0.3.1" });
  await Bun.sleep(10);
  expect(swaps).toHaveLength(2);
  expect(appQuits).toBe(1);
});

test("a pending app.asar installs when Couch quits, without starting it again", async () => {
  using _shell = replaced(process.env, "ELECTRON_RUN_AS_NODE", "0");
  appRelease({});
  const updates = start();
  available = "0.3.1";
  await updates.check();
  app.emit("quit", {}, 0);
  expect(swaps).toEqual([
    [process.execPath, String(process.pid), temporary, ""],
  ]);
  expect(swapOptions).toMatchObject({
    env: { ELECTRON_RUN_AS_NODE: "1" },
    detached: true,
    stdio: "ignore",
  });
});

test.each([
  ["UNKNOWN", "error"],
  ["EACCES", "ready"],
] as const)(
  "a Windows %s launch that elevation can't rescue leaves the update %s",
  async (code, status) => {
    const requests = appRelease({
      "resources/live-relay/couch-relay.exe": sha256("new relay"),
    });
    const { updates, quits } = await windows((command) =>
      Promise.try(() => {
        if (command === join(temporary, "elevate.exe"))
          throw new Error(
            "Windows elevation helper failed to start the installer (1)."
          );
        throw Object.assign(new Error(`spawn ${code}`), { code });
      })
    );
    expect(updates.state().status).toBe("ready");
    await updates.action({ op: "install", version: "0.3.1" });
    await Bun.sleep(10);
    expect(quits()).toBe(0);
    expect(updates.state().status).toBe(status);
    if (status === "ready") return;
    expect(updates.state()).toMatchObject({ available: null });
    expect(updates.state().error).toContain("Windows blocked the update");
    app.removeAllListeners();
    present(windowsUpdater).removeAllListeners();
    const checked = requests.length;
    const reopened = start();
    await reopened.check();
    expect(requests.length).toBe(checked);
    expect(reopened.state()).toMatchObject({
      status: "error",
      available: null,
    });
  }
);

// oxlint-disable-next-line avoid/no-test-timeout-or-unreasoned-skip -- The first run downloads Electron, about 100 MB, which installing the packages doesn't.
test("the swap waits for Couch to exit, replaces app.asar and starts Couch again", async () => {
  const electron = present(
    Bun.spawnSync([process.execPath, "-e", "console.log(require('electron'))"])
      .stdout.toString()
      .trim()
      .split("\n")
      .at(-1)
  );
  writeFileSync(join(temporary, "app.asar"), "old app");
  writeFileSync(join(temporary, "app.next"), "new app");
  const posix = platform.value !== "win32";
  const started = join(temporary, "started");
  const relaunch = join(temporary, "relaunch.sh");
  writeFileSync(
    relaunch,
    `#!/bin/sh\necho "node=\${ELECTRON_RUN_AS_NODE-gone}" > "${started}"\n`,
    {
      mode: 0o755,
    }
  );
  const couch = Bun.spawn([
    process.execPath,
    "-e",
    "setInterval(() => {}, 1000)",
  ]);
  let swap: Bun.Subprocess | undefined;
  try {
    swap = Bun.spawn(
      [
        electron,
        "-e",
        swapScript,
        String(couch.pid),
        temporary,
        posix ? relaunch : "",
      ],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }
    );
    await Bun.sleep(300);
    expect(readFileSync(join(temporary, "app.asar"), "utf8")).toBe("old app");
    couch.kill();
    await couch.exited;
    expect(await swap.exited).toBe(0);
  } finally {
    couch.kill();
    swap?.kill();
  }
  expect(readFileSync(join(temporary, "app.asar"), "utf8")).toBe("new app");
  expect(existsSync(join(temporary, "app.next"))).toBe(false);
  expect(existsSync(join(temporary, "app.asar.old"))).toBe(false);
  if (!posix) return;
  const said = () => (existsSync(started) ? readFileSync(started, "utf8") : "");
  while (!said()) await Bun.sleep(20);
  expect(said().trim()).toBe("node=gone");
}, 120_000);

const windows = async (
  spawn?: (command: string, args: string[]) => Promise<boolean>
) => {
  Object.defineProperty(process, "resourcesPath", {
    configurable: true,
    value: temporary,
  });
  let quits = 0;
  const quitting = Promise.withResolvers<void>();
  windowsUpdater = new NsisUpdater(null, {
    version: "0.3.0",
    name: "Couch",
    isPackaged: true,
    appUpdateConfigPath: join(temporary, "app-update.yml"),
    userDataPath: temporary,
    baseCachePath: temporary,
    whenReady: () => Promise.resolve(),
    relaunch() {},
    quit() {
      quits++;
      quitting.resolve();
    },
    onQuit() {},
  });
  Object.assign(windowsUpdater, {
    downloadedUpdateHelper: {
      file: join(temporary, "installer.exe"),
      downloadedFileInfo: {},
    },
    checkForUpdates() {
      return autoUpdater.checkForUpdates.call(this);
    },
    downloadUpdate() {
      return Promise.try(() => {
        present(windowsUpdater).emit(
          "update-downloaded",
          standIn<UpdateDownloadedEvent>({
            version: present(available),
          })
        );
        return [];
      });
    },
    ...(spawn && { spawnLog: spawn }),
  });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  return { updates, quits: () => quits, quitting: quitting.promise };
};

test.each(["UNKNOWN", "EACCES"])(
  "a Windows %s fallback keeps Couch reachable on failure and permits retry",
  async (code) => {
    const fallback = Promise.withResolvers<boolean>();
    let attempt = 0;
    const { updates, quits, quitting } = await windows(
      async (command, args) => {
        attempt++;
        if (attempt === 1)
          throw Object.assign(new Error(`spawn ${code}`), { code });
        if (attempt === 2) {
          expect(command).toBe(join(temporary, "elevate.exe"));
          expect(args).toEqual([
            join(temporary, "installer.exe"),
            "--updated",
            "/S",
            "--force-run",
          ]);
          return fallback.promise;
        }
        return true;
      }
    );
    try {
      await updates.action({ op: "install", version: "0.3.1" });
      await Bun.sleep(1);
      expect(quits()).toBe(0);
      expect(await statusOf(updates.action({ op: "read" }))).toBe("installing");
      await expect(
        updates.action({ op: "install", version: "0.3.1" })
      ).rejects.toThrow();
      fallback.reject(new Error("Elevation failed"));
      await Bun.sleep(1);
      expect(quits()).toBe(0);
      expect(updates.state().status).toBe("ready");
      expect(updates.state().error).toContain("Couldn't install");
      await updates.action({ op: "install", version: "0.3.1" });
      await quitting;
      expect(attempt).toBe(3);
      expect(quits()).toBe(1);
    } finally {
      fallback.resolve(true);
      await Bun.sleep(1);
    }
  }
);

test("a Windows elevation helper must accept the installer before Couch quits", async () => {
  const { updates, quits, quitting } = await windows();
  const spawn = childProcess.spawn;
  const starter: {
    spawn: (
      command: string,
      args: readonly string[],
      options: SpawnOptions
    ) => ChildProcess;
  } = childProcess;
  let exitCode = 1;
  const launcher = spyOn(starter, "spawn").mockImplementation(
    (command, args, options) => {
      if (command !== join(temporary, "elevate.exe"))
        throw Object.assign(new Error("Permission required"), {
          code: "EACCES",
        });
      expect(args).toEqual([
        join(temporary, "installer.exe"),
        "--updated",
        "/S",
        "--force-run",
      ]);
      return spawn(
        process.execPath,
        ["-e", `process.exit(${exitCode})`],
        options
      );
    }
  );
  try {
    const failed = Promise.withResolvers<void>();
    present(windowsUpdater).once("error", () => failed.resolve());
    await updates.action({ op: "install", version: "0.3.1" });
    await Promise.race([failed.promise, quitting]);
    expect(quits()).toBe(0);
    expect(updates.state().status).toBe("ready");
    expect(updates.state().error).toContain("Couldn't install");
    exitCode = 0;
    await updates.action({ op: "install", version: "0.3.1" });
    await quitting;
    expect(quits()).toBe(1);
  } finally {
    launcher.mockRestore();
  }
});

test("a Windows shell launch error does not quit Couch or strand Installing", async () => {
  shellError = "No application could open the installer";
  const { updates, quits } = await windows(() =>
    Promise.reject(Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }))
  );
  await updates.action({ op: "install", version: "0.3.1" });
  await Bun.sleep(1);
  expect(quits()).toBe(0);
  expect(updates.state().status).toBe("ready");
  expect(updates.state().error).toContain("Couldn't install");
});

test("a pending Windows fallback launches once and quits only after it succeeds", async () => {
  const fallback = Promise.withResolvers<boolean>();
  let attempts = 0;
  const { updates, quits, quitting } = await windows(async () => {
    if (++attempts === 1)
      throw Object.assign(new Error("spawn UNKNOWN"), { code: "UNKNOWN" });
    return fallback.promise;
  });
  try {
    await updates.action({ op: "install", version: "0.3.1" });
    await Bun.sleep(1);
    present(windowsUpdater).quitAndInstall(true, true);
    expect(attempts).toBe(2);
    expect(quits()).toBe(0);
  } finally {
    fallback.resolve(true);
    await quitting;
  }
  expect(quits()).toBe(1);
});

test("retrying a failed Windows launch starts the installer again", async () => {
  let attempts = 0;
  const { updates } = await windows(() =>
    Promise.try(() => {
      if (++attempts === 1)
        throw Object.assign(new Error("spawn EPERM"), { code: "EPERM" });
      return true;
    })
  );
  await updates.action({ op: "install", version: "0.3.1" });
  await Bun.sleep(1);
  await updates.action({ op: "install", version: "0.3.1" });
  await Bun.sleep(1);
  expect(attempts).toBe(2);
});

test("a successful Windows launch keeps silent restart arguments and quits once", async () => {
  const { updates, quits, quitting } = await windows((_command, args) =>
    Promise.try(() => {
      expect(args).toEqual(["--updated", "/S", "--force-run"]);
      return true;
    })
  );
  await updates.action({ op: "install", version: "0.3.1" });
  await quitting;
  expect(quits()).toBe(1);
});

test("a downloaded update installs when Couch quits, on macOS as elsewhere", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  expect(updates.state().status).toBe("ready");
  expect(armed).toEqual([true]);
});

test("a disabled native updater cannot report a successful check", async () => {
  const updates = start();
  disabled = true;
  await updates.check();
  expect(updates.state().status).toBe("error");
  expect(updates.state().checkedAt).toBeNull();
  expect(updates.state().available).toBeNull();
  expect(downloads).toEqual([]);
});

test("manual installation checks playback in its owner and needs explicit interruption", async () => {
  const updates = start({ playing: () => true });
  available = "0.3.1";
  await updates.check();
  await expect(
    updates.action({ op: "install", version: "0.3.1" })
  ).rejects.toThrow("Stop playback and update");
  expect(installs).toBe(0);
  expect(updates.state().status).toBe("ready");
  await updates.action({ op: "install", version: "0.3.1", interrupt: true });
  expect(installs).toBe(1);
});

test("a missing Stable feed cannot offer the previous Preview release", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start();
  available = "0.3.1-preview.1";
  await updates.action({ op: "channel", channel: "preview" });
  await updates.check();
  checkError = Object.assign(new Error("No Stable release"), {
    code: "ERR_UPDATER_LATEST_VERSION_NOT_FOUND",
  });
  await updates.action({ op: "channel", channel: "latest" });
  await updates.check();
  expect(updates.state().status).toBe("error");
  expect(updates.state().available).toBeNull();
  expect(autoUpdater.autoInstallOnAppQuit).toBe(false);
});

test("checks keep a downloaded installer instead of replacing its cache", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  available = "0.3.2";
  await updates.check();
  expect(autoUpdater.autoDownload).toBe(false);
  expect(downloads).toEqual(["0.3.1"]);
  expect(updates.state().status).toBe("ready");
  expect(updates.state().available).toBe("0.3.1");
});

test("an installer error ends Installing and reaches Settings", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  installError = new Error("Authentication was cancelled");
  await updates.action({ op: "install", version: "0.3.1" });
  expect(updates.state().status).toBe("ready");
  expect(updates.state().error).toBe(
    "Couldn't install the update. Try again later."
  );
});

test("a remote restart rejects a stale available version", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  await expect(
    updates.action({ op: "install", version: "0.3.2" })
  ).rejects.toThrow("available update changed");
  expect(updates.state().status).toBe("ready");
});

test("malformed actions and release versions cannot invoke the native installer", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start();
  available = "0.3.1";
  await updates.check();
  for (const action of [
    null,
    { op: "unknown" },
    { op: "channel", channel: "nightly" },
    { op: "install" },
    { op: "install", version: "" },
    { op: "install", version: "0.3.1;reboot" },
    { op: "install", version: "1".repeat(81) },
  ]) {
    await expect(updates.action(action)).rejects.toThrow();
    expect(updates.state().status).toBe("ready");
  }
  expect(installs).toBe(0);
});

test("a malformed release feed never becomes a ready TV update", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start({ tv: true });
  available = "0.3.1;reboot";
  await updates.check();
  expect(updates.state().status).toBe("error");
  expect(updates.state().available).toBeNull();
  expect(starts).toEqual([]);
});

test("a delayed TV install keeps the reserved release and rejects competing actions", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  const updates = start({ tv: true });
  available = "0.3.1-preview.2";
  await updates.action({ op: "channel", channel: "preview" });
  await updates.check();
  await expect(
    updates.action({ op: "install", version: "0.3.1-preview.1" })
  ).rejects.toThrow("available update changed");
  expect(starts).toEqual([]);
  expect(
    await statusOf(
      updates.action({ op: "install", version: "0.3.1-preview.2" }, 10)
    )
  ).toBe("installing");
  available = "0.3.2-preview.1";
  await updates.check();
  await expect(
    updates.action({ op: "channel", channel: "latest" })
  ).rejects.toThrow("Wait for the update");
  await expect(
    updates.action({ op: "install", version: "0.3.1-preview.2" })
  ).rejects.toThrow("available update changed");
  await Bun.sleep(20);
  expect(starts).toEqual([
    ["start", "--no-block", "couch-update@0.3.1-preview.2.service"],
  ]);
});
