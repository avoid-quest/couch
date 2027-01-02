import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
} from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type SubmitEvent } from "react";

import { apiSend, type ApiCredentials } from "@/api/client";
import { liveRelayQuery, localRelayQuery } from "@/api/settings";
import { NotSaved, Problem } from "@/components/Problem";
import {
  SettingsRow,
  SettingsSection,
  SwitchRow,
} from "@/components/SettingsRow";
import { checkLiveRelay } from "@/session/check-live-relay";
import { notice } from "@/toasts";

import type {
  LiveRelay,
  LiveRelaySettings as RelaySettings,
  LocalRelayState,
} from "../../../../shared/live-relay";

type Props = { credentials: ApiCredentials; connected: boolean };

const emptyRelay: LiveRelay = { urls: "", username: "", credential: "" };

function useCheck(reached: string) {
  const checking = useRef<AbortController | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A check of the relay ends with the page.
  useEffect(() => () => checking.current?.abort(), []);
  return useMutation({
    mutationFn: async (value: LiveRelay) => {
      checking.current?.abort();
      const controller = (checking.current = new AbortController());
      await checkLiveRelay(value, controller.signal);
    },
    onSuccess: () => notice(reached, "Try it from the device that listens too"),
  });
}
type Check = ReturnType<typeof useCheck>;

function useLocalRelay({ credentials, connected }: Props, check: Check) {
  const client = useQueryClient();
  const query = useQuery({
    ...localRelayQuery(credentials),
    enabled: connected,
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<LocalRelayState>(credentials, "/api/settings/live-relay/local", {
        enabled,
      }),
    onSuccess: (result) => {
      client.setQueryData(localRelayQuery(credentials).queryKey, result);
      check.reset();
    },
  });
  return { query, toggle };
}

function useExternalRelay({ credentials, connected }: Props) {
  const client = useQueryClient();
  const query = useQuery({
    ...liveRelayQuery(credentials),
    enabled: connected,
  });
  const [draft, setDraft] = useState<LiveRelay | null>(null);
  const save = useMutation({
    mutationFn: (value: LiveRelay | null) =>
      apiSend<RelaySettings>(credentials, "/api/settings/live-relay", {
        relay: value,
      }),
    onSuccess: (result) => {
      client.setQueryData(liveRelayQuery(credentials).queryKey, result);
      setDraft(null);
      notice(result.relay ? "External relay saved" : "External relay removed");
    },
  });
  return { query, draft, setDraft, save };
}
type External = ReturnType<typeof useExternalRelay>;

function localHelp(local?: LocalRelayState, external?: RelaySettings) {
  switch (local?.status) {
    case "running":
      return "Only paired devices on this network can use it.";
    case "starting":
      return "Starting the bundled relay…";
    case "waiting":
      return "It starts once this Couch is shared on the network.";
    default:
      if (!local || local.enabled || !external?.relay) return undefined;
      return external.source === "environment"
        ? "Using an external relay from launch settings."
        : "Using the saved external relay.";
  }
}

function LocalRow({
  couch,
  help,
  local: { query, toggle },
  disabled,
}: {
  couch: string;
  help?: string;
  local: ReturnType<typeof useLocalRelay>;
  disabled: boolean;
}) {
  const isOn = query.data?.enabled ?? false;
  return (
    <SwitchRow
      label={`Run relay on ${couch}`}
      description={help && <output>{help}</output>}
      problem={
        toggle.error ? (
          <NotSaved save={toggle} />
        ) : query.error ? (
          <Problem
            what="This setting didn't load."
            error={query.error}
            onRetry={query.refetch}
          />
        ) : (
          <Problem error={query.data?.error} />
        )
      }
      checked={toggle.isPending ? toggle.variables : isOn}
      disabled={
        disabled || query.isPending || query.isError || toggle.isPending
      }
      onCheckedChange={(enabled) => toggle.mutate(enabled)}
    />
  );
}

