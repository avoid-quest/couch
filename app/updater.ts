import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { Predicate } from "effect";
import type { App } from "electron";
import type {
  AppUpdater,
  ProgressInfo,
  UpdateCheckResult,
} from "electron-updater";

import { messageOf } from "../src/shared/message-of";
import {
  isUpdateChannel,
  isUpdateVersion,
  parseUpdateOutcome,
  validateUpdateAction,
  UPDATE_INTERRUPTS_PLAYBACK,
  type UpdateChannel,
  type UpdateOutcome,
  type UpdateState,
} from "../src/shared/updates";
import {
  appUpdateLeftOver,
  discardAppUpdate,
  downloadAppUpdate,
  findAppUpdate,
  swapAppOnExit,
  type Fetch,
  type Start,
} from "./app-update";
import { logAppError, printDiagnostic } from "./diagnostics";

const every = 4 * 60 * 60 * 1000;
const units = [
  "/usr/lib/systemd/system/couch-update@.service",
  "/usr/lib/systemd/system/couch-update.timer",
];
const statusPath = "/var/lib/couch-update/status";

export type Options = {
  channelPath: string;
  tv: boolean;
  onState: (state: UpdateState) => void;
  playing?: () => boolean | Promise<boolean>;
};

type Found = Pick<UpdateCheckResult, "isUpdateAvailable"> & {
  updateInfo: Pick<UpdateCheckResult["updateInfo"], "version">;
};
type On<Event, Told> = (
  event: Event,
  listener: (told: Told) => void
) => unknown;
type Electron = {
  app: Pick<App, "getVersion" | "isPackaged" | "quit"> & {
    on: (
      event: "quit",
      listener: (event: unknown, code: number) => void
    ) => unknown;
  };
  autoUpdater: Pick<
    AppUpdater,
    | "allowDowngrade"
    | "allowPrerelease"
    | "autoDownload"
    | "autoInstallOnAppQuit"
    | "channel"
    | "disableWebInstaller"
    | "logger"
    | "quitAndInstall"
  > & {
    checkForUpdates: () => Promise<Found | null>;
    downloadUpdate: () => Promise<unknown>;
    on: On<"download-progress", Pick<ProgressInfo, "percent">> &
      On<"update-downloaded", Found["updateInfo"]> &
      On<"error", Error & { code?: string }>;
  };
  notify: (title: string, body: string) => void;
  fetch: Fetch;
  run?: (command: string, args: string[]) => Promise<unknown>;
  start?: Start;
};

function lastOutcome(): UpdateOutcome | null {
  try {
    return parseUpdateOutcome(readFileSync(statusPath, "utf8"));
  } catch {
    return null;
  }
}

