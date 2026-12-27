import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { providerPageQuery } from "@/api/providers";
import { artShape, majorityShape } from "@/art-shape";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { Shelf } from "@/components/Shelf";
import { collectionLocation } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { pressPlays, shapeOf } from "@/sections/find/search-hits";
import { SearchOnlineResults, type SearchResultSummary } from "@/sections/find/SearchOnlineResults";
import { HitTile, SourcesUnanswered } from "@/sections/find/Hits";
import { useShell } from "@/sections/shell/shell-context";
import { storage } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { providerNames, type ProviderId } from "../../../shared/providers";
import { shelfLength } from "./HomeSources";
import { newestLast, newestPart } from "./newest-list";

// A TV can show Home all day; four reads an hour are few for the source and soon enough for an episode.
const refreshEvery = 15 * 60_000;

/**
 * A section a person added (Add to Home): the newest of what its page lists, each played by a press; its heading opens
 * the page. It is read once it nears the view, so many sections, or slow ones, don't take Home's connections.
 */
export function PageShelf({
  provider,
  url,
  name,
}: {
  provider: ProviderId;
  url: string;
  name: string;
}) {
  const { credentials, available, openProvider } = useShell();
  const { connected, run, videoQualityPreference } = useSessionGate();
  const root = useRef<HTMLDivElement>(null);
  // Undefined until the browser says so.
  const [near, setNear] = useState<boolean>();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const { boundingClientRect, isIntersecting } = entries.at(-1)!;
        setNear((was) => was || isIntersecting);
        // It is above what people see, where it may grow unseen: they went past it, or come up to it.
        if (boundingClientRect.top < 0) setLate(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const page = useQuery({
    ...providerPageQuery(credentials, provider, { url }),
    enabled: connected && !!near,
  });
  const part = page.data && newestPart(page.data);
  const [summary, setSummary] = useState<SearchResultSummary>();
  const report = useCallback((_: string, next: SearchResultSummary) => setSummary(next), []);
  const loading = !summary?.page && !summary?.error;
  // An offline Twitch channel's page lists the channel itself first, which the heading opens.
  const all = summary?.hits?.filter((hit) => hit.live || hit.url !== url) ?? [];
  const newestFirst = summary?.page && newestLast(provider, summary.page) ? all.toReversed() : all;
  // A tile stays enabled while its press starts it: a remote would lose its place on Home with it.
  const hits = newestFirst
    .slice(0, shelfLength)
    .map(pressPlays)
    .map((hit) => ({
      ...hit,
      primary: { ...hit.primary, disabled: hit.primary.disabled && !available },
    }));
  const shape = majorityShape(hits.map(shapeOf), artShape(providerNames[provider], "episode"));
  // Its titles decide how tall it stands, and they arrive after the rows below are drawn. Until then it is as tall as it
  // last was on this device. The first time nobody knows, so the rows below wait for it out of sight (index.css) once it
  // comes near, but not for long, as its site may not answer.
  const heightKey = `couch.section-height:${url}`;
  const lastHeight = Number(storage.getItem(heightKey));
  const filled = hits.length > 0;
  useEffect(() => {
    if (!filled) return;
    const observer = new ResizeObserver(([entry]) =>
      storage.setItem(heightKey, String(entry!.borderBoxSize[0]!.blockSize)),
    );
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, [filled, heightKey]);
  useEffect(() => {
    if (!near) return;
    const timer = setTimeout(() => setLate(true), 4_000);
    return () => clearTimeout(timer);
  }, [near]);
  return (
    // Placeholders below the view hold still: their pulse is styled anew in every frame the page draws, such as a scroll's.
    <div
      ref={root}
      className={cn(
        "grid min-w-0 content-start gap-2",
        !near && "**:data-[slot=skeleton]:animate-none",
      )}
      data-unsettled={(near !== false && loading && !lastHeight && !late) || undefined}
      style={loading ? { minHeight: lastHeight } : undefined}
    >
      {near && (
        <SearchOnlineResults
          provider={provider}
          query=""
          url={part?.url ?? url}
          cursor={page.data?.lastCursor}
          paged
          refreshEvery={refreshEvery}
          onOpenCollection={openProvider}
          onResults={report}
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
      <Shelf title={name} href={collectionLocation({ provider, url })} loading={loading}>
        {loading ? (
          <MediaTilesSkeleton shape={shape} />
        ) : (
          hits.map((hit, index) => (
            <li key={hit.id} className="flex shrink-0">
              <HitTile natural hit={hit} shape={shape} showSource={false} pageFirst={index === 0} />
            </li>
          ))
        )}
      </Shelf>
      {summary && <SourcesUnanswered summaries={[[name, summary]]} />}
      {!loading && !hits.length && !summary.error && (
        <p className="text-sm text-muted-foreground">Nothing here right now.</p>
      )}
    </div>
  );
}
