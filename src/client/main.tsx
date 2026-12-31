import "./console-errors";
import { loadReporting, reactErrorOptions } from "./error-reporting";
import { StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { NativeModeGate } from "@/sections/shell/PlaybackDevice";
import { SessionGate, useSessionGate } from "./session/session-context";
import { registerAppShellWorker } from "./register-sw";
import { router } from "./router";
import { listenForKeyPresses } from "./key-presses";
import { loadDeviceId } from "./session/device-id";
import { livePlayback } from "./session/playback-controls";
import { couchApp } from "./session/native-context";
import { catchEarlyTaps, loadPlayer } from "./session/parts";
import { isTvPresentation } from "./session/presentation";
import { StartFailed } from "./StartFailed";
import "./scrolling";
import "./index.css";

document.documentElement.classList.add("dark");
registerAppShellWorker();
// Before anything renders, so it hears each key ahead of the app's own listeners.
listenForKeyPresses();
catchEarlyTaps();
// These are there to play; elsewhere the session knows whether this Device may (session.ts).
if (couchApp || isTvPresentation()) void loadPlayer().catch(() => {});

function SessionRouter() {
  const { queryClient, identity, localHost, connected, state } = useSessionGate();
  const isLive = state ? livePlayback(state) : undefined;
  // beforeLoad and the rendered shell share the live identity. Re-evaluate
  // existing matches after role/revocation/reconnect transitions as well.
  useLayoutEffect(() => {
    void router.invalidate();
  }, [queryClient, identity?.authority, identity?.device?.id, identity?.claimAvailable, connected]);
  return (
    <RouterProvider
      router={router}
      context={{ queryClient, identity, localHost, connected, isLive }}
    />
  );
}

const [hasId] = await Promise.all([
  loadDeviceId().then(
    () => true,
    () => false,
  ),
  // There before anything renders, so it hears of the first error too.
  loadReporting(),
]);
createRoot(document.getElementById("root")!, reactErrorOptions).render(
  <StrictMode>
    {hasId ? (
      <NativeModeGate>
        <SessionGate>
          <SessionRouter />
        </SessionGate>
      </NativeModeGate>
    ) : (
      <StartFailed />
    )}
  </StrictMode>,
);
