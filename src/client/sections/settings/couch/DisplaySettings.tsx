import { Button } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { apiSend, type ApiCredentials } from "@/api/client";
import { displayQuery } from "@/api/settings";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, Problem } from "@/components/Problem";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";

import type { DisplayState } from "../../../../shared/display";

export function DisplaySettings({
  credentials,
  connected,
}: {
  credentials: ApiCredentials;
  connected: boolean;
}) {
  const queryClient = useQueryClient();
  const display = useQuery({
    ...displayQuery(credentials),
    enabled: connected,
  });
  const changeMutation = useMutation({
    mutationFn: ({
      op,
      ...body
    }: {
      op: string;
      output?: string;
      token?: string;
    }) => apiSend<DisplayState>(credentials, `/api/display/${op}`, body),
    onSuccess: (result) =>
      queryClient.setQueryData(displayQuery(credentials).queryKey, result),
  });
  const state = connected ? display.data : undefined;
  const pending = changeMutation.isPending;
  const problem = (
    <Problem what="Couldn't change the screen." error={changeMutation.error} />
  );
  const expiresAt = state?.preview?.expiresAt;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  const change = (op: string, body: { output?: string; token?: string }) => {
    if (connected && !pending) changeMutation.mutate({ op, ...body });
  };

  return (
    <SettingsSection
      title="Screen"
      description="Try a screen, then confirm within 20 seconds. Resolution and refresh rate stay the same."
    >
      {connected && display.isPending && <SettingsRowsSkeleton />}
      {state?.outputs.map((output) => (
        <SettingsRow
          key={output.id}
          label={output.name}
          description={[
            state.current === output.id && "Current",
            state.saved === output.id && "Saved",
            !output.connected
              ? "Disconnected"
              : !output.width
                ? "Off in desktop settings"
                : `${output.width} × ${output.height}${output.refresh === null ? "" : `, ${output.refresh} Hz`}`,
          ]
            .filter(Boolean)
            .join(", ")}
          problem={
            !state.preview &&
            changeMutation.variables?.op === "preview" &&
            changeMutation.variables.output === output.id &&
            problem
          }
        >
          <Button
            variant="secondary"
            aria-label={`Try ${output.name}`}
            disabled={
              !connected ||
              pending ||
              !!state.preview ||
              !output.connected ||
              !output.width
            }
            onClick={() => change("preview", { output: output.id })}
          >
            Try
          </Button>
        </SettingsRow>
      ))}
      {state?.preview && (
        <SettingsRow
          role="status"
          label="Keep this screen?"
          description={`Reverting in ${Math.max(0, Math.ceil((state.preview.expiresAt - now) / 1_000))} s.`}
          problem={problem}
        >
          <Button
            disabled={pending || !connected}
            onClick={() => change("confirm", { token: state.preview!.token })}
          >
            Keep
          </Button>
          <Button
            variant="secondary"
            disabled={pending || !connected}
            onClick={() => change("cancel", { token: state.preview!.token })}
          >
            Revert
          </Button>
        </SettingsRow>
      )}
      {state?.notice && (
        <p role="status" className="text-muted-foreground text-sm">
          {state.notice}
        </p>
      )}
      {display.error && (
        <DidntLoad
          title="The screens didn't load"
          error={display.error}
          onRetry={display.refetch}
        />
      )}
    </SettingsSection>
  );
}
