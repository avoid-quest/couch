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

export function NetworkSettings({
  credentials,
  connected,
  urls,
  remoteControlEnabled,
  managedLan,
  lanError,
  device,
  couch,
  host,
}: Props) {
  const queryClient = useQueryClient();
  const originDomain = useQuery({
    ...originDomainQuery(credentials, urls),
    enabled: connected && managedLan,
  });
  const lanHttp = useQuery({
    ...lanHttpQuery(credentials),
    enabled: connected && managedLan,
  });
  const [domainDraft, setDomainDraft] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"sharing" | "http" | null>(null);
  const savedDomain =
    originDomain.data?.domain || originDomain.data?.suggested || "";
  const domain = domainDraft ?? savedDomain;
  const open = urls[0] ? new URL(urls[0]) : null;
  const sharing = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend(credentials, "/api/settings/sharing", { enabled }),
  });
  const saveHttp = useMutation({
    mutationFn: (enabled: boolean) =>
      apiSend<{ enabled: boolean }>(credentials, "/api/settings/http", {
        enabled,
      }),
    onSuccess: (result) =>
      queryClient.setQueryData(lanHttpQuery(credentials).queryKey, result),
  });
  const saveDomain = useMutation({
    mutationFn: (value: string) =>
      apiSend<{ domain: string; suggested?: string }>(
        credentials,
        "/api/settings/origin-domain",
        {
          domain: value,
        }
      ),
    onSuccess: (result) => {
      queryClient.setQueryData(
        originDomainQuery(credentials, urls).queryKey,
        result
      );
      setDomainDraft(null);
    },
  });
  const secureUrl = urls.find((url) => url.startsWith("https:"));
  const changeSharing = (enabled: boolean) => {
    if (sharing.isPending) return;
    if (enabled) sharing.mutate(true);
    else setConfirm("sharing");
  };
  const changeHttp = (enabled: boolean) => {
    if (saveHttp.isPending) return;
    if (enabled) saveHttp.mutate(true);
    else setConfirm("http");
  };
  function submitDomain(event: SubmitEvent) {
    event.preventDefault();
    if (!saveDomain.isPending) saveDomain.mutate(domain.trim());
  }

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
          onCheckedChange={changeSharing}
        />
      </SettingsSection>
      <Advanced>
        {managedLan && (
          <SettingsSection>
            <SettingsRow
              label="Network address"
              htmlFor="origin-domain"
              description={
                originDomain.data?.suggested
                  ? `Using ${couch}'s name on your network. Enter another address to customize it.`
                  : `A DNS name for ${couch}, like couch.home.${open?.port ? ` If port 80 is taken, add :${open.port}.` : ""}`
              }
              problem={
                saveDomain.error ? (
                  <Problem
                    id="origin-domain-problem"
                    what="Couldn't save the address."
                    error={saveDomain.error}
                  />
                ) : (
                  <Problem
                    what="The address didn't load."
                    error={originDomain.error}
                    onRetry={originDomain.refetch}
                  />
                )
              }
            >
              <form
                className="flex w-full flex-wrap items-center gap-2"
                onSubmit={submitDomain}
              >
                <Input
                  id="origin-domain"
                  className="min-w-0 flex-1"
                  placeholder="couch.home"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  value={domain}
                  onChange={(event) => setDomainDraft(event.target.value)}
                  disabled={
                    !connected || saveDomain.isPending || originDomain.isPending
                  }
                  aria-invalid={saveDomain.isError}
                  aria-describedby={
                    saveDomain.isError ? "origin-domain-problem" : undefined
                  }
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={
                    !connected ||
                    saveDomain.isPending ||
                    originDomain.isPending ||
                    domain.trim() === savedDomain
                  }
                >
                  {saveDomain.isPending ? "Saving…" : "Save"}
                </Button>
              </form>
            </SettingsRow>
            <SwitchRow
              label="Allow HTTP connections"
              description="For a device that can't use HTTPS, and only on a network you trust: HTTP isn't encrypted."
              problem={
                saveHttp.error ? (
                  <NotSaved save={saveHttp} />
                ) : (
                  <Problem
                    what="This setting didn't load."
                    error={lanHttp.error}
                    onRetry={lanHttp.refetch}
                  />
                )
              }
              checked={
                saveHttp.isPending
                  ? saveHttp.variables
                  : (lanHttp.data?.enabled ?? false)
              }
              disabled={
                !connected ||
                lanHttp.isPending ||
                lanHttp.isError ||
                saveHttp.isPending
              }
              onCheckedChange={changeHttp}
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
          confirm === "http"
            ? `Every device connected over HTTP disconnects now${overHttp(credentials.origin) ? `, including ${device}.${secureUrl ? ` Open ${secureUrl} to keep using ${couch}.` : ""}` : ". Devices using HTTPS stay connected."}`
            : host
              ? `Every paired device disconnects. What ${couch} plays keeps playing.`
              : `Every paired device disconnects, including ${device}, until someone turns this on at ${couch}.`
        }
        verb="Turn off"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          if (confirm === "http") saveHttp.mutate(false);
          else sharing.mutate(false);
        }}
      />
    </>
  );
}
