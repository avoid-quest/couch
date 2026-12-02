import "./console-errors";
import { reactErrorOptions } from "./sentry";
import { StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { LucideProvider } from "lucide-react";
import { NativeModeGate } from "@/sections/shell/PlaybackDevice";
import { SessionGate, useSessionGate } from "./session/session-context";
import { registerAppShellWorker } from "./register-sw";
import { router } from "./router";
import { listenForKeyPresses } from "./key-presses";
import "./index.css";

document.documentElement.classList.add("dark");
registerAppShellWorker();
// Before anything renders, so it hears each key ahead of the app's own listeners.
listenForKeyPresses();

function SessionRouter() {
  const { queryClient, identity, localHost, connected } = useSessionGate();
  // beforeLoad and the rendered shell share the live identity. Re-evaluate
  // existing matches after role/revocation/reconnect transitions as well.
  useLayoutEffect(() => {
    void router.invalidate();
  }, [queryClient, identity?.authority, identity?.device?.id, identity?.claimAvailable, connected]);
  return (
    <RouterProvider router={router} context={{ queryClient, identity, localHost, connected }} />
  );
}

createRoot(document.getElementById("root")!, reactErrorOptions).render(
  <StrictMode>
    {/* Every icon is drawn at one stroke, 1.5 (docs/design.md, Icons). */}
    <LucideProvider strokeWidth={1.5}>
      <NativeModeGate>
        <SessionGate
          upNext={(targetDeviceId) =>
            void router.navigate({ to: "/now", search: { queue: true, targetDeviceId } })
          }
        >
          <SessionRouter />
        </SessionGate>
      </NativeModeGate>
    </LucideProvider>
  </StrictMode>,
);
