import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiSend } from "@/api/client";
import type { ApiCredentials } from "@/api/client";
import { startupQuery } from "@/api/settings";
import { NotSaved, Problem } from "@/components/Problem";
import { SwitchRow } from "@/components/SettingsRow";

import type { StartupState } from "../../../../shared/startup";

type Props = { credentials: ApiCredentials; connected: boolean };

export function StartupSettings({ credentials, connected }: Props) {
  const queryClient = useQueryClient();
  const startup = useQuery({
    ...startupQuery(credentials),
    enabled: connected,
  });
  const state = startup.data;
  const saving = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<StartupState>(credentials, "/api/settings/startup", { enabled }),
    onSuccess: (result) => {
      queryClient.setQueryData(startupQuery(credentials).queryKey, result);
    },
  });
  const fullscreen =
    state &&
    (state.fullscreenAtLaunch ? "Opens fullscreen." : "Opens in a window.");

  return (
    <>
      <SwitchRow
        label="Start on boot"
        description={
          <>
            <span data-startup-mode>
              {state?.enabled
                ? "Couch starts automatically."
                : "Login screen at boot."}
            </span>{" "}
            {fullscreen}
          </>
        }
        problem={
          saving.error ? (
            <NotSaved save={saving} />
          ) : (
            <Problem
              what="This setting didn't load."
              error={startup.error}
              onRetry={startup.refetch}
            />
          )
        }
        checked={saving.isPending ? saving.variables : !!state?.enabled}
        disabled={!connected || !state || saving.isPending}
        onCheckedChange={(enabled) => saving.mutate(enabled)}
      />
      <Collapsible>
        <CollapsibleTrigger
          render={<Button variant="ghost" tone="muted" className="-ml-2.5" />}
        >
          Startup recovery
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className="text-muted-foreground pt-2 text-sm">
            Over SSH: <code>sudo couch-session autostart enable</code>, then{" "}
            <code>sudo systemctl restart lightdm</code>. For logs and restarts:{" "}
            <code>sudo couch-session logs</code>,{" "}
            <code>sudo couch-session restart</code>.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}
