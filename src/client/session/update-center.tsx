import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
  useEffectEvent,
  useCallback,
} from "react";

import type { HelperUpdates } from "../../shared/helper-updates";
import {
  UPDATE_INTERRUPTS_PLAYBACK,
  type UpdateChannel,
  type UpdateState,
} from "../../shared/updates";
import { ApiError, apiJson, apiSend, unpaired } from "../api/client";
import { errorText } from "../error-text";
import { ignore } from "../ignore";
import { notice } from "../toasts";
import { useAppUpdates } from "./app-updates";
import { deviceId } from "./device-id";
import { checkMediaTools } from "./media-tools";
import { useSessionGate } from "./session-context";
import {
  batchActive,
  batchLifetime,
  createUpdateBatch,
  restartTimeout,
  restoreUpdateBatch,
  runUpdateBatch,
  saveUpdateBatch,
  updateBatchKey,
  type UpdateBatch,
} from "./update-batch";
import { activeState, pause, updatePath } from "./update-pace";
import { useUpdateTargets } from "./update-targets";

type BatchItem = UpdateBatch["items"][number];

export type UpdateCenterTarget = {
  id: string;
  name: string;
  tv: boolean;
  local: boolean;
  state?: UpdateState;
  error?: string;
};
type UpdateCenterValue = {
  targets: UpdateCenterTarget[];
  canMaintain: boolean;
  helpers?: HelperUpdates;
  helperError?: string;
  batch: UpdateBatch | null;
  busy: boolean;
  checking: boolean;
  checkFailed: boolean;
  check: () => Promise<void>;
  update: (ids: string[], interrupt?: boolean) => Promise<void>;
  setChannel: (id: string, channel: UpdateChannel) => Promise<void>;
};

const UpdateCenterContext = createContext<UpdateCenterValue | null>(null);

export function useUpdateCenter() {
  const value = useContext(UpdateCenterContext);
  if (!value)
    throw new Error(
      "useUpdateCenter must be used inside UpdateCenterProvider."
    );
  return value;
}

const interruption = (error: unknown) =>
  error instanceof Error &&
  (error.message === UPDATE_INTERRUPTS_PLAYBACK ||
    (error instanceof ApiError &&
      error.status === 409 &&
      error.body.interruptionRequired === true));
function doneText([first, ...others]: BatchItem[]) {
  if (!first) return "Media tools updated";
  return others.length
    ? `Updated ${others.length + 1} devices`
    : `Updated ${first.name}`;
}

