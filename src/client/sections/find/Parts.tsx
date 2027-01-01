import { Button } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { historyQuery } from "@/api/progress";
import { collectionLinks } from "@/collection-target";
import { FilterChoice, Strip } from "@/components/ContentFilters";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { Wall } from "@/components/Shelf";
import { SearchHere } from "@/page-field";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type { ProviderId, ProviderItem } from "../../../shared/providers";
import type { HistoryItem } from "../../../shared/viewing";
import { HitTile, SourceProblems } from "./Hits";
import { filterAfter, NoItems } from "./NoItems";
import {
  providerNames,
  SearchOnlineResults,
  type SearchResultSummary,
} from "./SearchOnlineResults";

const pathOf = (url: string) => new URL(url).pathname.replace(/\/$/, "");
export function partToOpen(
  parts: readonly ProviderItem[],
  played: readonly HistoryItem[]
) {
  const paths = new Map(parts.map((part) => [pathOf(part.url), part.url]));
  const last = played
    .flatMap((item) => collectionLinks(item.collection))
    .find((link) => paths.has(pathOf(link.url)));
  return (last && paths.get(pathOf(last.url))) ?? parts[0]?.url;
}

export function Parts({
  provider,
  parts,
  label,
  title,
  chosen,
  filter,
  onChange,
}: {
  provider: ProviderId;
  parts: ProviderItem[];
  label: string;
  title: string;
  chosen: string;
  filter: string;
  onChange: (change: { part?: string; filter: string }) => void;
}) {
  const { credentials, available, openProvider, playHistory } = useShell();
  const { connected, run, videoQualityPreference } = useSessionGate();
  const history = useQuery({
    ...historyQuery(credentials),
    enabled: connected,
  });
  const [opened, setOpened] = useState<string>();
  const [reported, setReported] = useState<{
    url: string;
    summary: SearchResultSummary;
  }>();
  if (!opened && !history.isPending)
    setOpened(partToOpen(parts, history.data?.items ?? []));
  const url = parts.find((part) => pathOf(part.url) === chosen)?.url ?? opened;
  const report = useCallback(
    (_: string, summary: SearchResultSummary) =>
      url && setReported({ url, summary }),
    [url]
  );
  const summary = reported?.url === url ? reported?.summary : undefined;
  const all = summary?.hits ?? [];
  const wanted = filter.trim().toLocaleLowerCase();
  const hits = all.filter((hit) =>
    `${hit.title} ${hit.meta}`.toLocaleLowerCase().includes(wanted)
  );
  const isLoading = !summary || !!summary.loading;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      {(all.length > filterAfter || filter) && (
        <SearchHere
          label={title}
          value={filter}
          onChange={(filter) => onChange({ filter })}
        />
      )}
      <Strip label={label}>
        <FilterChoice
          label={label}
          value={url ?? ""}
          onChange={(url) => onChange({ part: pathOf(url), filter: "" })}
          options={parts.map((part) => ({
            value: part.url,
            label: part.title,
          }))}
        />
      </Strip>
      {url && (
        <SearchOnlineResults
          key={url}
          provider={provider}
          url={url}
          onOpenCollection={openProvider}
          onResults={report}
          onPlayHistory={playHistory}
          origin={credentials.origin}
          token={credentials.token}
          connected={connected}
          canPlay={available}
          active
          onCommand={run}
          quality={videoQualityPreference.quality}
          onEnqueued={() => {}}
        />
      )}
      {(isLoading || hits.length > 0) && (
        <Wall
          even
          label={parts.find((part) => part.url === url)?.title ?? label}
        >
          {isLoading && !all.length && <MediaTilesSkeleton shape="video" />}
          {hits.map((hit, index) => (
            <HitTile
              key={hit.id}
              hit={hit}
              showSource={false}
              pageFirst={index === 0}
            />
          ))}
        </Wall>
      )}
      {connected && !isLoading && !summary.error && !hits.length && (
        <NoItems filter={filter} onClear={() => onChange({ filter: "" })} />
      )}
      {summary?.more && (
        <Button
          variant="secondary"
          className="justify-self-start"
          disabled={summary.moreDisabled}
          onClick={summary.more}
        >
          More
        </Button>
      )}
      <SourceProblems
        summaries={summary ? [[providerNames[provider], summary]] : []}
      />
    </div>
  );
}
