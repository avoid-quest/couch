import { useCallback, useEffect, useState } from "react";

import { useStateFor } from "@/state-for";

import type { ConnectionInfo } from "../../shared/protocol";
import { failed } from "../toasts";
import { couchApp } from "./native-context";
import type { Credentials } from "./session";

export function useLocalHost(
  localHost: boolean,
  setCredentials: (credentials: Credentials) => void
) {
  const [host, setHost] = useState<ConnectionInfo | null>(null);
  const [hostAttempt, setHostAttempt] = useState(0);
  const [booting, setBooting] = useStateFor(
    `${localHost} ${hostAttempt}`,
    () => localHost
  );

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app says when this computer's addresses change.
  useEffect(() => {
    if (localHost)
      return couchApp?.onAddresses((urls) =>
        setHost((current) => (current ? { ...current, urls } : current))
      );
  }, [localHost]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app starts Core on this computer, and says where it is.
  useEffect(() => {
    if (!localHost || !couchApp) return;
    let disposed = false;
    void couchApp
      .connection()
      .then((info) => {
        if (disposed) return;
        setHost(info);
        setCredentials({ origin: info.origin, token: info.token });
      })
      .catch((reason: unknown) => {
        if (!disposed) failed("Couch didn't start", reason);
      })
      .finally(() => {
        if (!disposed) setBooting(false);
      });
    return () => {
      disposed = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again asks the app anew.
  }, [localHost, hostAttempt, setBooting, setCredentials]);

  const retryHost = useCallback(
    () => setHostAttempt((attempt) => attempt + 1),
    []
  );
  return { host, retryHost, booting };
}