function RelayFields({
  relay,
  isFromLaunch,
  disabled,
  onChange,
}: {
  relay: LiveRelay;
  isFromLaunch: boolean;
  disabled: boolean;
  onChange: (change: Partial<LiveRelay>) => void;
}) {
  return (
    <>
      <SettingsRow
        label="TURN address"
        htmlFor="live-relay-url"
        description={`Used when the built-in relay is off. Get a turn: or turns: address from your provider.${isFromLaunch ? " Using launch settings until you save or remove them here." : ""}`}
      >
        <Input
          id="live-relay-url"
          value={relay.urls}
          placeholder="turn:relay.example:3478?transport=tcp"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={2048}
          required
          disabled={disabled}
          onChange={(event) => onChange({ urls: event.target.value.trim() })}
        />
      </SettingsRow>
      <SettingsRow label="Username" htmlFor="live-relay-username">
        <Input
          id="live-relay-username"
          value={relay.username}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={1024}
          required
          disabled={disabled}
          onChange={(event) => onChange({ username: event.target.value })}
        />
      </SettingsRow>
      <SettingsRow
        label="Password"
        htmlFor="live-relay-password"
        description="Saved on this Couch and shared only with its paired devices for live playback."
      >
        <Input
          id="live-relay-password"
          type="password"
          value={relay.credential}
          autoComplete="new-password"
          maxLength={1024}
          required
          disabled={disabled}
          onChange={(event) => onChange({ credential: event.target.value })}
        />
      </SettingsRow>
    </>
  );
}

function ExternalForm({
  external: { query, draft, setDraft, save },
  check,
  connected,
  isLocalOn,
}: {
  external: External;
  check: Check;
  connected: boolean;
  isLocalOn: boolean;
}) {
  const saved = query.data?.relay;
  const relay = draft ?? saved ?? emptyRelay;
  const isBusy =
    !connected ||
    query.isPending ||
    query.isError ||
    save.isPending ||
    check.isPending;
  const store = (value: LiveRelay | null) => {
    check.reset();
    save.mutate(value);
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!isBusy) store(relay);
  };
  const isWhole = relay.urls && relay.username && relay.credential;
  return (
    <form onSubmit={submit}>
      <RelayFields
        relay={relay}
        isFromLaunch={query.data?.source === "environment"}
        disabled={isBusy}
        onChange={(change) => {
          setDraft({ ...relay, ...change });
          check.reset();
          save.reset();
        }}
      />
      <div className="flex flex-wrap gap-2 pt-3">
        <Button type="submit" disabled={isBusy || !draft || !isWhole}>
          {save.isPending ? "Saving…" : "Save relay"}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={isBusy || !!draft || !saved || isLocalOn}
          onClick={() => saved && check.mutate(saved)}
        >
          {check.isPending ? "Checking…" : "Check external relay"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={isBusy || !saved}
          onClick={() => store(null)}
        >
          Remove relay
        </Button>
      </div>
      <Problem
        className="pt-3"
        what="Couldn't save the relay."
        error={save.error}
      />
      {!isLocalOn && <Problem className="pt-3" error={check.error} />}
    </form>
  );
}

export function LiveRelaySettings({
  credentials,
  connected,
  device,
  couch,
  host,
}: Props & { device: string; couch: string; host: boolean }) {
  const check = useCheck(`${host ? "This device" : device} reaches the relay`);
  const local = useLocalRelay({ credentials, connected }, check);
  const external = useExternalRelay({ credentials, connected });
  const own = local.query.data;
  const isLocalOn = own?.enabled ?? false;
  return (
    <SettingsSection
      title="Relay"
      description="For devices that can't reach a shared screen or sound directly. It applies from the next share."
    >
      <LocalRow
        couch={couch}
        help={localHelp(own, external.query.data)}
        local={local}
        disabled={!connected || check.isPending}
      />
      {isLocalOn && (
        <SettingsRow
          label="Check from this device"
          description={`Tests whether ${host ? "this device" : device} can reach the relay. Try it from the device that listens too.`}
          problem={<Problem error={check.error} />}
        >
          <Button
            variant="secondary"
            disabled={!connected || !own?.relay || check.isPending}
            onClick={() => own?.relay && check.mutate(own.relay)}
          >
            {check.isPending ? "Checking…" : "Check relay"}
          </Button>
        </SettingsRow>
      )}
      <Collapsible>
        <CollapsibleTrigger
          render={<Button variant="ghost" className="group -ml-3.5" />}
        >
          External relay settings
          <ChevronDown
            aria-hidden="true"
            className="group-aria-expanded:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ExternalForm
            external={external}
            check={check}
            connected={connected}
            isLocalOn={isLocalOn}
          />
        </CollapsibleContent>
      </Collapsible>
      <Problem
        what="The external relay didn't load."
        error={external.query.error}
        onRetry={external.query.refetch}
      />
    </SettingsSection>
  );
}
