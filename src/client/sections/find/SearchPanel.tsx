import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { MediaContext } from "@/components/MediaContext";
import { ContentLink } from "@/components/ContentLink";
import { linkOf, searchLocation, type SearchRouteState } from "../../search";
import {
  chipScopes,
  chooseScope,
  hasScope,
  isChosen,
  scopeLabels,
  type SearchScope,
} from "../../search-palette";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isTvPresentation } from "@/session/presentation";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Skeleton,
} from "@avoid.quest/ui";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { PlayButton } from "@/components/PlayButton";
import { waysOf } from "@/components/PlayOn";
import type { Action } from "../../../shared/protocol";
import { linkTarget, type ProviderItem, type VideoQuality } from "../../../shared/providers";
import { collectionLocation, detailHref, useDetailNavigation } from "@/detail-navigation";
import {
  SearchOnlineResults,
  providerNames,
  type SearchHit,
  type SearchResultSummary,
} from "./SearchOnlineResults";
import { Shelf, ShelfHeading } from "@/components/Shelf";
import { groupLabels, type Group } from "./search-groups";
import { useSearch } from "./useSearch";
import { artAspect, majorityShape, type ArtShape } from "@/art-shape";
import { metaLine } from "@/media-caption";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { cn } from "@/lib/utils";
import { hitRelated, HitList, HitTile, SourcesUnanswered } from "./Hits";
import { PastedLink } from "./PastedLink";
import { ScopeChips } from "./ScopeChips";
import { useEnqueueVideoQuality } from "../../video-quality";
import type { SourceKind } from "@/components/sourceTypes";
import { MediaArtwork } from "@/components/MediaArtwork";
import { ArtLevel, useLevel } from "@/components/Level";
import { verbRow } from "@/components/DetailHeader";
import { StageTitle } from "@/components/Stage";
import { roomStyle, useArtworkLight } from "@/components/AmbientLight";
import { hitMeta, hitSources, pressPlays, shapeOf } from "./search-hits";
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
import { coverAt } from "@/cover";
import { ButtonLink } from "@/components/ButtonLink";
import type { PlayOutput } from "../../../shared/play-on";

export type Props = {
  origin: string;
  token: string;
  connected: boolean;
  canPlay: boolean;
  active: boolean;
  defaultQuality?: VideoQuality;
  onCommand?: (action: Action) => Promise<boolean>;
  onManageSources?: (source?: SourceKind) => void;
  onOpenCollection?: (item: ProviderItem) => void;
  searchState: SearchRouteState;
  onSearchChange: (state: SearchRouteState) => void;
};
type Entry = [source: string, summary: SearchResultSummary];

// A shelf is a sample; its heading opens the rest.
const shelfLimit = 12;

// One source's tiles wrap as ProviderPage's posters do, each as wide as its column.
const gridColumns = {
  poster: "grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]",
  square: "grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]",
  round: "grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]",
  video: "grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]",
} as const satisfies Record<ArtShape, string>;
const fluidTile = {
  poster: "[--tile-art:150cqi]",
  square: "[--tile-art:100cqi]",
  round: "[--tile-art:100cqi]",
  video: "[--tile-art:56.25cqi]",
} as const satisfies Record<ArtShape, string>;

/**
 * Search's ground (docs/design.md, Room): the room, lit by the top or focused item's artwork, neutral without one. It
 * stays put behind the page as it scrolls.
 */
function SearchRoom({ thumbnail }: { thumbnail?: string }) {
  const light = useArtworkLight(thumbnail);
  return <div aria-hidden="true" className="room search-room" style={roomStyle(light)} />;
}

/**
 * On the TV the page's first verb (the hero's Play, a list's Play all) takes the focus once it shows and can be pressed,
 * unless the person already pressed something since what it shows (`shows`: the search, the link) began.
 */
