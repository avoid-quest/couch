import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
} from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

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

const emptyRelay: LiveRelay = { urls: "", username: "", credential: "" };

export function LiveRelaySettings({
  credentials,
  connected,
  device,
  couch,
  host,
}: {
  credentials: ApiCredentials;
  connected: boolean;
  device: string;
  couch: string;
  host: boolean;
}) {
  const client = useQueryClient();
  const query = useQuery({
    ...liveRelayQuery(credentials),
    enabled: connected,
  });
  const local = useQuery({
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
  const [draft, setDraft] = useState<LiveRelay | null>(null);
  const ownRelay = local.data?.relay;
  const savedRelay = query.data?.relay;
  const relay = draft ?? savedRelay ?? emptyRelay;
  const checking = useRef<AbortController | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A check of the relay ends with the page.
  useEffect(() => () => checking.current?.abort(), []);
  const check = useMutation({
    mutationFn: async (value: LiveRelay) => {
      checking.current?.abort();
      const controller = (checking.current = new AbortController());
      await checkLiveRelay(value, controller.signal);
    },
    onSuccess: () =>
      notice(
        `${host ? "This device" : device} reaches the relay`,
        "Try it from the device that listens too"
      ),
  });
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
  const busy =
    !connected ||
    query.isPending ||
    query.isError ||
    save.isPending ||
    check.isPending;
  const change = (key: keyof LiveRelay, value: string) => {
    setDraft({ ...relay, [key]: value });
    check.reset();
    save.reset();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) {
      check.reset();
      save.mutate(relay);
    }
  };
  const localStatus =
    local.data?.status === "running"
      ? "Only paired devices on this network can use it."
      : local.data?.status === "starting"
        ? "Starting the bundled relay…"
        : local.data?.status === "waiting"
          ? "It starts once this Couch is shared on the network."
          : local.data && !local.data.enabled && savedRelay
            ? query.data?.source === "environment"
              ? "Using an external relay from launch settings."
              : "Using the saved external relay."
            : undefined;
  return (
    <SettingsSection
      title="Relay"
      description="For devices that can't reach a shared screen or sound directly. It applies from the next share."
    >
      <SwitchRow
        label={`Run relay on ${couch}`}
        description={localStatus && <span role="status">{localStatus}</span>}
        problem={
          toggle.error ? (
            <NotSaved save={toggle} />
          ) : local.error ? (
            <Problem
              what="This setting didn't load."
              error={local.error}
              onRetry={local.refetch}
            />
          ) : (
            <Problem error={local.data?.error} />
          )
        }
        checked={
          toggle.isPending ? toggle.variables : (local.data?.enabled ?? false)
        }
        disabled={
          !connected ||
          local.isPending ||
          local.isError ||
          toggle.isPending ||
          check.isPending
        }
        onCheckedChange={(enabled) => toggle.mutate(enabled)}
      />
      {local.data?.enabled && (
        <>
          <SettingsRow
            label="Check from this device"
            description={`Tests whether ${host ? "this device" : device} can reach the relay. Try it from the device that listens too.`}
            problem={<Problem error={check.error} />}
          >
            <Button
              variant="secondary"
              disabled={!connected || !ownRelay || check.isPending}
              onClick={() => ownRelay && check.mutate(ownRelay)}
            >
              {check.isPending ? "Checking…" : "Check relay"}
            </Button>
          </SettingsRow>
        </>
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
          <form onSubmit={submit}>
            <SettingsRow
              label="TURN address"
              htmlFor="live-relay-url"
              description={`Used when the built-in relay is off. Get a turn: or turns: address from your provider.${query.data?.source === "environment" ? " Using launch settings until you save or remove them here." : ""}`}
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
                disabled={busy}
                onChange={(event) => change("urls", event.target.value.trim())}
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
                disabled={busy}
                onChange={(event) => change("username", event.target.value)}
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
                disabled={busy}
                onChange={(event) => change("credential", event.target.value)}
              />
            </SettingsRow>
            <div className="flex flex-wrap gap-2 pt-3">
              <Button
                type="submit"
                disabled={
                  busy ||
                  !relay.urls ||
                  !relay.username ||
                  !relay.credential ||
                  !draft
                }
              >
                {save.isPending ? "Saving…" : "Save relay"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busy || !!draft || !savedRelay || local.data?.enabled}
                onClick={() => savedRelay && check.mutate(savedRelay)}
              >
                {check.isPending ? "Checking…" : "Check external relay"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy || !savedRelay}
                onClick={() => {
                  check.reset();
                  save.mutate(null);
                }}
              >
                Remove relay
              </Button>
            </div>
            <Problem
              className="pt-3"
              what="Couldn't save the relay."
              error={save.error}
            />
            {!local.data?.enabled && (
              <Problem className="pt-3" error={check.error} />
            )}
          </form>
        </CollapsibleContent>
      </Collapsible>
      <Problem
        what="The external relay didn't load."
        error={query.error}
        onRetry={query.refetch}
      />
    </SettingsSection>
  );
}
