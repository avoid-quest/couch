import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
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
  type UpdateAction,
  type UpdateChannel,
  type UpdateState,
  type UpdateTarget,
} from "../../shared/updates";
import { ApiError, apiJson, apiSend, unpaired } from "../api/client";
import { errorText } from "../error-text";
import { ignore } from "../ignore";
import { notice } from "../toasts";
import { deviceId, useLocalDeviceName } from "./device-id";
import { couchApp } from "./native-context";
import { updateApp } from "./native-updates";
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

const activeState = (state?: UpdateState) =>
  !!state && ["checking", "downloading", "installing"].includes(state.status);
const interval = 1_500;
const idleInterval = 30_000;
const suffix = (id: string) => `?device=${encodeURIComponent(id)}`;
const interruption = (error: unknown) =>
  error instanceof Error &&
  (error.message === UPDATE_INTERRUPTS_PLAYBACK ||
    (error instanceof ApiError &&
      error.status === 409 &&
      error.body.interruptionRequired === true));
async function pause(signal: AbortSignal) {
  signal.throwIfAborted();
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, interval);
  const stop = () => resolve();
  signal.addEventListener("abort", stop, { once: true });
  await promise;
  clearTimeout(timer);
  signal.removeEventListener("abort", stop);
  signal.throwIfAborted();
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
  const name = useLocalDeviceName();
  const [local, setLocal] = useState<UpdateState>();
  const [localError, setLocalError] = useState<string>();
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
  const localRevision = useRef(0);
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

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app says how its own update goes.
  useEffect(() => {
    if (!couchApp?.updates) return;
    let disposed = false;
    const receive = (next: UpdateState) => {
      localRevision.current++;
      setLocal(next);
      setLocalError(undefined);
      clearActionError("app", next);
    };
    const unsubscribe = couchApp.onUpdates(receive);
    const revision = localRevision.current;
    void couchApp.updates().then(
      (found) => {
        if (!disposed && revision === localRevision.current) receive(found);
      },
      (reason: unknown) => {
        if (!disposed && revision === localRevision.current)
          setLocalError(errorText(reason));
      }
    );
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [clearActionError]);

  const discovery = useQuery({
    queryKey: ["updates", "targets"],
    enabled: canMaintain && connected,
    queryFn: ({ signal }) =>
      apiJson<UpdateTarget[]>(couch, "/api/updates/targets", { signal }),
    refetchInterval: active ? interval : idleInterval,
    retry: false,
  });
  const remote = canMaintain
    ? (
        discovery.data ??
        (details?.updates
          ? [{ id: "host", name: details.name, tv: !!details.tvPresentation }]
          : [])
      ).filter(
        (target) =>
          !couchApp?.updates ||
          (target.id !== identity?.device?.id &&
            !(target.id === "host" && localHost))
      )
    : [];
  for (const item of batch?.items ?? []) {
    if (
      canMaintain &&
      item.id !== "app" &&
      !remote.some((target) => target.id === item.id) &&
      item.status !== "updated"
    )
      remote.push({ id: item.id, name: item.name, tv: false });
  }
  const reads = useQueries({
    queries: remote.map((target) => ({
      queryKey: ["updates", target.id],
      enabled: connected,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const next = await apiJson<UpdateState>(
          couch,
          `/api/updates${suffix(target.id)}`,
          {
            signal,
          }
        );
        clearActionError(target.id, next);
        return next;
      },
      refetchInterval: (query: { state: { data: UpdateState | undefined } }) =>
        active || activeState(query.state.data) ? interval : idleInterval,
      retry: false,
    })),
  });
  const helperQuery = useQuery({
    queryKey: ["updates", "helpers"],
    enabled: canMaintain && connected,
    queryFn: ({ signal }) =>
      apiJson<HelperUpdates>(couch, "/api/updates/helpers", { signal }),
    refetchInterval: (query) =>
      active || query.state.data?.status === "checking"
        ? interval
        : idleInterval,
    retry: false,
  });
  const targets: UpdateCenterTarget[] = [
    ...(couchApp?.updates
      ? [
          {
            id: "app",
            name: name ?? "This app",
            tv: couchApp.tvPresentation,
            local: true,
            state: local,
            error: actionErrors.app ?? localError,
          },
        ]
      : []),
    ...remote.map((target, index) => {
      const failed = reads[index]?.error ?? discovery.error;
      return {
        ...target,
        local: false,
        state: reads[index]?.data,
        error:
          actionErrors[target.id] ?? (failed ? errorText(failed) : undefined),
      };
    }),
  ];

  const localAction = async (action: UpdateAction) => {
    if (!couchApp) throw new Error("Only the Couch app can update itself.");
    const revision = localRevision.current;
    const next = await updateApp(couchApp, action);
    if (
      !lifetime.current.signal.aborted &&
      revision === localRevision.current
    ) {
      localRevision.current++;
      setLocal(next);
      setLocalError(undefined);
      clearActionError("app", next);
    }
    return next;
  };
  const read = async (id: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const next =
      id === "app"
        ? await localAction({ op: "read" })
        : await apiJson<UpdateState>(couch, `/api/updates${suffix(id)}`, {
            signal,
          });
    signal.throwIfAborted();
    if (id !== "app") client.setQueryData(["updates", id], next);
    clearActionError(id, next);
    return next;
  };
  const helpers = async (
    resume: boolean,
    startedAt: number,
    previousCheck: number | null | undefined,
    signal: AbortSignal
  ) => {
    if (!canMaintain)
      throw new Error("Only an admin can update this Couch's media tools.");
    let next = resume
      ? await apiJson<HelperUpdates>(couch, "/api/updates/helpers", {
          signal,
        })
      : await apiSend<HelperUpdates>(couch, "/api/updates/helpers/check");
    while (true) {
      signal.throwIfAborted();
      client.setQueryData(["updates", "helpers"], next);
      if (next.status === "done") {
        if (
          resume &&
          (previousCheck === undefined ||
            next.checkedAt === null ||
            next.checkedAt === previousCheck)
        )
          throw new Error("Couldn't check the media tools. Try again.");
        const errors = next.items
          .filter((item) => item.status === "error")
          .map((item) => `${item.name}: ${item.error ?? "Update failed"}`);
        if (errors.length) throw new Error(errors.join("; "));
        return;
      }
      if (next.status !== "checking")
        throw new Error(
          "Media tool maintenance was interrupted. Check again before restarting Couch."
        );
      if (Date.now() - startedAt > batchLifetime)
        throw new Error(
          "Media tools are still updating. Check again before restarting Couch."
        );
      // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
      await pause(signal);
      // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
      next = await apiJson<HelperUpdates>(couch, "/api/updates/helpers", {
        signal,
      });
    }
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
          helpers(resume, startedAt, initial.helperCheckedAt, signal),
        install: async (item, interrupt) => {
          const current = await read(item.id, signal);
          if (current.version === item.version) return;
          if (current.status !== "ready" || current.available !== item.version)
            throw new Error("The available update changed. Check again.");
          try {
            const next =
              item.id === "app"
                ? await localAction({
                    op: "install",
                    version: item.version,
                    interrupt,
                  })
                : await apiSend<UpdateState>(
                    couch,
                    `/api/updates/install${suffix(item.id)}${interrupt ? "&interrupt=1" : ""}`,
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
        },
        confirm: async (item) => {
          const startedAt = item.startedAt ?? Date.now();
          while (true) {
            let next: UpdateState | undefined;
            try {
              // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
              next = await read(item.id, signal);
            } catch (reason) {
              if (
                signal.aborted ||
                (reason instanceof ApiError &&
                  [401, 403].includes(reason.status))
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
              throw new Error(
                last.error ?? `Couch ${item.version} did not start.`
              );
            if (Date.now() - startedAt >= restartTimeout) break;
            // oxlint-disable-next-line no-await-in-loop -- It asks again, a moment later, until this update is done.
            await pause(signal);
          }
          throw new Error(
            `Couch ${item.version} didn't come back. Look at that device, then try again.`
          );
        },
      });
      if (interruption(error)) throw error;
      if (!error && !signal.aborted) {
        clearBatch();
        const [first, ...others] = initial.items;
        const message =
          first && !others.length
            ? `Updated ${first.name}`
            : first
              ? `Updated ${initial.items.length} devices`
              : "Media tools updated";
        notice(
          message,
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

  const check = async () => {
    if (checkingRef.current || runner.current || active) return;
    clearBatch();
    checkingRef.current = true;
    setChecking(true);
    setHelperActionError(undefined);
    const signal = lifetime.current.signal,
      startedAt = Date.now();
    const states: UpdateState[] = [];
    let failed = false;
    try {
      await Promise.all([
        ...targets.map(async (target) => {
          try {
            let next: UpdateState;
            if (target.local) next = await localAction({ op: "check" });
            else {
              next = await apiSend<UpdateState>(
                couch,
                `/api/updates/check${suffix(target.id)}`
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
            states.push(next);
            if (next.error || next.status === "error") {
              failed = true;
              setActionErrors((errors) => ({
                ...errors,
                [target.id]: next.error ?? "Couldn't check for updates.",
              }));
            }
          } catch (error) {
            failed = true;
            setActionErrors((errors) => ({
              ...errors,
              [target.id]: errorText(error),
            }));
          }
        }),
        ...(canMaintain
          ? [
              helpers(false, startedAt, undefined, signal).catch(
                (error: unknown) => {
                  failed = true;
                  setHelperActionError(errorText(error));
                }
              ),
            ]
          : []),
      ]);
      if (!failed && !signal.aborted) {
        const tools =
          canMaintain &&
          client.getQueryData<HelperUpdates>(["updates", "helpers"]);
        if (tools && tools.items.some((item) => item.status === "updated"))
          notice("Media tools updated");
        else if (states.every((state) => state.status === "up-to-date"))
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
    if (id === "app") await localAction({ op: "channel", channel });
    else {
      if (!canMaintain || !targets.some((target) => target.id === id))
        throw new Error("Choose a connected Couch app.");
      const next = await apiSend<UpdateState>(
        couch,
        `/api/updates/channel${suffix(id)}`,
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