export function useFirstVerb(page: RefObject<HTMLElement | null>, ready: boolean, shows: string) {
  const pressed = useRef(false);
  // Before the focus below, so a search that shows its verb at once still takes it.
  useLayoutEffect(() => {
    pressed.current = false;
  }, [shows]);
  useEffect(() => {
    const press = () => {
      pressed.current = true;
    };
    addEventListener("keydown", press, true);
    addEventListener("pointerdown", press, true);
    return () => {
      removeEventListener("keydown", press, true);
      removeEventListener("pointerdown", press, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!ready || pressed.current || !isTvPresentation()) return;
    page.current?.querySelector<HTMLElement>("[data-page-first]")?.focus({ preventScroll: true });
  }, [ready]);
}

/** The query or the list, set large in the display face; with no query yet, a heading named for screen readers alone. */
function SearchTitle({ title }: { title: string }) {
  return (
    <div className="search-title @container">
      <StageTitle title={title}>
        {title || <span className="sr-only">Search results</span>}
      </StageTitle>
    </div>
  );
}

/**
 * The results of the header's search (`searchState`, the route's), on the room: the query set large, what to narrow it
 * to, the best match as a hero, then a shelf per kind, whatever source it came from (useSearch). Sources that didn't
 * answer close the page in one quiet line. Or a pasted link.
 */
export function SearchPanel(props: Props) {
  const { searchState } = props;
  const query = searchState.query;
  const kind = searchState.kind;
  const url = linkOf(query);
  const filter = searchState.source;
  const resultsKey = JSON.stringify([query, props.origin, props.token]);
  const [quality, setQuality, resetQuality] = useEnqueueVideoQuality(
    props.defaultQuality ?? "auto",
  );
  const panel = useRef<HTMLElement>(null);
  const focusedHit = useRef<string | null>(null);
  // The room takes the colour of the focused item, else the best match's; once a hit has the focus, that one holds.
  const [focused, setFocused] = useState<{ key: string; id: string } | null>(null);
  const lit = focused?.key === resultsKey ? focused.id : null;
  const current: SearchScope = { kind, source: filter };
  const isNarrowed = hasScope(current);
  const { best, awaitsBest, groups, loose, count, asking, summaries, sources } = useSearch({
    query: url ? "" : query,
    scope: current,
    active: props.active,
    // A narrowed search shows all it finds.
    limit: isNarrowed ? undefined : shelfLimit,
  });
  const litHit = groups.flatMap((group) => group.hits).find((hit) => hit.id === lit) ?? best;
  useFirstVerb(panel, !!best && !best.primary.disabled, resultsKey);
  useLayoutEffect(() => {
    if (!props.active || !focusedHit.current || document.activeElement !== document.body) return;
    const row =
      panel.current?.querySelector<HTMLElement>(
        `[data-hit-id="${CSS.escape(focusedHit.current)}"] [data-play], [data-hit-id="${CSS.escape(focusedHit.current)}"][data-media-tile]`,
      ) ?? panel.current?.querySelector<HTMLElement>("[data-play], [data-media-tile]");
    row?.focus({ preventScroll: true });
  }, [groups, props.active]);
  // A shelf heading that changed the source, or a chip that went once unchosen, left with its control; the focus goes to
  // the chosen chip.
  const shownFilters = useRef(`${kind}:${filter}`);
  useLayoutEffect(() => {
    if (shownFilters.current === `${kind}:${filter}`) return;
    shownFilters.current = `${kind}:${filter}`;
    if (document.activeElement === document.body)
      panel.current
        ?.querySelector<HTMLElement>('[data-chip][aria-pressed="true"]')
        ?.focus({ preventScroll: true });
  }, [kind, filter]);
  const chips = [
    {
      label: "All",
      checked: !isNarrowed,
      onPress: () => props.onSearchChange({ query, source: "All" }),
    },
    ...chipScopes(current).map((scope) => ({
      label: scope.label,
      checked: isChosen(current, scope),
      onPress: () => props.onSearchChange({ ...searchState, ...chooseScope(current, scope) }),
    })),
  ];
  const everything = () => props.onSearchChange({ query, source: "All" });
  const [looseOpen, setLooseOpen] = useState(false);
  return (
    <section
      ref={panel}
      className="min-w-0 space-y-8"
      aria-label={url ? "Pasted link" : "Search results"}
      onFocusCapture={(event) => {
        focusedHit.current =
          (event.target as HTMLElement).closest<HTMLElement>("[data-hit-id]")?.dataset.hitId ??
          null;
        if (focusedHit.current) setFocused({ key: resultsKey, id: focusedHit.current });
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget instanceof Node && !panel.current?.contains(event.relatedTarget))
          focusedHit.current = null;
      }}
    >
      {!url && (
        <>
          <SearchRoom thumbnail={coverAt(litHit?.thumbnail, litHit?.images, 16)} />
          <SearchTitle title={query} />
          {/* On a phone or touch screen it stays under the header while the shelves scroll, as the palette's does. */}
          <div className="min-h-control touch:sticky touch:top-(--top-bar) touch:z-20 touch:-mx-(--gutter) touch:-mt-2 touch:mb-6 touch:min-h-15 touch:bg-background touch:px-(--gutter) touch:py-2">
            <ScopeChips chips={chips} />
          </div>
          <p role="status" className="sr-only">
            {!count && asking.length
              ? `Searching for “${query}”…`
              : `${count} ${count === 1 ? "result" : "results"} for “${query}”.`}
            {asking.length > 0 &&
              ` ${asking.length === 1 ? `Still asking ${asking[0]}.` : `Still asking ${asking.length} sources.`}`}
          </p>
          {/* The best match's place is kept while it is chosen, so nothing under it moves when it comes. */}
          {awaitsBest && <HeroSkeleton />}
          {best && <TopResult key={best.id} hit={best} />}
          {awaitsBest && !groups.length && <ShelfSkeleton />}
          {groups.map((group, index) => (
            <ResultGroup
              key={group.id}
              group={group}
              // Narrowed, a kind fills the page.
              whole={isNarrowed}
              pageFirst={!best && index === 0}
              href={
                group.id === "shared"
                  ? searchLocation({ ...searchState, source: "Shared sources" })
                  : searchLocation({ ...searchState, kind: group.id })
              }
            />
          ))}
          {isNarrowed && <MoreResults summaries={summaries} />}
          {/* A scope that holds nothing says so, with the way back to everything the query finds. */}
          {props.connected && isNarrowed && !asking.length && !count && !loose.length && (
            <Empty role="status">
              <EmptyHeader>
                <EmptyTitle>
                  <h2>
                    Nothing in {scopeLabels({ kind, source: filter }).join(" on ")} for “{query}”
                  </h2>
                </EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button data-page-first variant="outline" onClick={everything}>
                  Search everything
                </Button>
              </EmptyContent>
            </Empty>
          )}
          {props.connected &&
            !isNarrowed &&
            !asking.length &&
            !count &&
            !summaries.some(([, summary]) => summary.error) && (
              <Empty role="status">
                <EmptyHeader>
                  <EmptyTitle>
                    <h2>Nothing found for “{query}”</h2>
                  </EmptyTitle>
                  <EmptyDescription>Try fewer words or paste a link.</EmptyDescription>
                </EmptyHeader>
                {props.onManageSources && (
                  <EmptyContent>
                    <Button variant="outline" onClick={() => props.onManageSources?.()}>
                      Add a source
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )}
          {/* What came back without every word of the query waits behind one line, so a stray hit never leads. */}
          {loose.length > 0 && (
            <Collapsible open={looseOpen} onOpenChange={setLooseOpen} className="grid gap-3">
              <CollapsibleTrigger
                render={
                  <Button
                    variant="ghost"
                    className="-ml-2.5 h-auto min-h-8 max-w-full justify-self-start text-left whitespace-normal text-muted-foreground"
                  />
                }
              >
                {looseOpen ? "Hide" : "Show"} {loose.length}{" "}
                {loose.length === 1 ? "result that doesn't" : "results that don't"} mention “{query}
                ”
              </CollapsibleTrigger>
              <CollapsibleContent>
                <HitList hits={loose} label="Other results" compact />
              </CollapsibleContent>
            </Collapsible>
          )}
          {/* Sources that didn't answer close the page in one quiet line, so the results lead. */}
          <SourcesUnanswered summaries={summaries} />
          {sources}
        </>
      )}
      {url && linkTarget(url)?.shape === "playlist" && (
        <PastedList key={url} url={url} {...props} quality={quality} onDone={resetQuality} />
      )}
      {url && linkTarget(url)?.shape !== "playlist" && (
        <PastedLink
          key={url}
          url={url}
          {...props}
          quality={quality}
          onQualityChange={setQuality}
          onDone={resetQuality}
        />
      )}
    </section>
  );
}

/**
 * The closest match as a hero on the room: its artwork standing as an object, its title, one meta line and its links,
 * then its main verb (focused first, on the TV too), Queue and its menu. On a phone the artwork sits beside the title, so
 * the first screen holds the shelves too.
 */
function TopResult({ hit }: { hit: SearchHit }) {
  const main = hit.primary,
    // Join and Open have no other place to play: their verbs stay in "…".
    plays = ["Play", "Play all", "Resume"].includes(main.label);
  const queue = hit.actions.find(
    (action) => !plays && (action.label === "Queue" || action.label === "Queue all"),
  );
  const ways = plays ? waysOf(hit.actions) : [];
  const rest = useItemMenu(
    hit.actions.filter(
      (action) => action !== queue && action.label !== main.label && !ways.includes(action),
    ),
  );
  const meta = hitMeta(hit);
  const level = useLevel(hitSources(hit));
  return (
    <section
      data-search-top
      data-hit-id={hit.id}
      aria-label={hit.title}
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 md:grid-rows-[1fr_auto] md:gap-x-8 md:gap-y-3"
    >
      {/* Its shape's frame at a set height, as Details draws it, standing in the room with its shadow. */}
      <div
        aria-hidden="true"
        className={cn(
          "relative h-24 max-w-[36vw] overflow-hidden rounded-sm shadow-(--object-shadow) md:row-span-2 md:h-56 md:max-w-[40vw]",
          artAspect[shapeOf(hit)],
          shapeOf(hit) === "round" && "rounded-full",
        )}
      >
        <MediaArtwork
          thumbnail={hit.thumbnail}
          images={hit.images}
          title={hit.title}
          collection={!!hit.collection && hit.collection !== "Album"}
          className="aspect-auto size-full object-cover"
        />
        <ArtLevel level={level} className="max-md:size-6 max-md:text-xs" />
      </div>
      <div className="grid min-w-0 gap-1 md:self-end">
        <h2 className="break-words text-xl leading-tight font-semibold tracking-tight md:text-4xl md:leading-[1.02] md:tracking-[-.03em]">
          {main.href ? (
            <ContentLink href={main.href} className="no-underline hover:underline">
              {hit.title}
            </ContentLink>
          ) : (
            hit.title
          )}
        </h2>
        {meta && <p className="text-sm text-muted-foreground break-words tabular-nums">{meta}</p>}
        <MediaContext {...hitRelated(hit)} />
      </div>
      <div
        data-nav-row
        className={cn(
          "col-span-2 min-w-0 md:col-span-1 md:col-start-2",
          verbRow,
          plays &&
            "max-md:[&>[data-row-options]]:ml-0! max-md:[&>[data-slot=button-group]]:flex-1 max-md:[&>p]:order-last",
        )}
      >
        {plays ? (
          <PlayButton
            pageFirst
            title={hit.title}
            label={main.label}
            disabled={main.disabled}
            onPlay={main.run}
            actions={ways}
          />
        ) : main.href && !main.disabled ? (
          <ButtonLink
            data-page-first
            data-play
            size="lg"
            href={detailHref(main.href)}
            onClick={(event) => {
              if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return;
              event.preventDefault();
              main.run();
            }}
          >
            {main.label}
          </ButtonLink>
        ) : (
          <Button data-page-first data-play size="lg" disabled={main.disabled} onClick={main.run}>
            {main.label}
          </Button>
        )}
        {queue && (
          <Button variant="ghost" size="lg" disabled={queue.disabled} onClick={queue.run}>
            {queue.label}
          </Button>
        )}
        <ItemMenu menu={rest} size="icon-lg" title={hit.title} className="opacity-100" />
      </div>
    </section>
  );
}

/** The closest match's place while it is chosen. */
function HeroSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 md:grid-rows-[1fr_auto] md:gap-x-8 md:gap-y-3"
    >
      <Skeleton className="size-24 rounded-none md:row-span-2 md:size-56" />
      <div className="grid gap-2 md:self-end">
        <Skeleton className="h-7 w-3/5 max-w-96 md:h-8" />
        <Skeleton className="h-4 w-2/5 max-w-64" />
      </div>
      <div className="col-span-2 flex flex-wrap gap-2 md:col-span-1 md:col-start-2">
        <Skeleton className="h-11 w-28 max-md:w-full" />
        <Skeleton className="h-11 w-20" />
        <Skeleton className="size-10" />
      </div>
    </div>
  );
}

