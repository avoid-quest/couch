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
import { Button } from "@avoid.quest/ui";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ButtonLink";

function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <main id="main" className="px-(--gutter) py-6">
      <Alert variant="destructive">
        <AlertDescription>
          {error instanceof Error ? error.message : String(error)}
        </AlertDescription>
        <div className="col-span-full flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={reset}>
            Try again
          </Button>
          <ButtonLink variant="ghost" size="sm" render={<Link to="/" />}>
            Back to Couch
          </ButtonLink>
        </div>
      </Alert>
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
