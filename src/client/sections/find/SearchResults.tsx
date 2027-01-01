import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Spinner,
} from "@avoid.quest/ui";
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { Shelf, ShelfHeading, Wall } from "@/components/Shelf";
import { cn } from "@/lib/utils";
import { identityOf } from "@/search";
import {
  houseSource,
  searchLocation,
  type SearchRouteState,
} from "@/search-route";
import { hasScope, scopeLabels, type SearchScope } from "@/search-scope";
import { useWide } from "@/useRoom";

import { BestMatch, BestMatchSkeleton } from "./BestMatch";
import { HitList, HitTile, SourcesUnanswered } from "./Hits";
import { FoundDevices, FoundSettings } from "./HouseThings";
import {
  artistSongs,
  groupLabels,
  type Group,
  type GroupId,
} from "./search-groups";
import { names, resultMeta } from "./search-hits";
import { SearchFilters } from "./SearchFilters";
import type { SearchHit } from "./SearchOnlineResults";
import { useFirstVerb } from "./useFirstVerb";
import { useSearch } from "./useSearch";

const asShelf: readonly GroupId[] = ["albums", "films", "videos"];
const rowLimit = 6,
  shelfLimit = 12;
const groupSources = { shared: "Shared sources", house: houseSource };
const isWholeSource = (source: string) =>
  Object.values(groupSources).includes(source);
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

