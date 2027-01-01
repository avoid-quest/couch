import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@avoid.quest/ui";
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

/** A part's address on its site, whatever domain that has now: as the page's own address names it. */
const pathOf = (url: string) => new URL(url).pathname.replace(/\/$/, "");
/** Where a page opens: at the part that something was played from last, else at its first. */
export function partToOpen(parts: readonly ProviderItem[], played: readonly HistoryItem[]) {
  const paths = new Map(parts.map((part) => [pathOf(part.url), part.url]));
  const last = played
    .flatMap((item) => collectionLinks(item.collection))
    .find((link) => paths.has(pathOf(link.url)));
  return (last && paths.get(pathOf(last.url))) ?? parts[0]?.url;
}

/**
 * What a channel or a series holds, open on its page: a channel's newest videos, or the season one is in, with its other
 * parts a press away in the strip. The part and what one looks for in it are in the page's address, so Back finds them.
 */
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
  /** Whose parts they are. */
  title: string;
  /** The part in the page's address. */
  chosen: string;
  filter: string;
  onChange: (change: { part?: string; filter: string }) => void;
}) {
  const { credentials, available, openProvider, playHistory } = useShell();
  const { connected, run, videoQualityPreference } = useSessionGate();
  const history = useQuery({ ...historyQuery(credentials), enabled: connected });
  const [opened, setOpened] = useState<string>();
  const [reported, setReported] = useState<{ url: string; summary: SearchResultSummary }>();
  // Taken once: it stays open whatever plays in the house meanwhile.
  if (!opened && !history.isPending) setOpened(partToOpen(parts, history.data?.items ?? []));
  const url = parts.find((part) => pathOf(part.url) === chosen)?.url ?? opened;
  const report = useCallback(
    (_: string, summary: SearchResultSummary) => url && setReported({ url, summary }),
    [url],
  );
  const summary = reported?.url === url ? reported?.summary : undefined;
  const all = summary?.hits ?? [];
  const wanted = filter.trim().toLocaleLowerCase();
  const hits = all.filter((hit) => `${hit.title} ${hit.meta}`.toLocaleLowerCase().includes(wanted));
  const isLoading = !summary || !!summary.loading;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      {(all.length > filterAfter || filter) && (
        <SearchHere label={title} value={filter} onChange={(filter) => onChange({ filter })} />
      )}
      <Strip label={label}>
        <FilterChoice
          label={label}
          value={url ?? ""}
          onChange={(url) => onChange({ part: pathOf(url), filter: "" })}
          options={parts.map((part) => ({ value: part.url, label: part.title }))}
        />
      </Strip>
      {url && (
        <SearchOnlineResults
          key={url}
          provider={provider}
          query=""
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
        <Wall even label={parts.find((part) => part.url === url)?.title ?? label}>
          {isLoading && !all.length && <MediaTilesSkeleton shape="video" />}
          {hits.map((hit, index) => (
            <HitTile key={hit.id} hit={hit} showSource={false} pageFirst={index === 0} />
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
      <SourceProblems summaries={summary ? [[providerNames[provider], summary]] : []} />
    </div>
  );
}
