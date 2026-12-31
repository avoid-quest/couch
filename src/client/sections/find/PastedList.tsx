import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Skeleton } from "@avoid.quest/ui";
import { majorityShape } from "@/art-shape";
import { roomStyle, useArtworkLight } from "@/components/AmbientLight";
import { verbRow } from "@/components/DetailHeader";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { PlayButton } from "@/components/PlayButton";
import { Shelf } from "@/components/Shelf";
import { StageTitle } from "@/components/Stage";
import { collectionLocation, useDetailNavigation } from "@/detail-navigation";
import { metaLine } from "@/media-caption";
import {
  linkAction,
  linkWays,
  listLabel,
  listLimit,
  listUnit,
  useListCommand,
  usePastedList,
  type LinkVerb,
} from "@/pasted-link";
import type { PlayOutput } from "../../../shared/play-on";
import { linkTarget, providerNames, type VideoQuality } from "../../../shared/providers";
import { BestMatchSkeleton } from "./BestMatch";
import { HitList, HitTile, SourcesUnanswered } from "./Hits";
import { pressPlays, shapeOf } from "./search-hits";
import { SearchOnlineResults, type SearchResultSummary } from "./SearchOnlineResults";
import type { Props } from "./SearchPanel";
import { useFirstVerb } from "./useFirstVerb";

/**
 * The list's ground (docs/design.md, Room): the room, lit by the focused item's artwork, else the list's. It stays put
 * behind the page as it scrolls.
 */
function ListRoom({ thumbnail }: { thumbnail?: string }) {
  const light = useArtworkLight(thumbnail);
  return <div aria-hidden="true" className="room search-room" style={roomStyle(light)} />;
}

/** The list's name, set large in the display face. */
function ListTitle({ title }: { title: string }) {
  return (
    <div className="search-title @container">
      <StageTitle title={title}>{title}</StageTitle>
    </div>
  );
}

/** A pasted list's cold load in the geometry it becomes. */
function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading this list…" data-loading="search" className="space-y-8">
      <BestMatchSkeleton />
      <div aria-hidden="true" className="grid gap-3">
        <div className="flex min-h-11 items-center">
          <Skeleton className="h-6 w-40" />
        </div>
        <ol className="-m-1 flex gap-4 overflow-hidden p-1 pb-3">
          <MediaTilesSkeleton shape="square" />
        </ol>
      </div>
    </div>
  );
}

/**
 * A pasted list (a set, an album, a show, a station's style page) as its own page on the room: its title set large, what
 * it holds, then Play all with every other way to play it (focused first) and Open; then its items, a shelf per show when a radio
 * list gathers several, else as rows.
 */
export function PastedList({
  url,
  quality,
  onDone,
  ...props
}: Props & { url: string; quality: VideoQuality; onDone: () => void }) {
  const target = linkTarget(url)!;
  const credentials = props.origin && props.token ? props : null;
  const list = usePastedList(credentials, url, target);
  const [summary, setSummary] = useState<SearchResultSummary>();
  const onResults = useCallback((_: string, next: SearchResultSummary) => setSummary(next), []);
  const [pending, setPending] = useState(false);
  const navigation = useDetailNavigation();
  const page = summary?.page;
  const hits = (summary?.hits ?? []).map(pressPlays);
  const [lit, setLit] = useState<string | null>(null);
  const title = list.title ?? page?.title ?? new URL(url).hostname;
  // A radio list of several shows (a station's style page) shelves each show's episodes.
  const shows =
    target.provider === "archives"
      ? [...new Set(hits.map((hit) => hit.creator?.url))].map((show) => ({
          show: hits.find((hit) => hit.creator?.url === show)?.creator,
          hits: hits.filter((hit) => hit.creator?.url === show),
        }))
      : [];
  const meta = metaLine(
    page?.subtitle,
    list.count !== undefined && listUnit(target.provider, list.count),
  );
  const listCommand = useListCommand(props.onCommand);
  // A command sent to another Core, or before a reconnect, no longer changes this one's controls (as PastedLink).
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setPending(false);
    return () => controller.abort();
  }, [props.origin, props.token, props.connected]);
  async function send(verb: LinkVerb, on?: PlayOutput[]) {
    if (!props.onCommand || pending || !lifetime.current) return;
    const signal = lifetime.current.signal;
    setPending(true);
    try {
      const ok = await listCommand(linkAction(url, target, verb, quality, list, on), list, title);
      if (ok && !signal.aborted) onDone();
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  const disabled = !props.connected || pending || !props.onCommand;
  const limit = listLimit(list.count);
  const root = useRef<HTMLElement>(null);
  useFirstVerb(root, !disabled && props.canPlay, url);
  return (
    <section
      ref={root}
      aria-label={title}
      className="space-y-8"
      onFocusCapture={(event) => {
        const id = (event.target as HTMLElement).closest<HTMLElement>("[data-hit-id]")?.dataset
          .hitId;
        if (id) setLit(id);
      }}
    >
      <ListRoom
        thumbnail={
          hits.find((hit) => hit.id === lit)?.thumbnail ?? page?.thumbnail ?? hits[0]?.thumbnail
        }
      />
      <div className="grid gap-4">
        <ListTitle title={title} />
        {meta && <p className="text-meta text-muted-foreground tabular-nums">{meta}</p>}
        <div data-nav-row className={verbRow}>
          <PlayButton
            pageFirst
            title={title}
            label={listLabel("Play all", list.count)}
            disabled={disabled || !props.canPlay}
            onPlay={() => void send("play")}
            actions={linkWays(target, send, { disabled, canPlay: props.canPlay, whole: true })}
          />
          <Button
            variant="ghost"
            size="lg"
            onClick={() => navigation.open(collectionLocation({ provider: target.provider, url }))}
          >
            Open
          </Button>
        </div>
        {limit && (
          <p className="text-meta text-muted-foreground">
            Up next holds 500: Play all keeps the {limit}.
          </p>
        )}
      </div>
      {summary?.loading && <ListSkeleton />}
      {shows.length > 1
        ? shows.map(({ show, hits: episodes }) => {
            const shape = majorityShape(episodes.slice(0, 12).map(shapeOf));
            return (
              <Shelf
                key={show?.url ?? ""}
                title={show?.title ?? title}
                href={show && collectionLocation({ provider: target.provider, url: show.url })}
              >
                {episodes.map((hit) => (
                  <li key={hit.id} className="shrink-0">
                    <HitTile hit={hit} shape={shape} showSource={false} pageFirst={false} />
                  </li>
                ))}
              </Shelf>
            );
          })
        : hits.length > 0 && <HitList hits={hits} label={title} compact showSource={false} />}
      <SourcesUnanswered summaries={summary ? [[providerNames[target.provider], summary]] : []} />
      <SearchOnlineResults
        {...props}
        onResults={onResults}
        provider={target.provider}
        query=""
        url={url}
        paged
        quality={quality}
        onEnqueued={onDone}
      />
    </section>
  );
}
