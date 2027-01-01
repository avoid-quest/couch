import type { EventEmitter } from "node:events";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export type RendererState =
  | "starting"
  | "loading"
  | "page-loaded"
  | "ready"
  | "failed"
  | "unresponsive"
  | "gone";
type Contents = Pick<EventEmitter, "on">;

function kernelIdentity() {
  try {
    const stat = readFileSync("/proc/self/stat", "utf8");
    const processStart = Number(
      stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]
    );
    const bootId = readFileSync(
      "/proc/sys/kernel/random/boot_id",
      "utf8"
    ).trim();
    return Number.isSafeInteger(processStart) && bootId
      ? { bootId, processStart }
      : {};
  } catch {
    return {};
  }
}

export function rendererStatus(
  path: string,
  run: { run: string; version: string },
  page: () => "local" | "remote"
) {
  const identity = {
    ...run,
    pid: process.pid,
    ...kernelIdentity(),
    startedAt: new Date().toISOString(),
  };
  let state: RendererState = "starting",
    navigation = 0,
    committed = false,
    failed = false,
    beforeHang: RendererState = "starting",
    why: string | undefined;
  let before: {
    state: RendererState;
    navigation: number;
    committed: boolean;
    failed: boolean;
    why: string | undefined;
  } | null = null;
  const set = (next: RendererState, reason?: string) => {
    state = next;
    why = reason;
    try {
      writeFileSync(
        `${path}.tmp`,
        JSON.stringify({
          ...identity,
          navigation,
          state,
          page: page(),
          at: new Date().toISOString(),
          ...(reason ? { reason } : {}),
        })
      );
      renameSync(`${path}.tmp`, path);
    } catch {}
  };
  set("starting");
  return {
    unreachable() {
      if (!failed) {
        failed = true;
        set("failed", "unreachable");
      }
    },
    cancelled() {
      if (!before) return;
      ({ navigation, committed, failed } = before);
      set(before.state, before.why);
      before = null;
    },
    acknowledge() {
      if (!committed || failed || !["loading", "page-loaded"].includes(state))
        return false;
      set("ready");
      return true;
    },
    watch(contents: Contents) {
      contents.on(
        "did-start-navigation",
        (_event, _url, inPlace: boolean, mainFrame: boolean) => {
          if (mainFrame && !inPlace) {
            before ??= { state, navigation, committed, failed, why };
            navigation++;
            committed = failed = false;
            set("loading");
          }
        }
      );
      contents.on("did-navigate", () => {
        committed = true;
        before = null;
      });
      contents.on(
        "did-fail-load",
        (
          _event,
          code: number,
          description: string,
          _url,
          mainFrame: boolean
        ) => {
          if (mainFrame && code !== -3) {
            failed = true;
            before = null;
            set(
              "failed",
              `${code} ${description}`.replace(/[^\w -]/gu, "").slice(0, 80)
            );
          }
        }
      );
      contents.on("did-finish-load", () => {
        if (!failed && state === "loading") set("page-loaded");
      });
      contents.on(
        "render-process-gone",
        (_event, details: { reason: string }) => {
          failed = true;
          before = null;
          set("gone", details.reason.replace(/[^\w-]/gu, "").slice(0, 40));
        }
      );
      contents.on("unresponsive", () => {
        if (state !== "unresponsive") beforeHang = state;
        set("unresponsive");
      });
      contents.on("responsive", () => {
        if (state === "unresponsive") set(beforeHang);
      });
    },
  };
}