export function createUpdates(
  { channelPath, tv, onState, playing }: Options,
  {
    app,
    autoUpdater,
    notify,
    fetch,
    run: runProgram = promisify(execFile),
    start = spawn,
  }: Electron
) {
  const own: UpdateChannel = /-preview\.\d+$/u.test(app.getVersion())
    ? "preview"
    : "latest";
  autoUpdater.logger = {
    info: (message) => printDiagnostic("update", "info", message),
    warn: (message) => printDiagnostic("update", "warning", message),
    error: (message) => printDiagnostic("update", "error", message),
  };
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.disableWebInstaller = true;
  let saved: string | null = null;
  try {
    saved = readFileSync(channelPath, "utf8").trim();
  } catch {}
  const windows = process.platform === "win32" && !tv;
  let appOnly: string | null = null;
  if (windows && app.isPackaged && appUpdateLeftOver()) {
    logAppError("update", "The last update didn't install.");
    try {
      discardAppUpdate();
    } catch (error) {
      logAppError(
        "update",
        `Couldn't remove the last update: ${messageOf(error)}`
      );
    }
  }
  let state: UpdateState = {
    version: app.getVersion(),
    channel: isUpdateChannel(saved) ? saved : own,
    status: "idle",
    available: null,
    progress: null,
    checkedAt: null,
    error: null,
  };
  const set = (next: Partial<UpdateState>) => {
    state = { ...state, ...next };
    onState(state);
    return state;
  };
  const follow = (channel: UpdateChannel) => {
    autoUpdater.channel = channel;
    autoUpdater.allowPrerelease = channel === "preview";
    autoUpdater.allowDowngrade = channel === "latest" && own === "preview";
  };
  follow(state.channel);

  let installing = 0;
  const reportedPath = `${channelPath}-reported`;
  let reportedOutcome = 0;
  try {
    reportedOutcome = Number(readFileSync(reportedPath, "utf8")) || 0;
  } catch {}
  const automatic = async () => {
    const active = await runProgram("systemctl", [
      "is-active",
      "--quiet",
      "couch-update.timer",
    ]).then(
      () => true,
      () => false
    );
    const last = lastOutcome();
    const unsuccessful =
      last?.outcome === "failed" || last?.outcome === "rolled-back";
    const failed =
      state.status === "installing" &&
      last?.version === state.available &&
      last.at >= installing &&
      unsuccessful;
    if (last && unsuccessful && last.at > reportedOutcome) {
      reportedOutcome = last.at;
      try {
        writeFileSync(reportedPath, String(last.at));
      } catch {}
      logAppError(
        "update",
        `${last.version ? `Couch ${last.version}` : "The update"} didn't install: ${last.error ?? last.outcome}`
      );
    }
    set({
      automatic: {
        installed: units.every((unit) => existsSync(unit)),
        active,
        last,
      },
      ...(failed && {
        status: "ready",
        error: last.error ?? `Couch ${last.version} didn't install.`,
      }),
    });
  };
  if (tv) {
    void automatic();
    setInterval(() => void automatic(), 10_000).unref();
  }

  let notified: string | null = null;
  const ready = (version: string) => {
    set({ status: "ready", available: version, progress: null });
    if (tv || notified === version) return;
    notified = version;
    notify(
      `Couch ${version} is ready`,
      "Restart Couch to update, or it updates when you quit."
    );
  };
  autoUpdater.on("download-progress", ({ percent }) =>
    set({ progress: Math.round(percent) })
  );
  let staged: string | null = null;
  autoUpdater.on("update-downloaded", ({ version }) => {
    staged = version;
    if (windows) autoUpdater.autoInstallOnAppQuit = true;
    ready(version);
  });
  const blockedError =
    "Windows blocked the update. Download Couch from couch.avoid.quest/download and install it.";
  const blockedPath = join(dirname(channelPath), "update-blocked");
  let blocked: string | null = null;
  try {
    blocked = readFileSync(blockedPath, "utf8").trim();
    if (blocked === app.getVersion()) {
      blocked = null;
      rmSync(blockedPath);
    }
  } catch {}
  const reported = new WeakSet<Error>();
  const isReported = (error: unknown) =>
    error instanceof Error && reported.has(error);
  autoUpdater.on("error", (error: Error & { code?: string }) => {
    if (!noRelease(error) && !reported.has(error)) {
      reported.add(error);
      logAppError("update", `Update failed: ${error.message}`);
    }
    if (state.status !== "installing") return;
    if (!windows || error.code !== "UNKNOWN")
      return set({
        status: "ready",
        error: "Couldn't install the update. Try again later.",
      });
    if (state.available) remember(state.available);
    autoUpdater.autoInstallOnAppQuit = false;
    set({ status: "error", available: null, error: blockedError });
  });
  const remember = (version: string) => {
    blocked = version;
    try {
      writeFileSync(blockedPath, version);
    } catch (error) {
      logAppError(
        "update",
        `Couldn't remember the blocked update: ${messageOf(error)}`
      );
    }
  };
  let swapping: Promise<void> | null = null;
  const startSwap = async (relaunch: boolean) => {
    try {
      await swapAppOnExit(relaunch, start);
    } catch (error) {
      swapping = null;
      throw error;
    }
  };
  const swap = (relaunch: boolean) => (swapping ??= startSwap(relaunch));
  const swapAtQuit = async () => {
    try {
      await swap(false);
    } catch (error) {
      logAppError("update", `Couldn't start the update: ${messageOf(error)}`);
    }
  };
  if (windows)
    app.on("quit", (_event, code) => {
      if (code !== 0) return;
      if (appOnly) return void swapAtQuit();
      if (staged && autoUpdater.autoInstallOnAppQuit) remember(staged);
    });

  async function finishInstall(
    version: string,
    delay: number,
    interrupt: boolean
  ) {
    if (delay) await sleep(delay);
    if (!interrupt && (await playing?.()))
      throw new Error(UPDATE_INTERRUPTS_PLAYBACK);
    if (appOnly === version) {
      await swap(true).catch((error: unknown) => {
        logAppError("update", `Couldn't start the update: ${messageOf(error)}`);
        const failure = new Error(
          "Couldn't install the update. Try again later.",
          { cause: error }
        );
        reported.add(failure);
        throw failure;
      });
      return app.quit();
    }
    if (!tv) return autoUpdater.quitAndInstall(true, true);
    await runProgram("systemctl", [
      "start",
      "--no-block",
      `couch-update@${version}.service`,
    ]).catch((error: unknown) => {
      logAppError(
        "update",
        `Couldn't start the TV update: ${messageOf(error)}`
      );
      set({
        status: "ready",
        error:
          "This TV can't install updates yet. Run sudo couch-setup --tv once.",
      });
    });
  }

  async function installNow(
    version: string,
    delay: number,
    interrupt: boolean
  ) {
    try {
      await finishInstall(version, delay, interrupt);
    } catch (error) {
      const message = messageOf(error);
      set({
        status: "ready",
        error:
          error instanceof Error
            ? message
            : "Couldn't install the update. Try again later.",
      });
      const failure = `Couldn't install the update: ${message}`;
      if (message === UPDATE_INTERRUPTS_PLAYBACK || isReported(error))
        printDiagnostic("update", "error", failure);
      else logAppError("update", failure);
    }
  }

  async function install(expected: string, delay: number, interrupt = false) {
    if (state.status !== "ready" || state.available !== expected)
      throw new Error("The available update changed. Check again.");
    if (tv) installing = Math.floor(Date.now() / 1000) * 1000;
    set({ status: "installing", error: null });
    try {
      if (!interrupt && (await playing?.()))
        throw new Error(UPDATE_INTERRUPTS_PLAYBACK);
    } catch (error) {
      set({
        status: "ready",
        error:
          error instanceof Error
            ? error.message
            : "Couldn't check playback. Try again.",
      });
      throw error;
    }
    void installNow(expected, delay, interrupt);
  }

  async function download(version: string) {
    set({ status: "downloading", available: version, progress: 0 });
    const manifest = windows ? await findAppUpdate(version, fetch) : null;
    if (manifest) {
      autoUpdater.autoInstallOnAppQuit = false;
      await downloadAppUpdate(manifest, fetch);
      appOnly = version;
      ready(version);
    } else {
      autoUpdater.autoInstallOnAppQuit = !windows;
      await autoUpdater.downloadUpdate();
    }
  }

  function notChecked(error: unknown, waiting: string | null) {
    const failure = `Update failed: ${messageOf(error)}`;
    if (noRelease(error) || isReported(error))
      printDiagnostic("update", "error", failure);
    else logAppError("update", failure);
    set({
      status: waiting ? "ready" : "error",
      available: waiting,
      progress: null,
      error:
        state.status === "downloading"
          ? "Couldn't download the update. Try again later."
          : noRelease(error)
            ? "No release on this channel yet."
            : "Couldn't check for updates. Try again later.",
    });
  }

  async function run() {
    if (state.status === "installing") return state;
    if (!app.isPackaged)
      return set({ status: "error", error: "Only the installed app updates." });
    const waiting = state.status === "ready" ? state.available : null;
    set({ status: "checking", error: null });
    try {
      if (tv) await automatic();
      const result = await autoUpdater.checkForUpdates();
      if (!result)
        throw new Error(
          "The native updater is disabled for this installation."
        );
      const version = result.isUpdateAvailable
        ? result.updateInfo.version
        : null;
      if (version !== null && !isUpdateVersion(version))
        throw new Error("Invalid update version.");
      set({ checkedAt: Date.now() });
      if (waiting && !tv) ready(waiting);
      else if (!version) set({ status: "up-to-date", available: null });
      else if (version === blocked)
        set({ status: "error", available: null, error: blockedError });
      else if (tv) ready(version);
      else await download(version);
    } catch (error) {
      notChecked(error, waiting);
    }
    return state;
  }
  let running: Promise<UpdateState> | null = null;
  const check = () =>
    (running ??= run().finally(() => {
      running = null;
    }));

  if (app.isPackaged) {
    void check();
    setInterval(() => void check(), every);
  }
  function setChannel(channel: UpdateChannel) {
    if (
      running ||
      ["checking", "downloading", "installing"].includes(state.status)
    )
      throw new Error("Wait for the update to finish.");
    if (channel === state.channel) return state;
    writeFileSync(channelPath, channel);
    autoUpdater.autoInstallOnAppQuit = false;
    const pending = appOnly;
    appOnly = null;
    if (pending)
      try {
        discardAppUpdate();
      } catch (error) {
        logAppError(
          "update",
          `Couldn't remove the last update: ${messageOf(error)}`
        );
      }
    follow(channel);
    set({
      channel,
      status: "checking",
      available: null,
      progress: null,
      error: null,
    });
    void check();
    return state;
  }
  return {
    state: () => state,
    check,
    async action(action: unknown, installDelay = 0): Promise<UpdateState> {
      validateUpdateAction(action);
      if (action.op === "check") void check();
      else if (action.op === "channel") return setChannel(action.channel);
      else if (action.op === "install")
        await install(action.version, installDelay, action.interrupt);
      return state;
    },
  };
}

const noRelease = (error: unknown) =>
  Predicate.hasProperty(error, "code") &&
  typeof error.code === "string" &&
  /LATEST_VERSION_NOT_FOUND|NO_PUBLISHED_VERSIONS|CHANNEL_FILE_NOT_FOUND/u.test(
    error.code
  );
