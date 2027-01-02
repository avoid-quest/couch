import { Predicate } from "effect";

import { providerCollectionCursor } from "@/collection-pagination";
import { collectionLinks } from "@/collection-target";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { collectionLocation, keepSection } from "@/detail-navigation";
import { HitTile, SourcesUnanswered } from "@/sections/find/Hits";
import { useSourceList } from "@/sections/find/SearchOnlineResults";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type { CollectionLink, MediaCollection } from "../../shared/media";
import {
  providerForUrl,
  providerNames,
  type ProviderId,
  type ProviderItem,
} from "../../shared/providers";
import { Shelf } from "./Shelf";

const channelVideos = (creator?: CollectionLink): ProviderItem | undefined =>
  creator &&
  providerForUrl(creator.url) === "youtube" &&
  /^\/(?:channel\/|@|c\/|user\/)[^/]+\/?$/u.test(new URL(creator.url).pathname)
    ? {
        id: creator.url,
        provider: "youtube",
        title: creator.title,
        url: `${creator.url.replace(/\/$/u, "")}/videos`,
        kind: "collection",
      }
    : undefined;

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
  const { section } = useShell();
  const { connected } = useSessionGate();
  const cursor = collection
    ? providerCollectionCursor(target.provider, collection)
    : undefined;
  const { summary } = useSourceList({
    provider: target.provider,
    url: target.url,
    cursor,
    isPaged: true,
  });
  const hits = summary.hits ?? [];
  const isCurrent = (hit: (typeof hits)[number]) =>
    currentUrl
      ? hit.url === currentUrl
      : !!currentTitle && hit.title === currentTitle;
  const occurrenceIndex = Predicate.isNullish(collection?.index)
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
  const title =
    collection || more ? `More from ${target.title}` : `Browse ${target.title}`;
  return (
    <section
      aria-label={title}
      hidden={connected && !summary.loading && !summary.error && !nearby.length}
      className="mt-10 min-w-0 space-y-4"
    >
      {!connected && (
        <output className="text-muted-foreground block text-sm">
          Connect to Couch to load this list.
        </output>
      )}
      {summary.loading && !hits.length && <MediaRowsSkeleton count={4} />}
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
      <SourcesUnanswered summaries={[[target.title, summary]]} />
    </section>
  );
}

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
