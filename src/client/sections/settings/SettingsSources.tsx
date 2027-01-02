import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import { unpaired } from "@/api/client";
import { iptvSourcesQuery } from "@/api/iptv";
import { radioSourcesQuery } from "@/api/radio";
import { streamingCommunityQuery } from "@/api/settings";
import { DidntLoad } from "@/components/Problem";
import { SettingsSection } from "@/components/SettingsRow";
import type { SourceKind, SourceSettingsProps } from "@/components/sourceTypes";
import { language } from "@/time-format";

import { avoidRadioPlaylistId } from "../../../shared/radio";
import { settingsPages } from "../../../shared/settings-pages";
import { HiddenSettings } from "./sources/HiddenSettings";
import { IptvSettings } from "./sources/IptvSettings";
import { RadioSettings } from "./sources/RadioSettings";
import { StreamingCommunitySettings } from "./sources/StreamingCommunitySettings";

const plural = (count: number, one: string) =>
  `${count.toLocaleString(language)} ${one}${count === 1 ? "" : "s"}`;

function SourceLink({
  page,
  status,
}: {
  page: "source-iptv" | "source-radio" | "source-streaming-community";
  status?: string;
}) {
  return (
    <Link
      data-slot="field"
      data-setting={settingsPages[page].label}
      className="border-border/60 flex min-h-16 items-center gap-6 border-b py-3"
      to={settingsPages[page].path}
    >
      <span className="grid min-w-0 flex-1 gap-0.5 [overflow-wrap:anywhere]">
        <span className="text-body font-medium">
          {settingsPages[page].label}
        </span>
        {status && (
          <span className="text-meta text-muted-foreground">{status}</span>
        )}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="text-muted-foreground size-4.5"
      />
    </Link>
  );
}

function SourcesOverview({
  credentials,
  connected,
  canManage,
}: SourceSettingsProps) {
  const available = connected && !!credentials;
  const iptv = useQuery({
    ...iptvSourcesQuery(credentials ?? unpaired),
    enabled: available && canManage,
  });
  const radio = useQuery({
    ...radioSourcesQuery(credentials ?? unpaired),
    enabled: available && canManage,
  });
  const streaming = useQuery({
    ...streamingCommunityQuery(credentials ?? unpaired),
    enabled: available && canManage,
  });
  const radioSources = radio.data?.sources.filter(
    (item) => item.id !== avoidRadioPlaylistId
  );
  const failed = [iptv, radio, streaming].filter((query) => query.isError);
  const lists = iptv.data?.sources;
  const channels =
    lists?.reduce((total, item) => total + item.channelCount, 0) ?? 0;
  return (
    <>
      {canManage && (
        <SettingsSection aria-label="Sources">
          <SourceLink
            page="source-iptv"
            status={
              lists &&
              (lists.length
                ? `${plural(lists.length, "list")}, ${plural(channels, "channel")}`
                : "No lists yet")
            }
          />
          <SourceLink
            page="source-radio"
            status={
              radioSources &&
              (radioSources.length
                ? plural(radioSources.length, "list")
                : "avoid radio")
            }
          />
          {failed.length > 0 && (
            <DidntLoad
              title="Some of this didn't load"
              error={failed[0]?.error}
              onRetry={() =>
                Promise.all(failed.map((query) => query.refetch()))
              }
            />
          )}
        </SettingsSection>
      )}
      <HiddenSettings
        credentials={credentials}
        connected={available}
        advanced={
          canManage && (
            <SettingsSection>
              <SourceLink
                page="source-streaming-community"
                status={streaming.data?.origin}
              />
            </SettingsSection>
          )
        }
      />
    </>
  );
}

export function SettingsSources({
  source,
  ...props
}: SourceSettingsProps & { source?: SourceKind }) {
  if (source === "radio") return <RadioSettings {...props} />;
  if (source === "streaming-community")
    return <StreamingCommunitySettings {...props} />;
  if (source === "iptv") return <IptvSettings {...props} />;
  return <SourcesOverview {...props} />;
}
