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
  type FocusEvent,
  type RefObject,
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
import type { SearchHit, SearchResultSummary } from "./SearchOnlineResults";
import { useFirstVerb } from "./useFirstVerb";
import { useSearch } from "./useSearch";

const asShelf: readonly GroupId[] = ["albums", "films", "videos"];
const rowLimit = 6,
  shelfLimit = 12;
const groupSources = { shared: "Shared sources", house: houseSource };
const isOneGroup = ({ kind, source }: SearchScope) =>
  !!kind || Object.values(groupSources).includes(source);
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
function useFocusKept(
  panel: RefObject<HTMLElement | null>,
  query: string,
  active: boolean,
  { groups, best }: Pick<ReturnType<typeof useSearch>, "groups" | "best">
) {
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
  }, [panel, groups, best, active, query]);
  return {
    onFocusCapture: (event: FocusEvent<HTMLElement>) => {
      const hit = event.target.closest<HTMLElement>("[data-hit-id]");
      focusedHit.current = { query, id: hit?.dataset.hitId };
    },
    onBlurCapture: (event: FocusEvent<HTMLElement>) => {
      if (
        event.relatedTarget instanceof Node &&
        !panel.current?.contains(event.relatedTarget)
      )
        focusedHit.current = { query };
    },
  };
}

function Awaited({
  searching,
  hasRows,
}: {
  searching?: string;
  hasRows: boolean;
}) {
  return (
    <>
      <BestMatchSkeleton searching={searching} />
      {hasRows && (
        <div className="**:border-0 lg:[&>div]:grid lg:[&>div]:grid-cols-2 lg:[&>div]:gap-x-12">
          <MediaRowsSkeleton count={rowLimit} label="Loading search results…" />
        </div>
      )}
    </>
  );
}

function Best({ hit, beside }: { hit: SearchHit; beside: SearchHit[] }) {
  return (
    <div className="grid items-center gap-x-12 lg:grid-cols-2">
      <BestMatch key={identityOf(hit)} hit={hit} />
      {beside.length > 0 && (
        <Rows
          hits={beside}
          label={`Songs by ${hit.title}`}
          className="lg:grid-cols-1"
        />
      )}
    </div>
  );
}

function Nothing({
  query,
  scope,
  onSearchEverything,
  onManageSources,
}: {
  query: string;
  scope: SearchScope;
  onSearchEverything: () => void;
  onManageSources?: () => void;
}) {
  const isNarrow = hasScope(scope);
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The tag is the component's own, and all of it is told.
    <Empty role="status" className="my-6">
      <EmptyHeader>
        <EmptyTitle>
          <h2>
            Nothing{" "}
            {isNarrow ? `in ${scopeLabels(scope).join(" on ")}` : "found"} for “
            {query}”
          </h2>
        </EmptyTitle>
        {!isNarrow && (
          <EmptyDescription>Try fewer words or paste a link.</EmptyDescription>
        )}
      </EmptyHeader>
      {isNarrow ? (
        <EmptyContent>
          <Button
            data-page-first
            variant="secondary"
            onClick={onSearchEverything}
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
  );
}

function MoreOf({ summaries }: { summaries: SearchResultSummary[] }) {
  const more = summaries.filter((summary) => summary.more);
  if (!more.length) return null;
  return (
    <Button
      variant="secondary"
      disabled={more.every((summary) => summary.moreDisabled)}
      onClick={() => {
        for (const summary of more) summary.more?.();
      }}
    >
      More
    </Button>
  );
}

const StillSearching = ({ children }: { children?: string }) =>
  children && (
    <p className="text-muted-foreground flex items-center gap-2 text-sm">
      <Spinner aria-hidden="true" className="size-3.5" />
      {children}
    </p>
  );

const isOfTheHouse = ({ id }: Group) => id in groupSources;
const placeOf = ({ id }: Group, { query, source }: SearchRouteState) =>
  id === "shared" || id === "house"
    ? searchLocation({ query, source: groupSources[id] })
    : searchLocation({ query, source, kind: id });
const searchingIn = (sources: string[]) =>
  `Searching ${sources.length > 2 ? `${sources.length} sources` : names(sources)}`;

function useShown({
  best,
  groups,
  kind,
}: {
  best?: SearchHit;
  groups: Group[];
  kind?: SearchScope["kind"];
}) {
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
  return { beside, shown };
}

const told = (query: string, count: number, isSearching: boolean) =>
  isSearching && !count
    ? `Searching for “${query}”…`
    : `${count} ${count === 1 ? "result" : "results"} for “${query}”.`;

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
  const isWhole = isOneGroup(scope);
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
    limit: isWhole ? undefined : limitOf,
  });
  const { devices, settings } = things;
  const { beside, shown } = useShown({ best, groups, kind });
  const onFilterChange = useCallback(
    (next: SearchScope) =>
      onSearchChange({ query, kind: next.kind, source: next.source }),
    [onSearchChange, query]
  );
  useFirstVerb(panel, !!best && !best.primary.disabled, query);
  const keepsFocus = useFocusKept(panel, query, active, { groups, best });
  const isAsking = asking.length > 0;
  const searching = connected && isAsking ? searchingIn(asking) : undefined;
  const others = [...asking, ...loose, ...devices.found, ...settings.found];
  const hasNothing =
    connected &&
    isComplete &&
    count + others.length === 0 &&
    !summaries.some(([, summary]) => summary.error);
  const kindOf = (group: Group) => (
    <Kind
      key={group.id}
      group={group}
      isWhole={isWhole}
      pageFirst={!best && group === shown[0]}
      href={placeOf(group, searchState)}
    />
  );
  const foundDevices = <FoundDevices rows={devices.found} />;
  const foundSettings = (
    <FoundSettings settings={settings.found.slice(0, rowLimit)} />
  );
  return (
    <section
      ref={panel}
      className="min-w-0 space-y-8"
      aria-label="Search results"
      {...keepsFocus}
    >
      <h1 className="sr-only">Results for “{query}”</h1>
      <SearchFilters scope={scope} onChange={onFilterChange} />
      <output className="sr-only">
        {told(query, count, isAsking || !isComplete)}
      </output>
      {devices.isNamed && foundDevices}
      {settings.isNamed && foundSettings}
      {awaitsBest && <Awaited searching={searching} hasRows={!shown.length} />}
      {best && <Best hit={best} beside={beside} />}
      {shown.filter(isOfTheHouse).map(kindOf)}
      {!devices.isNamed && foundDevices}
      {shown.filter((group) => !isOfTheHouse(group)).map(kindOf)}
      {!settings.isNamed && isComplete && foundSettings}
      {kind && <MoreOf summaries={summaries.map(([, summary]) => summary)} />}
      {hasNothing && (
        <Nothing
          query={query}
          scope={scope}
          onSearchEverything={() => onSearchChange({ query, source: "All" })}
          onManageSources={onManageSources}
        />
      )}
      {loose.length > 0 && <Loose key={query} hits={loose} query={query} />}
      <div className="grid min-h-11 content-start gap-2">
        {!awaitsBest && <StillSearching>{searching}</StillSearching>}
        <SourcesUnanswered summaries={summaries} />
      </div>
    </section>
  );
}
