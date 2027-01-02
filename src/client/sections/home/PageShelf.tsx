import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { providerPageQuery } from "@/api/providers";
import { artShape, majorityShape } from "@/art-shape";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { Shelf } from "@/components/Shelf";
import { collectionLocation } from "@/detail-navigation";
import { HitTile, SourcesUnanswered } from "@/sections/find/Hits";
import { pressPlays, shapeOf } from "@/sections/find/search-hits";
import { useSourceList } from "@/sections/find/SearchOnlineResults";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import { newestLast, newestPart } from "../../../shared/newest-list";
import { providerNames, type ProviderId } from "../../../shared/providers";
import { shelfLength } from "./HomeSources";
import { useLastHeight } from "./RowPlace";

const refreshEvery = 15 * 60_000;

const shelfHits = (
  summary: ReturnType<typeof useSourceList>["summary"],
  provider: ProviderId,
  url: string,
  available: boolean
) => {
  const all = summary.hits?.filter((hit) => hit.live || hit.url !== url) ?? [];
  const newestFirst =
    summary.page && newestLast(provider, summary.page) ? all.toReversed() : all;
  return newestFirst
    .slice(0, shelfLength)
    .map(pressPlays)
    .map((hit) => ({
      ...hit,
      primary: { ...hit.primary, disabled: hit.primary.disabled && !available },
    }));
};

export function PageShelf({
  provider,
  url,
  name,
}: {
  provider: ProviderId;
  url: string;
  name: string;
}) {
  const { credentials, available } = useShell();
  const { connected } = useSessionGate();
  const [near, setNear] = useState<boolean>();
  const [above, setAbove] = useState(false);
  const page = useQuery({
    ...providerPageQuery(credentials, provider, { url }),
    enabled: connected && !!near,
  });
  const part = page.data && newestPart(page.data);
  const { summary } = useSourceList({
    provider,
    url: part?.url ?? url,
    cursor: page.data?.lastCursor,
    isPaged: true,
    isWanted: !!near,
    refreshEvery,
  });
  const loading = !summary.page && !summary.error;
  const { root, lastHeight } = useLastHeight(url, loading || summary.error);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser says when the row comes near.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (!last) return;
        setNear((was) => was || last.isIntersecting);
        if (last.boundingClientRect.top < 0) setAbove(true);
      },
      { rootMargin: "200px" }
    );
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [root]);
  const hits = shelfHits(summary, provider, url, available);
  const shape = majorityShape(
    hits.map(shapeOf),
    artShape(providerNames[provider], "episode")
  );
  return (
    <div
      ref={root}
      className="grid min-w-0 content-start gap-2"
      data-unsettled={
        (near !== false && loading && !lastHeight && !above) || undefined
      }
      style={loading ? { minHeight: lastHeight } : undefined}
    >
      <Shelf
        title={name}
        href={collectionLocation({ provider, url })}
        loading={loading}
      >
        {loading ? (
          <MediaTilesSkeleton shape={shape} />
        ) : (
          hits.map((hit, index) => (
            <HitTile
              key={hit.id}
              hit={hit}
              showSource={false}
              pageFirst={index === 0}
            />
          ))
        )}
      </Shelf>
      <SourcesUnanswered summaries={[[name, summary]]} />
      {!loading && !hits.length && !summary.error && (
        <p className="text-muted-foreground text-sm">Nothing here right now.</p>
      )}
    </div>
  );
}
