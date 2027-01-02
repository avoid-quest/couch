import { Button, Input, Confirm } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";

import { apiSend, type ApiCredentials } from "@/api/client";
import { lanHttpQuery, originDomainQuery } from "@/api/settings";
import { NotSaved, Problem } from "@/components/Problem";
import {
  SettingsRow,
  SettingsSection,
  SwitchRow,
} from "@/components/SettingsRow";

import { Advanced } from "../Advanced";
import { LiveRelaySettings } from "./LiveRelaySettings";

type Props = {
  credentials: ApiCredentials;
  connected: boolean;
  urls: string[];
  remoteControlEnabled: boolean;
  managedLan: boolean;
  lanError?: string | null;
  device: string;
  couch: string;
  host: boolean;
};

const overHttp = (origin: string) => {
  const url = new URL(origin);
  return (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
};

function useAddress({
  credentials,
  connected,
  urls,
  managedLan,
}: Pick<Props, "credentials" | "connected" | "urls" | "managedLan">) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...originDomainQuery(credentials, urls),
    enabled: connected && managedLan,
  });
  const [draft, setDraft] = useState<string | null>(null);
  const saved = query.data?.domain || query.data?.suggested || "";
  const save = useMutation({
    mutationFn: (domain: string) =>
      apiSend<{ domain: string; suggested?: string }>(
        credentials,
        "/api/settings/origin-domain",
        { domain }
      ),
    onSuccess: (result) => {
      queryClient.setQueryData(
        originDomainQuery(credentials, urls).queryKey,
        result
      );
      setDraft(null);
    },
  });
  return { query, saved, domain: draft ?? saved, setDraft, save };
}

function AddressRow({
  couch,
  port,
  connected,
  address: { query, saved, domain, setDraft, save },
}: {
  couch: string;
  port?: string;
  connected: boolean;
  address: ReturnType<typeof useAddress>;
}) {
  const disabled = !connected || save.isPending || query.isPending;
  const withPort = port ? ` If port 80 is taken, add :${port}.` : "";
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!save.isPending) save.mutate(domain.trim());
  };
  return (
    <SettingsRow
      label="Network address"
      htmlFor="origin-domain"
      description={
        query.data?.suggested
          ? `Using ${couch}'s name on your network. Enter another address to customize it.`
          : `A DNS name for ${couch}, like couch.home.${withPort}`
      }
      problem={
        save.error ? (
          <Problem
            id="origin-domain-problem"
            what="Couldn't save the address."
            error={save.error}
          />
        ) : (
          <Problem
            what="The address didn't load."
            error={query.error}
            onRetry={query.refetch}
          />
        )
      }
    >
      <form
        className="flex w-full flex-wrap items-center gap-2"
        onSubmit={submit}
      >
        <Input
          id="origin-domain"
          className="min-w-0 flex-1"
          placeholder="couch.home"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={domain}
          onChange={(event) => setDraft(event.target.value)}
          disabled={disabled}
          aria-invalid={save.isError}
          aria-describedby={save.isError ? "origin-domain-problem" : undefined}
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={disabled || domain.trim() === saved}
        >
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </form>
    </SettingsRow>
  );
}

function useHttp({
  credentials,
  connected,
  managedLan,
}: Pick<Props, "credentials" | "connected" | "managedLan">) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...lanHttpQuery(credentials),
    enabled: connected && managedLan,
  });
  const save = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<{ enabled: boolean }>(credentials, "/api/settings/http", {
        enabled,
      }),
    onSuccess: (result) =>
      queryClient.setQueryData(lanHttpQuery(credentials).queryKey, result),
  });
  return { query, save };
}

function HttpRow({
  connected,
  http: { query, save },
  onChange,
}: {
  connected: boolean;
  http: ReturnType<typeof useHttp>;
  onChange: (enabled: boolean) => void;
}) {
  const isOn = query.data?.enabled ?? false;
  return (
    <SwitchRow
      label="Allow HTTP connections"
      description="For a device that can't use HTTPS, and only on a network you trust: HTTP isn't encrypted."
      problem={
        save.error ? (
          <NotSaved save={save} />
        ) : (
          <Problem
            what="This setting didn't load."
            error={query.error}
            onRetry={query.refetch}
          />
        )
      }
      checked={save.isPending ? save.variables : isOn}
      disabled={
        !connected || query.isPending || query.isError || save.isPending
      }
      onCheckedChange={onChange}
    />
  );
}

function withoutHttp({ credentials, urls, device, couch }: Props) {
  if (!overHttp(credentials.origin))
    return "Every device connected over HTTP disconnects now. Devices using HTTPS stay connected.";
  const secure = urls.find((url) => url.startsWith("https:"));
  const instead = secure ? ` Open ${secure} to keep using ${couch}.` : "";
  return `Every device connected over HTTP disconnects now, including ${device}.${instead}`;
}
const withoutSharing = ({ host, couch, device }: Props) =>
  host
    ? `Every paired device disconnects. What ${couch} plays keeps playing.`
    : `Every paired device disconnects, including ${device}, until someone turns this on at ${couch}.`;

export function NetworkSettings(props: Props) {
  const {
    credentials,
    connected,
    urls,
    remoteControlEnabled,
    managedLan,
    lanError,
    device,
    couch,
    host,
  } = props;
  const address = useAddress({ credentials, connected, urls, managedLan });
  const http = useHttp({ credentials, connected, managedLan });
  const sharing = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend(credentials, "/api/settings/sharing", { enabled }),
  });
  const [confirm, setConfirm] = useState<"sharing" | "http" | null>(null);
  const changes = { sharing, http: http.save };
  const change = (what: "sharing" | "http") => (enabled: boolean) => {
    if (changes[what].isPending) return;
    if (enabled) changes[what].mutate(true);
    else setConfirm(what);
  };
  const open = urls[0] ? new URL(urls[0]) : null;
  return (
    <>
      <SettingsSection>
        <SwitchRow
          label="Share on network"
          description={
            remoteControlEnabled && open
              ? `Phones, TVs and other computers can open ${couch} at ${open.host}.`
              : `Lets phones, TVs and other computers open ${couch}.`
          }
          problem={
            sharing.error ? (
              <NotSaved save={sharing} />
            ) : (
              <Problem error={lanError} />
            )
          }
          checked={sharing.isPending ? sharing.variables : remoteControlEnabled}
          disabled={!connected || sharing.isPending}
          onCheckedChange={change("sharing")}
        />
      </SettingsSection>
      <Advanced>
        {managedLan && (
          <SettingsSection>
            <AddressRow
              couch={couch}
              port={open?.port}
              connected={connected}
              address={address}
            />
            <HttpRow
              connected={connected}
              http={http}
              onChange={change("http")}
            />
          </SettingsSection>
        )}
        <LiveRelaySettings
          credentials={credentials}
          connected={connected}
          device={device}
          couch={couch}
          host={host}
        />
      </Advanced>
      <Confirm
        open={!!confirm}
        title={
          confirm === "http"
            ? "Turn off HTTP connections?"
            : "Turn off Share on network?"
        }
        description={
          confirm === "http" ? withoutHttp(props) : withoutSharing(props)
        }
        verb="Turn off"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          changes[confirm ?? "sharing"].mutate(false);
        }}
      />
    </>
  );
}
