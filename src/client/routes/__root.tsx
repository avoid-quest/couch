import { ButtonLink } from "@avoid.quest/ui";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Link,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect } from "react";

import { DidntLoad } from "@/components/Problem";

import type { DeviceIdentity } from "../../shared/devices";
import { AppShell } from "../sections/shell/AppShell";
import { RemotePlayerSession } from "../session/remote-player-session";
import { UpdateCenterProvider } from "../session/update-center";

function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <main id="main" className="px-(--gutter) py-6">
      <DidntLoad
        page
        title="This page didn't load"
        error={error}
        onRetry={reset}
      >
        <ButtonLink variant="ghost" render={<Link to="/" />}>
          Back to Home
        </ButtonLink>
      </DidntLoad>
    </main>
  );
}

function NotFound() {
  const { history } = useRouter();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The router leaves an address that leads nowhere.
  useEffect(() => {
    history.replace("/");
  }, [history]);
  return null;
}

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  identity: DeviceIdentity | null;
  localHost: boolean;
  connected: boolean;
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
