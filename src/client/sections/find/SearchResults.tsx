import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Spinner,
} from "@avoid.quest/ui";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { majorityShape, type ArtShape } from "@/art-shape";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { Shelf, ShelfHeading } from "@/components/Shelf";
import { cn } from "@/lib/utils";
import { houseSource, searchLocation, type SearchRouteState } from "@/search";
import { hasScope, scopeLabels, type SearchScope } from "@/search-palette";
import { useWide } from "@/useDesktop";
import { BestMatch, BestMatchSkeleton } from "./BestMatch";
import { HitList, HitTile, SourcesUnanswered } from "./Hits";
import { FoundDevices, FoundSettings } from "./HouseThings";
import { artistSongs, groupLabels, type Group, type GroupId } from "./search-groups";
import { names, resultMeta, shapeOf } from "./search-hits";
import { SearchFilters } from "./SearchFilters";
import type { SearchHit } from "./SearchOnlineResults";
import { useFirstVerb } from "./useFirstVerb";
import { useSearch } from "./useSearch";

// What people choose by its picture stands as a shelf, what they choose by its name as rows. Both are samples; the
// heading opens the rest.
const asShelf: readonly GroupId[] = ["albums", "films", "videos"];
const rowLimit = 6,
  shelfLimit = 12;
const groupSources = { shared: "Shared sources", house: houseSource };
const isWholeSource = (source: string) => Object.values(groupSources).includes(source);
// How many of the best match's songs stand beside it: no higher than its picture, whose room is kept.
const songsBeside = 3;
const limitOf = (id: GroupId) => (asShelf.includes(id) ? shelfLimit : rowLimit);
const metaByGroup: Record<GroupId, (hit: SearchHit) => string> = {
  shared: (hit) => resultMeta(hit, "shared"),
  house: (hit) => resultMeta(hit, "house"),
  songs: (hit) => resultMeta(hit, "songs"),
  albums: (hit) => resultMeta(hit, "albums"),
  films: (hit) => resultMeta(hit, "films"),
  videos: (hit) => resultMeta(hit, "videos"),
  mixes: (hit) => resultMeta(hit, "mixes"),
  stations: (hit) => resultMeta(hit, "stations"),
  channels: (hit) => resultMeta(hit, "channels"),
};
const defaultMeta = (hit: SearchHit) => resultMeta(hit);
const sameStrings = (before?: readonly string[], after?: readonly string[]) =>
  before === after ||
  (!!before &&
    !!after &&
    before.length === after.length &&
    before.every((value, index) => value === after[index]));
const sameHit = (before: SearchHit, after: SearchHit) =>
  before === after ||
  (before.id === after.id &&
    before.primary === after.primary &&
    before.actions === after.actions &&
    before.title === after.title &&
    before.meta === after.meta &&
    before.duration === after.duration &&
    before.position === after.position &&
    sameStrings(before.also, after.also));
const sameHits = (before: readonly SearchHit[], after: readonly SearchHit[]) =>
  before.length === after.length &&
  before.every((hit, index) => {
    const other = after[index];
    return !!other && sameHit(hit, other);
  });

const twoColumns =
  "grid grid-cols-1 gap-x-12 border-t-0 lg:grid-cols-2 [&>li]:border-0 [&>li]:py-1.5";
// A kind on its own fills the page: its tiles wrap as ProviderPage's posters do, each as wide as its column.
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
 * The results of the header's search: what to narrow it to, the best match with its songs, then a part per kind, in one
 * order whatever source each came from (useSearch). Nothing moves once it shows. How many sources are still asked, and
 * which didn't answer, closes the page.
 */