/** A shelf's place while the first results come. */
function ShelfSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-3">
      <div className="flex min-h-11 items-center">
        <Skeleton className="h-6 w-40" />
      </div>
      <ol className="-m-1 flex gap-4 overflow-hidden p-1 pb-3">
        <MediaTilesSkeleton shape="square" />
      </ol>
    </div>
  );
}

/** A pasted list's cold load in the geometry it becomes. */
function SearchSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading search results…"
      data-loading="search"
      className="space-y-8"
    >
      <HeroSkeleton />
      <ShelfSkeleton />
    </div>
  );
}

/** What was found of one kind: a shelf whose heading opens all of it, or, when it is the `whole` page, a grid. */
function ResultGroup({
  group,
  whole,
  href,
  pageFirst,
}: {
  group: Group;
  whole: boolean;
  href: string;
  pageFirst: boolean;
}) {
  const shape = majorityShape(group.hits.slice(0, shelfLimit).map(shapeOf));
  // A word every hit shares (an "Album" among albums) says nothing, so it goes.
  const showCollection = !(
    group.hits.length > 1 &&
    group.hits.every((hit) => hit.collection && hit.collection === group.hits[0]?.collection)
  );
  if (whole)
    return (
      <section aria-label={groupLabels[group.id]} className="grid gap-2">
        <ShelfHeading title={groupLabels[group.id]} />
        <ul className={cn("grid list-none gap-x-4 gap-y-6 p-0", gridColumns[shape])}>
          {group.hits.map((hit, index) => (
            <li key={hit.id} className="@container min-w-0">
              <HitTile
                hit={hit}
                shape={shape}
                showCollection={showCollection}
                pageFirst={pageFirst && index === 0}
                className={cn(
                  "w-full [&_[data-media-tile]]:w-full [&_[data-tile-art]]:w-full",
                  fluidTile[shape],
                )}
              />
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <Shelf title={groupLabels[group.id]} href={href}>
      {group.hits.slice(0, shelfLimit).map((hit, index) => (
        <li key={hit.id} className="shrink-0">
          <HitTile
            hit={hit}
            shape={shape}
            showCollection={showCollection}
            pageFirst={pageFirst && index === 0}
          />
        </li>
      ))}
    </Shelf>
  );
}

/** What each source has beyond what it sent. */
function MoreResults({ summaries }: { summaries: Entry[] }) {
  const more = summaries.filter(([, summary]) => summary.more);
  return more.length ? (
    <div className="flex flex-wrap gap-2">
      {more.map(([source, summary]) => (
        <Button
          key={source}
          variant="outline"
          className="h-auto min-h-8 max-w-full whitespace-normal"
          disabled={summary.moreDisabled}
          onClick={summary.more}
        >
          More from {source}
        </Button>
      ))}
    </div>
  ) : null;
}

/**
 * A pasted list (a set, an album, a show, a station's style page) as its own page on the room: its title set large, what
 * it holds, then Play all with every other way to play it (focused first) and Open; then its items, a shelf per show when a radio
 * list gathers several, else as rows.
 */
function PastedList({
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
      <SearchRoom
        thumbnail={
          hits.find((hit) => hit.id === lit)?.thumbnail ?? page?.thumbnail ?? hits[0]?.thumbnail
        }
      />
      <div className="grid gap-4">
        <SearchTitle title={title} />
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
      {summary?.loading && <SearchSkeleton />}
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
