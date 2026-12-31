import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NotSaved, Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Switch,
} from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { startupQuery } from "@/api/settings";
import type { StartupState } from "../../../../shared/startup";
import type { ApiCredentials } from "@/api/client";

type Props = { credentials: ApiCredentials; connected: boolean };

export function StartupSettings({ credentials, connected }: Props) {
  const queryClient = useQueryClient();
  const startup = useQuery({ ...startupQuery(credentials), enabled: connected });
  const state = startup.data;
  const saving = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<StartupState>(credentials, "/api/settings/startup", { enabled }),
    onSuccess: (result) => {
      queryClient.setQueryData(startupQuery(credentials).queryKey, result);
    },
  });
  const fullscreen =
    state && (state.fullscreenAtLaunch ? "Opens fullscreen." : "Opens in a window.");

  return (
    <>
      <SettingsRow
        label="Start on boot"
        description={
          <>
            <span data-startup-mode>
              {state?.enabled ? "Couch starts automatically." : "Login screen at boot."}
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
      >
        <Switch
          size="sm"
          aria-label="Start on boot"
          checked={saving.isPending ? saving.variables : !!state?.enabled}
          disabled={!connected || !state || saving.isPending}
          onCheckedChange={(enabled) => saving.mutate(enabled)}
        />
      </SettingsRow>
      <Collapsible>
        <CollapsibleTrigger
          render={<Button variant="ghost" className="-ml-2.5 text-muted-foreground" />}
        >
          Startup recovery
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2 text-sm text-muted-foreground">
          Over SSH: <code>sudo couch-session autostart enable</code>, then{" "}
          <code>sudo systemctl restart lightdm</code>. For logs and restarts:{" "}
          <code>sudo couch-session logs</code>, <code>sudo couch-session restart</code>.
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}