export function SearchResults({
  searchState,
  onSearchChange,
  onManageSources,
  active,
  connected,
}: {
  searchState: SearchRouteState;
  onSearchChange: (state: SearchRouteState) => void;
  onManageSources?: () => void;
  active: boolean;
  connected: boolean;
}) {
  const { query, kind, source } = searchState;
  const scope: SearchScope = { kind, source };
  const panel = useRef<HTMLElement>(null);
  const { best, awaitsBest, isComplete, groups, loose, count, things, asking, summaries, sources } =
    useSearch({
      query,
      scope,
      active,
      // A kind, what is shared and what the house has show whole on their own.
      limit: kind || isWholeSource(source) ? undefined : limitOf,
    });
  const { devices, settings } = things;
  const isWide = useWide();
  const beside = useMemo(
    () => (isWide && !kind ? artistSongs(best, groups).slice(0, songsBeside) : []),
    [isWide, kind, best, groups],
  );
  const shown = groups
    .map((group) => ({ ...group, hits: group.hits.filter((hit) => !beside.includes(hit)) }))
    .filter((group) => group.hits.length);
  const onFilterChange = useCallback(
    (next: SearchScope) => onSearchChange({ query, kind: next.kind, source: next.source }),
    [onSearchChange, query],
  );
  useFirstVerb(panel, !!best && !best.primary.disabled, query);
  // A result that goes (Hide) leaves the focus with what took its place.
  const focusedHit = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!active || !focusedHit.current || document.activeElement !== document.body) return;
    const id = CSS.escape(focusedHit.current);
    const target =
      panel.current?.querySelector<HTMLElement>(
        `[data-hit-id="${id}"] [data-play], [data-hit-id="${id}"][data-media-tile]`,
      ) ?? panel.current?.querySelector<HTMLElement>("[data-play], [data-media-tile]");
    target?.focus({ preventScroll: true });
  }, [groups, best, active]);
  useEffect(() => {
    focusedHit.current = undefined;
  }, [query]);
  const isDone = connected && !asking.length;
  const nothing =
    isDone && !count && !loose.length && !devices.found.length && !settings.found.length;
  const more = summaries.flatMap(([, summary]) => (summary.more ? [summary] : []));
  const searching =
    asking.length > 2 ? `Searching ${asking.length} sources` : `Searching ${names(asking)}`;
  const ofTheHouse = shown.filter(({ id }) => id === "shared" || id === "house"),
    ofTheSources = shown.filter((group) => !ofTheHouse.includes(group));
  const kindOf = (group: Group) => (
    <Kind
      key={group.id}
      group={group}
      isWhole={!!kind || isWholeSource(source)}
      pageFirst={!best && group === shown[0]}
      href={
        group.id === "shared" || group.id === "house"
          ? searchLocation({ query, source: groupSources[group.id] })
          : searchLocation({ query, source, kind: group.id })
      }
    />
  );
  return (
    <section
      ref={panel}
      className="min-w-0 space-y-8"
      aria-label="Search results"
      onFocusCapture={(event) => {
        focusedHit.current = event.target.closest<HTMLElement>("[data-hit-id]")?.dataset.hitId;
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget instanceof Node && !panel.current?.contains(event.relatedTarget))
          focusedHit.current = undefined;
      }}
    >
      <h1 className="sr-only">Results for “{query}”</h1>
      {/* On a phone or touch screen it stays under the header while the results scroll. */}
      <div className="touch:sticky touch:top-(--top-bar) touch:z-20 touch:-mx-(--gutter) touch:-mt-7 touch:mb-3 touch:bg-background touch:px-(--gutter) touch:py-2">
        <SearchFilters scope={scope} onChange={onFilterChange} />
      </div>
      <p role="status" className="sr-only">
        {!count && asking.length
          ? `Searching for “${query}”…`
          : `${count} ${count === 1 ? "result" : "results"} for “${query}”.`}
      </p>
      {/* A search that is a device's or a setting's whole name means that. */}
      {devices.isNamed && <FoundDevices rows={devices.found} />}
      {settings.isNamed && <FoundSettings settings={settings.found.slice(0, rowLimit)} />}
      {awaitsBest && (
        <>
          <BestMatchSkeleton searching={connected ? searching : undefined} />
          {!shown.length && (
            <div className="lg:[&>div]:grid lg:[&>div]:grid-cols-2 lg:[&>div]:gap-x-12 **:border-0">
              <MediaRowsSkeleton compact count={rowLimit} label="Loading search results…" />
            </div>
          )}
        </>
      )}
      {best && (
        <div className="grid items-center gap-x-12 lg:grid-cols-2">
          <BestMatch key={best.id} hit={best} />
          {beside.length > 0 && (
            <Rows hits={beside} label={`Songs by ${best.title}`} className="lg:grid-cols-1" />
          )}
        </div>
      )}
      {ofTheHouse.map(kindOf)}
      {!devices.isNamed && <FoundDevices rows={devices.found} />}
      {ofTheSources.map(kindOf)}
      {/* Once nothing can come above them, or they would jump away under a finger. */}
      {!settings.isNamed && isComplete && (
        <FoundSettings settings={settings.found.slice(0, rowLimit)} />
      )}
      {/* Where a kind is only sampled, its heading leads to all of it. */}
      {kind && more.length > 0 && (
        <Button
          variant="secondary"
          disabled={more.every((summary) => summary.moreDisabled)}
          onClick={() => more.forEach((summary) => summary.more?.())}
        >
          More
        </Button>
      )}
      {nothing && !summaries.some(([, summary]) => summary.error) && (
        <Empty role="status">
          <EmptyHeader>
            <EmptyTitle>
              <h2>
                Nothing {hasScope(scope) ? `in ${scopeLabels(scope).join(" on ")}` : "found"} for “
                {query}”
              </h2>
            </EmptyTitle>
            {!hasScope(scope) && (
              <EmptyDescription>Try fewer words or paste a link.</EmptyDescription>
            )}
          </EmptyHeader>
          {hasScope(scope) ? (
            <EmptyContent>
              <Button
                data-page-first
                variant="secondary"
                onClick={() => onSearchChange({ query, source: "All" })}
              >
                Search everything
              </Button>
            </EmptyContent>
          ) : (
            onManageSources && (
              <EmptyContent>
                <Button variant="secondary" onClick={onManageSources}>
                  Add a source
                </Button>
              </EmptyContent>
            )
          )}
        </Empty>
      )}
      {loose.length > 0 && <Loose key={query} hits={loose} query={query} />}
      <div className="grid min-h-11 content-start gap-2">
        {connected && asking.length > 0 && !awaitsBest && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner aria-hidden="true" className="size-3.5" />
            {searching}
          </p>
        )}
        <SourcesUnanswered summaries={summaries} />
      </div>
      {sources}
    </section>
  );
}

