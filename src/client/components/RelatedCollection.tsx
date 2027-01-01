import { useCallback, useState } from "react";

import { providerCollectionCursor } from "@/collection-pagination";
import { collectionLinks } from "@/collection-target";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { collectionLocation, keepSection } from "@/detail-navigation";
import { HitTile, SourcesUnanswered } from "@/sections/find/Hits";
import {
  providerNames,
  SearchOnlineResults,
  type SearchResultSummary,
} from "@/sections/find/SearchOnlineResults";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type { CollectionLink, MediaCollection } from "../../shared/media";
import {
  providerForUrl,
  type ProviderId,
  type ProviderItem,
} from "../../shared/providers";
import { Shelf } from "./Shelf";

const channelVideos = (creator?: CollectionLink): ProviderItem | undefined =>
  creator &&
  providerForUrl(creator.url) === "youtube" &&
  /^\/(?:channel\/|@|c\/|user\/)[^/]+\/?$/.test(new URL(creator.url).pathname)
    ? {
        id: creator.url,
        provider: "youtube",
        title: creator.title,
        url: `${creator.url.replace(/\/$/, "")}/videos`,
        kind: "collection",
      }
    : undefined;

export function RelatedCollection({
  collection,
  creator,
  currentUrl,
  currentTitle,
  provider,
}: {
  collection?: MediaCollection;
  creator?: CollectionLink;
  currentUrl?: string;
  currentTitle?: string;
  provider?: ProviderId;
}) {
  const channel = collection ? undefined : channelVideos(creator);
  const target =
    collectionLinks(collection).at(-1) ??
    channel ??
    (provider
      ? {
          id: provider,
          provider,
          title: providerNames[provider],
          url: "",
          kind: "collection" as const,
        }
      : undefined);
  return (
    target && (
      <RelatedItems
        key={`${target.provider}:${target.url}`}
        target={target}
        collection={collection}
        more={!!channel}
        currentUrl={currentUrl}
        currentTitle={currentTitle}
      />
    )
  );
}

function RelatedItems({
  target,
  collection,
  more,
  currentUrl,
  currentTitle,
}: {
  target: ProviderItem;
  collection?: MediaCollection;
  more: boolean;
  currentUrl?: string;
  currentTitle?: string;
}) {
  const { credentials, available, openProvider, section } = useShell();
  const { connected, run, videoQualityPreference } = useSessionGate();
  const [summary, setSummary] = useState<SearchResultSummary | null>(null);
  const report = useCallback(
    (_: string, summary: SearchResultSummary) => setSummary(summary),
    []
  );
  const hits = summary?.hits ?? [];
  const isCurrent = (hit: (typeof hits)[number]) =>
    currentUrl
      ? hit.url === currentUrl
      : !!currentTitle && hit.title === currentTitle;
  const occurrenceIndex =
    collection?.index == null
      ? -1
      : hits.findIndex(
          (hit) =>
            isCurrent(hit) &&
            hit.context?.url === collection.url &&
            hit.context.index === collection.index
        );
  const currentIndex =
    occurrenceIndex < 0 ? hits.findIndex(isCurrent) : occurrenceIndex;
  const start = Math.max(0, currentIndex - 2);
  const nearby = hits
    .slice(start, start + 5)
    .filter((hit, index) =>
      occurrenceIndex < 0 ? !isCurrent(hit) : start + index !== occurrenceIndex
    )
    .slice(0, 4);
  const cursor = collection
    ? providerCollectionCursor(target.provider, collection)
    : undefined;
  const title =
    collection || more ? `More from ${target.title}` : `Browse ${target.title}`;
  return (
    <section
      aria-label={title}
      hidden={!!summary && !summary.loading && !summary.error && !nearby.length}
      className="mt-10 min-w-0 space-y-4"
    >
      <SearchOnlineResults
        provider={target.provider}
        url={target.url}
        cursor={cursor}
        paged
        onResults={report}
        onOpenCollection={openProvider}
        origin={credentials.origin}
        token={credentials.token}
        connected={connected}
        canPlay={available}
        active
        onCommand={run}
        quality={videoQualityPreference.quality}
        onEnqueued={() => {}}
      />
      {!connected && (
        <p role="status" className="text-muted-foreground text-sm">
          Connect to Couch to load this list.
        </p>
      )}
      {summary?.loading && !hits.length && <MediaRowsSkeleton count={4} />}
      <Shelf
        title={title}
        href={keepSection(collectionLocation(target), section)}
      >
        {nearby.map((hit) => (
          <HitTile
            key={hit.id}
            hit={hit}
            pageFirst={false}
            showCollection={false}
          />
        ))}
      </Shelf>
      <SourcesUnanswered summaries={summary ? [[target.title, summary]] : []} />
    </section>
  );
}