const twoColumns = "grid-cols-1 gap-x-7 lg:grid-cols-2";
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
  const {
    best,
    awaitsBest,
    isComplete,
    groups,
    loose,
    count,
    things,
    asking,
    summaries,
  } = useSearch({
    query,
    scope,
    active,
    limit: kind || isWholeSource(source) ? undefined : limitOf,
  });
  const { devices, settings } = things;
  const isWide = useWide();
  const beside = useMemo(
    () =>
      isWide && !kind ? artistSongs(best, groups).slice(0, songsBeside) : [],
    [isWide, kind, best, groups]
  );
  const shown = groups
    .map((group) => ({
      ...group,
      hits: group.hits.filter((hit) => !beside.includes(hit)),
    }))
    .filter((group) => group.hits.length);
  const onFilterChange = useCallback(
    (next: SearchScope) =>
      onSearchChange({ query, kind: next.kind, source: next.source }),
    [onSearchChange, query]
  );
  useFirstVerb(panel, !!best && !best.primary.disabled, query);
  const focusedHit = useRef<{ query: string; id?: string }>({ query });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A result that had the focus and moved has it again.
  useLayoutEffect(() => {
    const focused = focusedHit.current;
    if (
      !active ||
      !focused.id ||
      focused.query !== query ||
      document.activeElement !== document.body
    )
      return;
    const id = CSS.escape(focused.id);
    const target =
      panel.current?.querySelector<HTMLElement>(
        `[data-hit-id="${id}"] [data-play], [data-hit-id="${id}"][data-media-tile]`
      ) ??
      panel.current?.querySelector<HTMLElement>(
        "[data-play], [data-media-tile]"
      );
    target?.focus({ preventScroll: true });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Results that arrive move the one with the focus.
  }, [groups, best, active, query]);
  const isDone = connected && isComplete && !asking.length;
  const nothing =
    isDone &&
    !count &&
    !loose.length &&
    !devices.found.length &&
    !settings.found.length;
  const more = summaries.flatMap(([, summary]) =>
    summary.more ? [summary] : []
  );
  const searching =
    asking.length > 2
      ? `Searching ${asking.length} sources`
      : `Searching ${names(asking)}`;
  const ofTheHouse = shown.filter(
      ({ id }) => id === "shared" || id === "house"
    ),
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
        const hit = event.target.closest<HTMLElement>("[data-hit-id]");
        focusedHit.current = { query, id: hit?.dataset.hitId };
      }}
      onBlurCapture={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !panel.current?.contains(event.relatedTarget)
        )
          focusedHit.current = { query };
      }}
    >
      <h1 className="sr-only">Results for “{query}”</h1>
      <SearchFilters scope={scope} onChange={onFilterChange} />
      <output className="sr-only">
        {!count && (asking.length || !isComplete)
          ? `Searching for “${query}”…`
          : `${count} ${count === 1 ? "result" : "results"} for “${query}”.`}
      </output>
      {devices.isNamed && <FoundDevices rows={devices.found} />}
      {settings.isNamed && (
        <FoundSettings settings={settings.found.slice(0, rowLimit)} />
      )}
      {awaitsBest && (
        <>
          <BestMatchSkeleton
            searching={connected && asking.length ? searching : undefined}
          />
          {!shown.length && (
            <div className="**:border-0 lg:[&>div]:grid lg:[&>div]:grid-cols-2 lg:[&>div]:gap-x-12">
              <MediaRowsSkeleton
                count={rowLimit}
                label="Loading search results…"
              />
            </div>
          )}
        </>
      )}
      {best && (
        <div className="grid items-center gap-x-12 lg:grid-cols-2">
          <BestMatch key={identityOf(best)} hit={best} />
          {beside.length > 0 && (
            <Rows
              hits={beside}
              label={`Songs by ${best.title}`}
              className="lg:grid-cols-1"
            />
          )}
        </div>
      )}
      {ofTheHouse.map(kindOf)}
      {!devices.isNamed && <FoundDevices rows={devices.found} />}
      {ofTheSources.map(kindOf)}
      {!settings.isNamed && isComplete && (
        <FoundSettings settings={settings.found.slice(0, rowLimit)} />
      )}
      {kind && more.length > 0 && (
        <Button
          variant="secondary"
          disabled={more.every((summary) => summary.moreDisabled)}
          onClick={() => {
            for (const summary of more) summary.more?.();
          }}
        >
          More
        </Button>
      )}
      {nothing && !summaries.some(([, summary]) => summary.error) && (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The tag is the component's own, and all of it is told.
        <Empty role="status" className="my-6">
          <EmptyHeader>
            <EmptyTitle>
              <h2>
                Nothing{" "}
                {hasScope(scope)
                  ? `in ${scopeLabels(scope).join(" on ")}`
                  : "found"}{" "}
                for “{query}”
              </h2>
            </EmptyTitle>
            {!hasScope(scope) && (
              <EmptyDescription>
                Try fewer words or paste a link.
              </EmptyDescription>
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
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Spinner aria-hidden="true" className="size-3.5" />
            {searching}
          </p>
        )}
        <SourcesUnanswered summaries={summaries} />
      </div>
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

const Rows = memo(
  function Rows({ hits, label, id, pageFirst, className }: RowsProps) {
    return (
      <HitList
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
    sameHits(before.hits, after.hits)
);

type KindProps = {
  group: Group;
  isWhole: boolean;
  href: string;
  pageFirst: boolean;
};
const isSameKind = (before: KindProps, after: KindProps) =>
  before.isWhole === after.isWhole &&
  before.href === after.href &&
  before.pageFirst === after.pageFirst &&
  before.group.room === after.group.room &&
  sameHits(before.group.hits, after.group.hits);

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
        {!isWhole && <ShelfHeading title={label} href={href} />}
        <Rows
          id={id}
          hits={isWhole ? hits : hits.slice(0, room)}
          label={label}
          pageFirst={pageFirst}
          className={cn(!isWhole && "max-lg:[&>li:nth-child(n+5)]:hidden")}
        />
      </section>
    );
  const tiles = (isWhole ? hits : hits.slice(0, shelfLimit)).map(
    (hit, index) => (
      <HitTile
        key={hit.id}
        hit={hit}
        meta={resultMeta(hit, id)}
        pageFirst={pageFirst && index === 0}
      />
    )
  );
  if (isWhole) return <Wall label={label}>{tiles}</Wall>;
  return (
    <Shelf title={label} href={href}>
      {tiles}
    </Shelf>
  );
}, isSameKind);

function Loose({ hits, query }: { hits: SearchHit[]; query: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="grid gap-3">
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            className="text-muted-foreground touch:min-h-11 -ml-2.5 h-auto min-h-8 max-w-full justify-self-start text-left whitespace-normal"
          />
        }
      >
        {open ? "Hide" : "Show"} {hits.length}{" "}
        {hits.length === 1 ? "result that doesn't" : "results that don't"}{" "}
        mention “{query}”
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Rows hits={hits} label="Other results" />
      </CollapsibleContent>
    </Collapsible>
  );
}
