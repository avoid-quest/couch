import type { DeviceSummary } from "../../shared/protocol";
import type { SessionGateValue } from "./session-context";

export function readPlayerSearch(search: Record<string, unknown>): {
  queue?: boolean;
  targetDeviceId?: string;
} {
  return {
    queue: search.queue === true || search.queue === "true" ? true : undefined,
    targetDeviceId:
      typeof search.targetDeviceId === "string" &&
      /^[A-Za-z0-9_-]{43}$/u.test(search.targetDeviceId)
        ? search.targetDeviceId
        : undefined,
  };
}

const isShared = ({ sharing }: DeviceSummary) =>
  !!(sharing?.audio || sharing?.video);

function statusOf(
  target: DeviceSummary | undefined,
  isConnected: boolean,
  isSelected: boolean
) {
  if (!isConnected) return "Reconnecting to Couch…";
  if (!target) return "This TV is gone.";
  if (!target.online) return `${target.name} is offline.`;
  if (!isShared(target)) return `${target.name} is private.`;
  return isSelected
    ? `Controlling ${target.name}`
    : "Select this TV again in Remote.";
}

export function remotePlayerSession(
  session: SessionGateValue,
  targetDeviceId: string
): SessionGateValue {
  const state = session.state;
  const target = state?.devices?.find(
    (device) => device.id === targetDeviceId && device.tv
  );
  const matches =
    !!state &&
    state.controlling === targetDeviceId &&
    (!state.playback ||
      !!state.outputs?.some((output) => output.deviceId === targetDeviceId));
  const ready =
    session.connected && matches && !!target?.online && isShared(target);
  const status = statusOf(target, session.connected, matches);
  const run: SessionGateValue["run"] = (action) =>
    ready ? session.run(action, targetDeviceId) : Promise.resolve(false);
  return {
    ...session,
    state: matches ? state : null,
    connected: ready,
    playerTarget: { id: targetDeviceId, status },
    run,
    command: (action) =>
      ready
        ? session.command(action, targetDeviceId)
        : Promise.reject(new Error(status)),
  };
}