function UpdateCenterSession({
  children,
  storageKey,
}: PropsWithChildren<{ storageKey: string }>) {
  const { credentials, identity, localHost, connected, details } =
    useSessionGate();
  const canMaintain =
    !!credentials &&
    (identity?.authority === "host" || identity?.authority === "administrator");
  const couch = credentials ?? unpaired;
  const client = useQueryClient();
  const [actionErrors, setActionErrors] = useState<
    Record<string, string | undefined>
  >({});
  const [helperActionError, setHelperActionError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [running, setRunning] = useState(false);
  const [batch, setBatch] = useState<UpdateBatch | null>(() => {
    try {
      return restoreUpdateBatch(localStorage.getItem(storageKey));
    } catch {
      return null;
    }
  });
  const batchRef = useRef(batch);
  const runner = useRef(false);
  const checkingRef = useRef(false);
  const lifetime = useRef(new AbortController());
  const active = batchActive(batch);
  const clearActionError = useCallback((id: string, next: UpdateState) => {
    if (!next.error && next.status !== "error")
      setActionErrors((errors) =>
        errors[id] ? { ...errors, [id]: undefined } : errors
      );
  }, []);
  const updateBatch = (next: UpdateBatch | null) => {
    batchRef.current = next;
    setBatch(next);
  };
  const clearBatch = () => {
    try {
      localStorage.removeItem(storageKey);
    } catch {}
    updateBatch(null);
  };
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What this page waits for ends with it. An update goes on at the next start.
  useEffect(() => {
    lifetime.current = new AbortController();
    return () => lifetime.current.abort();
  }, []);

  const app = useAppUpdates(lifetime, clearActionError);
  const { targets, helperQuery } = useUpdateTargets({
    couch,
    connected,
    canMaintain,
    details,
    identity,
    localHost,
    batch,
    active,
    actionErrors,
    clearActionError,
    app,
  });
  const core = { couch, client, canMaintain };

  const read = async (id: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const next =
      id === "app"
        ? await app.localAction({ op: "read" })
        : await apiJson<UpdateState>(couch, updatePath("", id), {
            signal,
          });
    signal.throwIfAborted();
    if (id !== "app") client.setQueryData(["updates", id], next);
    clearActionError(id, next);
    return next;
  };
  const install = async (
    item: BatchItem,
    interrupt: boolean,
    signal: AbortSignal
  ) => {
    const current = await read(item.id, signal);
    if (current.version === item.version) return;
    if (current.status !== "ready" || current.available !== item.version)
      throw new Error("The available update changed. Check again.");
    try {
      const next =
        item.id === "app"
          ? await app.localAction({
              op: "install",
              version: item.version,
              interrupt,
            })
          : await apiSend<UpdateState>(
              couch,
              `${updatePath("/install", item.id)}${interrupt ? "&interrupt=1" : ""}`,
              { version: item.version }
            );
      if (next.error) throw new Error(next.error);
    } catch (reason) {
      if (
        item.id === "app" ||
        reason instanceof ApiError ||
        !(reason instanceof TypeError || reason instanceof DOMException)
      )
        throw reason;
    }
  };
  const confirm = async (item: BatchItem, signal: AbortSignal) => {
    const startedAt = item.startedAt ?? Date.now();
    while (true) {
      let next: UpdateState | undefined;
      try {
        // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
        next = await read(item.id, signal);
      } catch (reason) {
        if (
          signal.aborted ||
          (reason instanceof ApiError && [401, 403].includes(reason.status))
        )
          throw reason;
      }
      if (next?.version === item.version) return;
      if (next?.error) throw new Error(next.error);
      const last = next?.automatic?.last;
      if (
        last &&
        last.at >= startedAt &&
        ["failed", "rolled-back"].includes(last.outcome)
      )
        throw new Error(last.error ?? `Couch ${item.version} did not start.`);
      if (Date.now() - startedAt >= restartTimeout) break;
      // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
      await pause(signal);
    }
    throw new Error(
      `Couch ${item.version} didn't come back. Look at that device, then try again.`
    );
  };
  const execute = async (initial: UpdateBatch) => {
    if (runner.current) return;
    runner.current = true;
    setRunning(true);
    const signal = lifetime.current.signal;
    try {
      const error = await runUpdateBatch(initial, {
        signal,
        save: (next) => saveUpdateBatch(localStorage, storageKey, next),
        changed: updateBatch,
        helpers: (resume, startedAt) =>
          checkMediaTools(core, {
            resume,
            startedAt,
            previousCheck: initial.helperCheckedAt,
            signal,
          }),
        install: (item, interrupt) => install(item, interrupt, signal),
        confirm: (item) => confirm(item, signal),
      });
      if (interruption(error)) throw error;
      if (!error && !signal.aborted) {
        clearBatch();
        notice(
          doneText(initial.items),
          initial.helpers === "skipped"
            ? "The media tools weren't checked"
            : undefined
        );
      }
    } finally {
      runner.current = false;
      if (!lifetime.current.signal.aborted) setRunning(false);
    }
  };

  const goOn = useEffectEvent((isOnline: boolean, mayMaintain: boolean) => {
    if (runner.current || !batch) return;
    if (!batchActive(batch)) {
      if (
        batch.helpers !== "failed" &&
        !batch.items.some((item) => item.status === "failed")
      )
        clearBatch();
      return;
    }
    const needsServer =
      !["updated", "skipped"].includes(batch.helpers) ||
      batch.items.some(
        (item) => item.id !== "app" && item.status !== "updated"
      );
    if (needsServer && identity && !mayMaintain) {
      const stopped: UpdateBatch = {
        ...batch,
        helpers: "failed",
        helperError: "Only an admin can finish updating these devices.",
      };
      try {
        saveUpdateBatch(localStorage, storageKey, stopped);
      } catch {}
      updateBatch(stopped);
      return;
    }
    if (needsServer && (!mayMaintain || !isOnline)) return;
    void execute(batch).catch(ignore);
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- An update that was under way goes on once Core and this device can.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- The browser's storage may hold an update that is done, and says so here.
    if (!running) goOn(connected, canMaintain);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each step of an update is another batch.
  }, [batch, canMaintain, connected, running]);

  const checkTarget = async (
    target: UpdateCenterTarget,
    startedAt: number,
    signal: AbortSignal
  ): Promise<UpdateState["status"]> => {
    try {
      let next: UpdateState;
      if (target.local) next = await app.localAction({ op: "check" });
      else {
        next = await apiSend<UpdateState>(
          couch,
          updatePath("/check", target.id)
        );
        signal.throwIfAborted();
        client.setQueryData(["updates", target.id], next);
        setActionErrors((errors) => ({
          ...errors,
          [target.id]: undefined,
        }));
      }
      while (activeState(next)) {
        if (Date.now() - startedAt > batchLifetime)
          throw new Error("Still checking for updates. Try again later.");
        // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
        await pause(signal);
        // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
        next = await read(target.id, signal);
      }
      if (next.error || next.status === "error") {
        setActionErrors((errors) => ({
          ...errors,
          [target.id]: next.error ?? "Couldn't check for updates.",
        }));
        return "error";
      }
      return next.status;
    } catch (error) {
      setActionErrors((errors) => ({
        ...errors,
        [target.id]: errorText(error),
      }));
      return "error";
    }
  };
  const check = async () => {
    if (checkingRef.current || runner.current || active) return;
    clearBatch();
    checkingRef.current = true;
    setChecking(true);
    setHelperActionError(undefined);
    const signal = lifetime.current.signal,
      startedAt = Date.now();
    const checkTools = async () => {
      try {
        await checkMediaTools(core, { resume: false, startedAt, signal });
        return "up-to-date";
      } catch (error) {
        setHelperActionError(errorText(error));
        return "error";
      }
    };
    try {
      const found = await Promise.all([
        ...targets.map((target) => checkTarget(target, startedAt, signal)),
        ...(canMaintain ? [checkTools()] : []),
      ]);
      if (!found.includes("error") && !signal.aborted) {
        const tools =
          canMaintain &&
          client.getQueryData<HelperUpdates>(["updates", "helpers"]);
        if (tools && tools.items.some((item) => item.status === "updated"))
          notice("Media tools updated");
        else if (found.every((status) => status === "up-to-date"))
          notice("Everything is up to date");
      }
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  };
  const update = async (ids: string[], interrupt = false) => {
    if (runner.current || checkingRef.current || batchActive(batchRef.current))
      return;
    setHelperActionError(undefined);
    const next = createUpdateBatch(targets, ids, canMaintain, interrupt);
    if (!next.items.length && next.helpers === "updated") return;
    checkingRef.current = true;
    try {
      if (canMaintain) {
        try {
          const before = await apiJson<HelperUpdates>(
            couch,
            "/api/updates/helpers",
            {
              signal: lifetime.current.signal,
            }
          );
          next.helperCheckedAt = before.checkedAt;
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 404) throw error;
          const unsupported =
            "This Couch is too old for this. Update its app first.";
          if (!next.items.length)
            throw new Error(unsupported, { cause: error });
          next.helpers = "skipped";
          next.helperError = unsupported;
        }
      }
      saveUpdateBatch(localStorage, storageKey, next);
    } catch (error) {
      updateBatch({
        ...next,
        helpers: "failed",
        helperError: errorText(error),
      });
      throw error;
    } finally {
      checkingRef.current = false;
    }
    updateBatch(next);
    await execute(next);
  };
  const setChannel = async (id: string, channel: UpdateChannel) => {
    if (runner.current || active || checkingRef.current) return;
    clearBatch();
    if (id === "app") await app.localAction({ op: "channel", channel });
    else {
      if (!canMaintain || !targets.some((target) => target.id === id))
        throw new Error("Choose a connected Couch app.");
      const next = await apiSend<UpdateState>(
        couch,
        updatePath("/channel", id),
        {
          channel,
        }
      );
      client.setQueryData(["updates", id], next);
    }
  };
  const value: UpdateCenterValue = {
    targets,
    canMaintain,
    helpers: canMaintain ? helperQuery.data : undefined,
    helperError:
      helperActionError ??
      (helperQuery.error ? errorText(helperQuery.error) : undefined),
    batch,
    busy: running || active,
    checking:
      checking ||
      targets.some((target) => activeState(target.state)) ||
      helperQuery.data?.status === "checking",
    checkFailed:
      !!helperActionError ||
      targets.some((target) => !!actionErrors[target.id]),
    check,
    update,
    setChannel,
  };
  return (
    <UpdateCenterContext.Provider value={value}>
      {children}
    </UpdateCenterContext.Provider>
  );
}

export function UpdateCenterProvider({ children }: PropsWithChildren) {
  const { credentials, details, identity } = useSessionGate();
  const origin =
    credentials?.origin ??
    (typeof location === "undefined" ? "" : location.origin);
  const installation =
    credentials?.installationId ??
    details?.installationId ??
    `local:${deviceId()}`;
  const storageKey = updateBatchKey(origin, installation, deviceId());
  return (
    <UpdateCenterSession
      key={`${storageKey}:${credentials?.token ?? ""}:${identity?.authority ?? ""}`}
      storageKey={storageKey}
    >
      {children}
    </UpdateCenterSession>
  );
}