type RowsProps = {
  hits: SearchHit[];
  label: string;
  id?: GroupId;
  pageFirst?: boolean;
  className?: string;
};

/** Results by name, two to a line where there is room. */
const Rows = memo(
  function Rows({ hits, label, id, pageFirst, className }: RowsProps) {
    return (
      <HitList
        compact
        hits={hits}
        label={label}
        meta={id ? metaByGroup[id] : defaultMeta}
        pageFirst={pageFirst}
        className={cn(twoColumns, className)}
      />
    );
  },
  (before, after) =>
    before.label === after.label &&
    before.id === after.id &&
    before.pageFirst === after.pageFirst &&
    before.className === after.className &&
    sameHits(before.hits, after.hits),
);

type KindProps = { group: Group; isWhole: boolean; href: string; pageFirst: boolean };
/** Every answer groups all of it anew; a kind none of whose hits changed isn't drawn again. */
const isSameKind = (before: KindProps, after: KindProps) =>
  before.isWhole === after.isWhole &&
  before.href === after.href &&
  before.pageFirst === after.pageFirst &&
  before.group.room === after.group.room &&
  sameHits(before.group.hits, after.group.hits);

/** What was found of one kind: a sample whose heading opens all of it, or all of it. */
const Kind = memo(function Kind({
  group: { id, hits, room },
  isWhole,
  href,
  pageFirst,
}: KindProps) {
  const label = groupLabels[id];
  if (!asShelf.includes(id))
    return (
      <section aria-label={label} className="grid min-w-0 gap-2">
        {/* The chosen kind says it already. */}
        {!isWhole && <ShelfHeading title={label} href={href} />}
        <Rows
          id={id}
          hits={isWhole ? hits : hits.slice(0, room)}
          label={label}
          pageFirst={pageFirst}
          // A phone's column is as high as two of these.
          className={cn(!isWhole && "max-lg:[&>li:nth-child(n+5)]:hidden")}
        />
      </section>
    );
  const shape = majorityShape(hits.slice(0, shelfLimit).map(shapeOf));
  const tile = (hit: SearchHit, index: number, className?: string) => (
    <HitTile
      hit={hit}
      shape={shape}
      meta={resultMeta(hit, id)}
      pageFirst={pageFirst && index === 0}
      className={className}
    />
  );
  if (isWhole)
    return (
      <ul
        aria-label={label}
        className={cn("grid list-none gap-x-4 gap-y-6 p-0", gridColumns[shape])}
      >
        {hits.map((hit, index) => (
          <li key={hit.id} className="@container min-w-0">
            {tile(
              hit,
              index,
              cn(
                "w-full [&_[data-media-tile]]:w-full [&_[data-tile-art]]:w-full",
                fluidTile[shape],
              ),
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <Shelf title={label} href={href}>
      {hits.slice(0, shelfLimit).map((hit, index) => (
        <li key={hit.id} className="shrink-0">
          {tile(hit, index)}
        </li>
      ))}
    </Shelf>
  );
}, isSameKind);

/** What came back without every word of the query waits behind one line, so a stray hit never leads. */
function Loose({ hits, query }: { hits: SearchHit[]; query: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="grid gap-3">
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            className="-ml-2.5 h-auto min-h-8 max-w-full justify-self-start text-left whitespace-normal text-muted-foreground touch:min-h-11"
          />
        }
      >
        {open ? "Hide" : "Show"} {hits.length}{" "}
        {hits.length === 1 ? "result that doesn't" : "results that don't"} mention “{query}”
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Rows hits={hits} label="Other results" />
      </CollapsibleContent>
    </Collapsible>
  );
}
