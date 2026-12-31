import {
  createRootRouteWithContext,
  Link,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import type { DeviceIdentity } from "../../shared/devices";
import { useEffect } from "react";
import { AppShell } from "../sections/shell/AppShell";
import { RemotePlayerSession } from "../session/remote-player-session";
import { UpdateCenterProvider } from "../session/update-center";
import { DidntLoad } from "@/components/Problem";
import { ButtonLink } from "@/components/ButtonLink";

function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <main id="main" className="px-(--gutter) py-6">
      <DidntLoad page title="This page didn't load" error={error} onRetry={reset}>
        <ButtonLink variant="ghost" render={<Link to="/" />}>
          Back to Home
        </ButtonLink>
      </DidntLoad>
    </main>
  );
}

// Unknown addresses behave like the old client: land on Home.
function NotFound() {
  const router = useRouter();
  useEffect(() => {
    router.history.replace("/");
  }, []);
  return null;
}

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  identity: DeviceIdentity | null;
  localHost: boolean;
  connected: boolean;
  /** Whether this window looks at a Live, once Core has said what plays. */
  isLive: boolean | undefined;
}>()({
  component: () => (
    <UpdateCenterProvider>
      <RemotePlayerSession>
        <AppShell />
      </RemotePlayerSession>
    </UpdateCenterProvider>
  ),
  errorComponent: RootError,
  notFoundComponent: NotFound,
});
