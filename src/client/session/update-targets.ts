import { useQueries, useQuery } from "@tanstack/react-query";

import type { HelperUpdates } from "../../shared/helper-updates";
import type { UpdateState, UpdateTarget } from "../../shared/updates";
import { apiJson, type unpaired } from "../api/client";
import { errorText } from "../error-text";
import type { useAppUpdates } from "./app-updates";
import { useLocalDeviceName } from "./device-id";
import { couchApp } from "./native-context";
import type { SessionGateValue } from "./session-context";
import type { UpdateBatch } from "./update-batch";
import type { UpdateCenterTarget } from "./update-center";
import { activeState, idleInterval, interval, updatePath } from "./update-pace";

type Known = Pick<SessionGateValue, "details" | "identity" | "localHost"> & {
  canMaintain: boolean;
  batch: UpdateBatch | null;
};

function remoteTargets(
  found: UpdateTarget[] | undefined,
  { canMaintain, details, identity, localHost, batch }: Known
): UpdateTarget[] {
  if (!canMaintain) return [];
  const host = details?.updates
    ? [{ id: "host", name: details.name, tv: !!details.tvPresentation }]
    : [];
  const isThisApp = ({ id }: UpdateTarget) =>
    id === identity?.device?.id || (id === "host" && localHost);
  const remote = (found ?? host).filter(
    (target) => !couchApp?.updates || !isThisApp(target)
  );
  for (const { id, name, status } of batch?.items ?? []) {
    if (
      id !== "app" &&
      status !== "updated" &&
      !remote.some((target) => target.id === id)
    )
      remote.push({ id, name, tv: false });
  }
  return remote;
}

export function useUpdateTargets({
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
  app: { local, localError },
}: Known & {
  couch: typeof unpaired;
  connected: boolean;
  active: boolean;
  actionErrors: Record<string, string | undefined>;
  clearActionError: (id: string, next: UpdateState) => void;
  app: ReturnType<typeof useAppUpdates>;
}) {
  const name = useLocalDeviceName();
  const discovery = useQuery({
    queryKey: ["updates", "targets"],
    enabled: canMaintain && connected,
    queryFn: ({ signal }) =>
      apiJson<UpdateTarget[]>(couch, "/api/updates/targets", { signal }),
    refetchInterval: active ? interval : idleInterval,
    retry: false,
  });
  const remote = remoteTargets(discovery.data, {
    canMaintain,
    details,
    identity,
    localHost,
    batch,
  });
  const reads = useQueries({
    queries: remote.map((target) => ({
      queryKey: ["updates", target.id],
      enabled: connected,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const next = await apiJson<UpdateState>(
          couch,
          updatePath("", target.id),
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
  return { targets, helperQuery };
}
