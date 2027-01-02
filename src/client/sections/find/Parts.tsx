import { Button } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { historyQuery } from "@/api/progress";
import { collectionLinks } from "@/collection-target";
import { FilterChoice, Strip } from "@/components/ContentFilters";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { Wall } from "@/components/Shelf";
import { SearchHere } from "@/page-field";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import {
  providerNames,
  type ProviderId,
  type ProviderItem,
} from "../../../shared/providers";
import type { HistoryItem } from "../../../shared/viewing";
import { filtered } from "./catalogues";
import { HitTile, SourceProblems } from "./Hits";
import { filterAfter, NoItems } from "./NoItems";
import { useSourceList } from "./SearchOnlineResults";

const pathOf = (url: string) => new URL(url).pathname.replace(/\/$/u, "");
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

function usePartShown(parts: ProviderItem[], chosen: string) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const history = useQuery({
    ...historyQuery(credentials),
    enabled: connected,
  });
  const [opened, setOpened] = useState<string>();
  if (!opened && !history.isPending)
    setOpened(partToOpen(parts, history.data?.items ?? []));
  return parts.find((part) => pathOf(part.url) === chosen)?.url ?? opened;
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
  const { connected } = useSessionGate();
  const url = usePartShown(parts, chosen);
  const { summary } = useSourceList({ provider, url, isWanted: !!url });
  const all = summary.hits ?? [];
  const hits = filtered(all, filter);
  const isLoading = !url || summary.loading;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      {(all.length > filterAfter || filter) && (
        <SearchHere
          label={title}
          value={filter}
          onChange={(next) => onChange({ filter: next })}
        />
      )}
      <Strip label={label}>
        <FilterChoice
          label={label}
          value={url ?? ""}
          onChange={(next) => onChange({ part: pathOf(next), filter: "" })}
          options={parts.map((part) => ({
            value: part.url,
            label: part.title,
          }))}
        />
      </Strip>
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
      {summary.more && (
        <Button
          variant="secondary"
          className="justify-self-start"
          disabled={summary.moreDisabled}
          onClick={summary.more}
        >
          More
        </Button>
      )}
      <SourceProblems summaries={[[providerNames[provider], summary]]} />
    </div>
  );
}
