import { useEffect, type RefObject } from "react";

import type { DeviceIdentity } from "../../shared/devices";
import { answerOf } from "../api/client";
import { ignore } from "../ignore";
import { isConnectionDetails, type knownConnection } from "./connection";
import { sameCredentials } from "./same-session";
import type { Credentials } from "./session";

export function useIdentityCheck({
  credentials,
  currentCredentials,
  socket,
  isConnected,
  devicesVersion,
  setConnectionDetails,
  setIdentity,
}: {
  credentials: Credentials | null;
  currentCredentials: RefObject<Credentials | null>;
  socket: RefObject<WebSocket | null>;
  isConnected: boolean;
  devicesVersion: number | undefined;
  setConnectionDetails: (known: ReturnType<typeof knownConnection>) => void;
  setIdentity: (identity: DeviceIdentity) => void;
}) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says who this device is, and again once a device was changed.
  useEffect(() => {
    if (!isConnected || !credentials) return;
    const controller = new AbortController();
    void (async () => {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(4_000),
      ]);
      const discovery = await fetch(`${credentials.origin}/api/connection`, {
        signal,
        redirect: "error",
      });
      if (!discovery.ok) return;
      const next: unknown = await discovery.json();
      if (
        controller.signal.aborted ||
        !isConnectionDetails(next) ||
        !sameCredentials(credentials, currentCredentials.current)
      )
        return;
      setConnectionDetails({ origin: credentials.origin, details: next });
      if (
        credentials.installationId &&
        next.installationId !== credentials.installationId
      ) {
        socket.current?.close(4001, "Pair again");
        return;
      }
      const response = await fetch(`${credentials.origin}/api/devices/me`, {
        headers: { Authorization: `Bearer ${credentials.token}` },
        signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        socket.current?.close(4001, "Pair again");
        return;
      }
      if (!response.ok) return;
      const caller = await answerOf<DeviceIdentity>(response);
      if (
        !controller.signal.aborted &&
        sameCredentials(credentials, currentCredentials.current)
      )
        setIdentity(caller);
    })().catch(ignore);
    return () => controller.abort();
  }, [
    credentials,
    currentCredentials,
    socket,
    isConnected,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each change of a device counts up this version.
    devicesVersion,
    setConnectionDetails,
    setIdentity,
  ]);
}
