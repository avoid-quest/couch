import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NotSaved, Problem } from "@/components/Problem";
import { apiSend, type ApiCredentials } from "@/api/client";
import { airplayQuery } from "@/api/settings";
import { SettingsRow, SettingsSection, SwitchRow } from "@/components/SettingsRow";
import { Button } from "@avoid.quest/ui";
import type { AirPlayAvailability, AirPlayState } from "../../../../shared/airplay";
import { Confirm } from "@/components/Confirm";

/** The Couch receives AirPlay sound as a shared source; only an admin turns it on. */
export function AirPlaySettings({
  availability,
  credentials,
  connected,
  administrator,
}: {
  availability?: AirPlayAvailability;
  credentials: ApiCredentials | null;
  connected: boolean;
  administrator: boolean;
}) {
  if (!availability || availability === "unsupported" || !administrator || !credentials)
    return null;
  return <AirPlayControls credentials={credentials} connected={connected} />;
}

function AirPlayControls({
  credentials,
  connected,
}: {
  credentials: ApiCredentials;
  connected: boolean;
}) {
  const client = useQueryClient();
  const query = useQuery({ ...airplayQuery(credentials), enabled: connected });
  const saved = (result: AirPlayState) =>
    client.setQueryData(airplayQuery(credentials).queryKey, result);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<AirPlayState>(credentials, "/api/settings/airplay", { enabled }),
    onSuccess: saved,
  });
  const askCode = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<AirPlayState>(credentials, "/api/settings/airplay/ask-code", { enabled }),
    onSuccess: saved,
  });
  const [renewing, setRenewing] = useState(false);
  const renew = useMutation({
    mutationFn: () => apiSend<AirPlayState>(credentials, "/api/settings/airplay/code", {}),
    onSuccess: saved,
  });
  const state = query.data;
  const usable = !!state && state.status !== "unsupported" && state.status !== "unavailable";
  const status = !state
    ? null
    : state.status === "receiving"
      ? `${state.sender} is sending sound. It plays on this Couch by itself.`
      : state.status === "ready"
        ? `Ready. On an iPhone, iPad or Mac, choose ${state.name} in AirPlay.`
        : state.status === "starting"
          ? "Starting AirPlay…"
          : state.status === "waiting"
            ? "Waiting for Share on network, in Network."
            : null;
  // Off where it can't run: another platform hides it, a build or computer without the receiver says why in one line.
  if (state?.status === "unsupported" && !state.enabled) return null;
  if (state?.status === "unavailable" && !state.enabled)
    return (
      <SettingsSection>
        <SettingsRow label="AirPlay" description={state.error} />
      </SettingsSection>
    );
  return (
    <SettingsSection title="AirPlay" data-tv-local-only>
      <SwitchRow
        label="Receive AirPlay"
        description={
          <span role="status">
            {status ?? "Sound from an iPhone, iPad or Mac plays here, a few seconds later."}
          </span>
        }
        problem={
          toggle.error ? (
            <NotSaved save={toggle} />
          ) : query.error ? (
            <Problem what="AirPlay didn't load." error={query.error} onRetry={query.refetch} />
          ) : (
            <Problem error={state?.error} />
          )
        }
        checked={toggle.isPending ? toggle.variables : (state?.enabled ?? false)}
        disabled={
          !connected ||
          !state ||
          (!usable && !state.enabled) ||
          toggle.isPending ||
          askCode.isPending ||
          renew.isPending
        }
        onCheckedChange={(enabled) => toggle.mutate(enabled)}
      />
      {state?.enabled && usable && (
        <SwitchRow
          label="Ask for a code"
          description="Off: anyone on your network can play here."
          problem={<NotSaved save={askCode} />}
          checked={askCode.isPending ? askCode.variables : state.askCode}
          disabled={!connected || toggle.isPending || askCode.isPending || renew.isPending}
          onCheckedChange={(enabled) => askCode.mutate(enabled)}
        />
      )}
      {state?.enabled && usable && state.askCode && (
        <SettingsRow
          label="Code"
          description="A device asks for it the first time it plays here."
          problem={<Problem what="Couldn't change the code." error={renew.error} />}
        >
          <span className="text-body tabular-nums">{state.code}</span>
          {/* It takes the focus back when the dialog closes, so it stays enabled while the change is sent. */}
          <Button
            variant="secondary"
            disabled={!connected || toggle.isPending || askCode.isPending}
            onClick={() => setRenewing(true)}
          >
            {renew.isPending ? "Changing…" : "New code"}
          </Button>
          <Confirm
            data-tv-local-only
            open={renewing}
            title="Change the AirPlay code?"
            description={`AirPlay restarts now${state?.sender ? `, so ${state.sender} stops playing here` : ""}. Every device that played here before must enter the new code the next time.`}
            verb="Change the code"
            busy={!connected || renew.isPending}
            onCancel={() => setRenewing(false)}
            onConfirm={() => {
              setRenewing(false);
              renew.mutate();
            }}
          />
        </SettingsRow>
      )}
    </SettingsSection>
  );
}
