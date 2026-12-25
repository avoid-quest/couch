import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSend, type ApiCredentials } from "@/api/client";
import { airplayQuery } from "@/api/settings";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@avoid.quest/ui";
import { ADMIN_ONLY } from "@/copy";
import type { AirPlayAvailability, AirPlayState } from "../../../../shared/airplay";
import { Confirm } from "@/components/Confirm";

/** The Couch receives AirPlay sound as a shared source; only an admin turns it on. */
export function AirPlaySettings({
  availability,
  credentials,
  connected,
  administrator,
  couch,
}: {
  availability?: AirPlayAvailability;
  credentials: ApiCredentials | null;
  connected: boolean;
  administrator: boolean;
  couch: string;
}) {
  if (!availability || availability === "unsupported") return null;
  const description = `Play sound from an iPhone, iPad or Mac on this network through ${couch}. It appears in Shared sources while a device plays.`;
  if (!administrator || !credentials)
    return availability === "unavailable" ? (
      <SettingsSection>
        <SettingsRow
          label="AirPlay"
          description="The AirPlay receiver isn't available on this Couch."
        />
      </SettingsSection>
    ) : (
      <SettingsSection title="AirPlay" description={description}>
        <SettingsRow label="Receive AirPlay" description={ADMIN_ONLY} />
      </SettingsSection>
    );
  return (
    <AirPlayControls credentials={credentials} connected={connected} description={description} />
  );
}

function AirPlayControls({
  credentials,
  connected,
  description,
}: {
  credentials: ApiCredentials;
  connected: boolean;
  description: string;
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
      ? `${state.sender} is sending sound. Playback starts automatically on this Couch.`
      : state.status === "ready"
        ? `Ready. On your device, choose ${state.name} in AirPlay${state.askCode ? ` and enter ${state.code} the first time` : ""}.`
        : state.status === "starting"
          ? "Starting AirPlay…"
          : state.status === "waiting"
            ? "Waiting for Share on network. AirPlay listens only while this Couch is shared on the network."
            : null;
  const failure =
    state?.error ??
    query.error?.message ??
    toggle.error?.message ??
    askCode.error?.message ??
    renew.error?.message;
  // Off where it can't run: another platform hides it, a build or computer without the receiver says why in one line.
  if (state?.status === "unsupported" && !state.enabled) return null;
  if (state?.status === "unavailable" && !state.enabled)
    return (
      <SettingsSection>
        <SettingsRow label="AirPlay" description={state.error} />
      </SettingsSection>
    );
  return (
    <SettingsSection title="AirPlay" description={description} data-tv-local-only>
      <SettingsRow
        label="Receive AirPlay"
        description={
          <span role="status">
            {status ?? "Sound only. It plays a few seconds behind the sending device."}
          </span>
        }
      >
        <Switch
          size="sm"
          aria-label="Receive AirPlay"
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
      </SettingsRow>
      {state?.enabled && usable && (
        <SettingsRow
          label="Ask for a code"
          description="Off: any device on your network can play here without a code."
        >
          <Switch
            size="sm"
            aria-label="Ask for a code"
            checked={askCode.isPending ? askCode.variables : state.askCode}
            disabled={!connected || toggle.isPending || askCode.isPending || renew.isPending}
            onCheckedChange={(enabled) => askCode.mutate(enabled)}
          />
        </SettingsRow>
      )}
      {state?.enabled && usable && state.askCode && (
        <SettingsRow
          label="Code"
          description="A device asks for it as its AirPlay password the first time it plays here. A new code makes every device enter it again."
        >
          <span className="mr-auto text-sm tabular-nums">{state.code}</span>
          {/* It takes the focus back when the dialog closes, so it stays enabled while the change is sent. */}
          <Button
            variant="outline"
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
            verb="New code"
            destructive
            busy={!connected || renew.isPending}
            onCancel={() => setRenewing(false)}
            onConfirm={() => {
              setRenewing(false);
              renew.mutate();
            }}
          />
        </SettingsRow>
      )}
      {failure && (
        <Alert variant="destructive">
          <AlertDescription>{failure}</AlertDescription>
          {query.isError && (
            <AlertAction>
              <Button variant="outline" disabled={!connected} onClick={() => void query.refetch()}>
                Try again
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}
    </SettingsSection>
  );
}
