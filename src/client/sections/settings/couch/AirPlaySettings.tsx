import { Button, Confirm } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { apiSend, type ApiCredentials } from "@/api/client";
import { airplayQuery } from "@/api/settings";
import { NotSaved, Problem } from "@/components/Problem";
import {
  SettingsRow,
  SettingsSection,
  SwitchRow,
} from "@/components/SettingsRow";

import type {
  AirPlayAvailability,
  AirPlayState,
} from "../../../../shared/airplay";

type Props = { credentials: ApiCredentials; connected: boolean };

function useAirPlay({ credentials, connected }: Props) {
  const client = useQueryClient();
  const query = useQuery({ ...airplayQuery(credentials), enabled: connected });
  const onSuccess = (result: AirPlayState) =>
    client.setQueryData(airplayQuery(credentials).queryKey, result);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<AirPlayState>(credentials, "/api/settings/airplay", { enabled }),
    onSuccess,
  });
  const askCode = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<AirPlayState>(credentials, "/api/settings/airplay/ask-code", {
        enabled,
      }),
    onSuccess,
  });
  const renew = useMutation({
    mutationFn: () =>
      apiSend<AirPlayState>(credentials, "/api/settings/airplay/code", {}),
    onSuccess,
  });
  const [isRenewing, setIsRenewing] = useState(false);
  const isChanging = !connected || toggle.isPending || askCode.isPending;
  return {
    query,
    toggle,
    askCode,
    renew,
    isRenewing,
    setIsRenewing,
    isChanging,
    isBusy: isChanging || renew.isPending,
  };
}
type AirPlay = ReturnType<typeof useAirPlay>;

function toldOf(state?: AirPlayState) {
  switch (state?.status) {
    case "receiving":
      return `${state.sender} is sending sound. It plays on this Couch by itself.`;
    case "ready":
      return `Ready. On an iPhone, iPad or Mac, choose ${state.name} in AirPlay.`;
    case "starting":
      return "Starting AirPlay…";
    case "waiting":
      return "Waiting for Share on network, in Network.";
    default:
      return "Sound from an iPhone, iPad or Mac plays here, a few seconds later.";
  }
}

function ReceiveRow({
  airplay: { query, toggle, isBusy },
  isUsable,
}: {
  airplay: AirPlay;
  isUsable: boolean;
}) {
  const state = query.data;
  const isOn = state?.enabled ?? false;
  return (
    <SwitchRow
      label="Receive AirPlay"
      description={<output>{toldOf(state)}</output>}
      problem={
        toggle.error ? (
          <NotSaved save={toggle} />
        ) : query.error ? (
          <Problem
            what="AirPlay didn't load."
            error={query.error}
            onRetry={query.refetch}
          />
        ) : (
          <Problem error={state?.error} />
        )
      }
      checked={toggle.isPending ? toggle.variables : isOn}
      disabled={isBusy || (!isUsable && !isOn)}
      onCheckedChange={(enabled) => toggle.mutate(enabled)}
    />
  );
}

function CodeRow({
  state: { code, sender },
  airplay: { renew, isRenewing, setIsRenewing, isChanging },
  connected,
}: {
  state: AirPlayState;
  airplay: AirPlay;
  connected: boolean;
}) {
  return (
    <SettingsRow
      label="Code"
      description="A device asks for it the first time it plays here."
      problem={<Problem what="Couldn't change the code." error={renew.error} />}
    >
      <span className="text-body tabular-nums">{code}</span>
      <Button
        variant="secondary"
        disabled={isChanging}
        onClick={() => setIsRenewing(true)}
      >
        {renew.isPending ? "Changing…" : "New code"}
      </Button>
      <Confirm
        data-tv-local-only
        open={isRenewing}
        title="Change the AirPlay code?"
        description={`AirPlay restarts now${sender ? `, so ${sender} stops playing here` : ""}. Every device that played here before must enter the new code the next time.`}
        verb="Change the code"
        busy={!connected || renew.isPending}
        onCancel={() => setIsRenewing(false)}
        onConfirm={() => {
          setIsRenewing(false);
          renew.mutate();
        }}
      />
    </SettingsRow>
  );
}

function AirPlayControls({ credentials, connected }: Props) {
  const airplay = useAirPlay({ credentials, connected });
  const { query, askCode, isBusy } = airplay;
  const state = query.data;
  const isUsable =
    !!state && !["unsupported", "unavailable"].includes(state.status);
  if (state?.status === "unsupported" && !state.enabled) return null;
  if (state?.status === "unavailable" && !state.enabled)
    return (
      <SettingsSection>
        <SettingsRow label="AirPlay" description={state.error} />
      </SettingsSection>
    );
  const receiving = isUsable && state.enabled ? state : undefined;
  return (
    <SettingsSection title="AirPlay" data-tv-local-only>
      <ReceiveRow airplay={airplay} isUsable={isUsable} />
      {receiving && (
        <SwitchRow
          label="Ask for a code"
          description="Off: anyone on your network can play here."
          problem={<NotSaved save={askCode} />}
          checked={askCode.isPending ? askCode.variables : receiving.askCode}
          disabled={isBusy}
          onCheckedChange={(enabled) => askCode.mutate(enabled)}
        />
      )}
      {receiving?.askCode && (
        <CodeRow state={receiving} airplay={airplay} connected={connected} />
      )}
    </SettingsSection>
  );
}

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
  if (
    !availability ||
    availability === "unsupported" ||
    !administrator ||
    !credentials
  )
    return null;
  return <AirPlayControls credentials={credentials} connected={connected} />;
}
