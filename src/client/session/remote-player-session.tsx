import { useLocation } from "@tanstack/react-router";
import { useEffect, type PropsWithChildren } from "react";

import { ignore } from "../ignore";
import { SessionGateContext } from "./gate-context";
import { readPlayerSearch, remotePlayerSession } from "./player-control";
import { useSessionGate } from "./session-context";

export function RemotePlayerSession({ children }: PropsWithChildren) {
  const session = useSessionGate();
  const { pathname, search } = useLocation();
  const { targetDeviceId } = readPlayerSearch(search);
  const remote =
    pathname === "/remote" || (pathname === "/now" && !!targetDeviceId);
  const { command, connected } = session;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core takes the TV back from a remote that is left.
  useEffect(() => {
    if (remote)
      return () =>
        void command({ type: "control", deviceId: null }).catch(ignore);
  }, [remote, command]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core hands a remote the TV it was opened for.
  useEffect(() => {
    if (pathname === "/now" && targetDeviceId && connected)
      void command({ type: "control", deviceId: targetDeviceId }).catch(ignore);
  }, [pathname, targetDeviceId, connected, command]);
  return (
    <SessionGateContext.Provider
      value={
        pathname === "/now" && targetDeviceId
          ? remotePlayerSession(session, targetDeviceId)
          : session
      }
    >
      {children}
    </SessionGateContext.Provider>
  );
}
