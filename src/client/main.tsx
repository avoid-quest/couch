import { RouterProvider } from "@tanstack/react-router";

import "./console-errors";
import { StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";

import { NativeModeGate } from "@/sections/shell/PlaybackDevice";

import { loadReporting, reactErrorOptions } from "./error-reporting";
import { ignore } from "./ignore";
import { listenForKeyPresses } from "./key-presses";
import { registerAppShellWorker } from "./register-sw";
import { router } from "./router";
import { loadDeviceId } from "./session/device-id";
import { couchApp } from "./session/native-context";
import { catchEarlyTaps, loadPlayer } from "./session/parts";
import { livePlayback } from "./session/playback-controls";
import { isTvPresentation } from "./session/presentation";
import { SessionGate, useSessionGate } from "./session/session-context";
import { StartFailed } from "./StartFailed";
import "./scrolling";

import "./index.css";

document.documentElement.classList.add("dark");
registerAppShellWorker();
listenForKeyPresses();
catchEarlyTaps();
if (couchApp || isTvPresentation()) void loadPlayer().catch(ignore);

function SessionRouter() {
  const { queryClient, identity, localHost, connected, state } =
    useSessionGate();
  const isLive = state ? livePlayback(state) : undefined;
  const viewer = JSON.stringify([
    identity?.authority,
    identity?.device?.id,
    identity?.claimAvailable,
    connected,
  ]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The router asks its routes again who this is and what they may show.
  useLayoutEffect(() => {
    void router.invalidate();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another Couch or another person gets other answers.
  }, [queryClient, viewer]);
  return (
    <RouterProvider
      router={router}
      context={{ identity, localHost, connected, isLive }}
    />
  );
}

const [hasId] = await Promise.all([
  loadDeviceId().then(
    () => true,
    () => false
  ),
  loadReporting(),
]);
const root = document.getElementById("root");
if (!root) throw new Error("This page has no place for Couch.");
createRoot(root, reactErrorOptions).render(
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
  </StrictMode>
);
