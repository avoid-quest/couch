import { useEffect, useMemo, useRef, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { Circle, CircleCheck, ListMusic, Play } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { FilterChoice, FilterInput } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { lazyNamed, LoadBoundary } from "@/components/LazyPart";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { PageHeader } from "@/components/PageHeader";
import { DidntLoad, Problem } from "@/components/Problem";
import type { MenuAction } from "@/components/RowMenu";
import { ShelfHeading } from "@/components/Shelf";
import { cn } from "@/lib/utils";
import { useShell } from "@/sections/shell/shell-context";
import { storage } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { stationSources } from "../../../shared/radio";
import { IdentifiedSection } from "./IdentifiedSection";
import { factsOf, isWatched, keptFor, savedSorts, type Kept, type SavedSort } from "./kept";
import { useKeptActions } from "./kept-actions";
import { SaveUpNext } from "./SaveUpNext";
import { SavedEmpty, useRemovalFocus } from "./SavedStatus";
import type { SavedTab } from "./saved-tabs";
import { useKept } from "./useKept";

const PlaylistPage = lazyNamed(
  () => import("./PlaylistPage"),
  (loaded) => loaded.PlaylistPage,
);

const route = getRouteApi("/saved");
const tabLabels = {
  all: "All",
  videos: "Films and videos",
  music: "Music",
  channels: "Channels and stations",
  lists: "Lists",
  played: "Played",
  identified: "Identified songs",
} as const satisfies Record<SavedTab | "all", string>;
const sortLabels = {
  newest: "Newest",
  name: "Name",
  shortest: "Shortest",
} as const satisfies Record<SavedSort, string>;
const options = <T extends string>(labels: Record<T, string>, values: readonly T[]) =>
  values.map((value) => ({ value, label: labels[value] }));
const tabOptions = options(tabLabels, [
  "all",
  "videos",
  "music",
  "channels",
  "lists",
  "played",
  "identified",
]);
const sortKey = "couch.saved-sort";
const lastSort = () => savedSorts.find((sort) => sort === storage.getItem(sortKey)) ?? "newest";
// A screen or two: a row costs more to make than to scroll past, and the next ones come before the end is in sight.
const pageLength = 60;

const empty: Partial<Record<SavedTab | "all", [title: string, help: string]>> = {
  all: ["Nothing saved yet", "Choose Save on anything you find, and it waits here."],
  lists: [
    "No lists yet",
    "Queue a few items, then choose Save in Up next to play them together again.",
  ],
  played: ["Nothing played yet", "What you watch and hear shows up here."],
};

/** What was saved, as one list to filter, search and sort; a list of one's own opens in its place. */
export function SavedPage() {
  const { list } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <section data-page="Saved" className="min-w-0">
      {list ? (
        <LoadBoundary key={list} page title="This list didn't load">
          <PlaylistPage id={list} onBack={() => void navigate({ search: { tab: "lists" } })} />
        </LoadBoundary>
      ) : (
        <SavedList />
      )}
    </section>
  );
}

function SavedList() {
  const { credentials, focusSearch } = useShell();
  const { connected } = useSessionGate();
  const { tab, q = "" } = route.useSearch();
  const navigate = route.useNavigate();
  const [sort, setSort] = useState<SavedSort>(lastSort);
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const [length, setLength] = useState(pageLength);
  const { all, move, moveError, isPending, failed, listCount } = useKept(tab);
  const actions = useKeptActions((id) => void navigate({ search: { list: id } }));
  const shown = useMemo(() => keptFor(all, tab, sort, q), [all, tab, sort, q]);
  const list = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const removing = useRemovalFocus(
    shown.map((kept) => kept.key),
    true,
    list,
    () => chips.current?.querySelector<HTMLElement>("[aria-pressed=true]"),
  );
  const change = (next: { tab?: SavedTab; q?: string }) => {
    setLength(pageLength);
    void navigate({ search: next, replace: true, resetScroll: false });
  };
  const isIdentified = tab === "identified";
  const chosen = shown.filter((kept) => picked?.has(kept.key));
  const what = severalOf(chosen);
  // They stand last.
  const watched = shown.filter(isWatched);
  const waiting = shown.length - watched.length;
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };
  const act = (run: (all: Kept[]) => unknown, all = chosen) => {
    setPicked(undefined);
    void run(all);
  };
  const moves = (kept: Kept): MenuAction[] =>
    sort !== "newest" || kept.kind === "played" || isWatched(kept)
      ? []
      : ([-1, 1] as const).map((by) => {
          const run = move(kept, by, shown);
          return {
            label: by < 0 ? "Move up" : "Move down",
            disabled: !run,
            // What failed stands above the list.
            run: () => void run?.().catch(() => {}),
          };
        });
  const [title, help] = empty[tab ?? "all"] ?? [
    "Nothing here yet",
    "Choose Save on anything you find, and it waits here.",
  ];

  /** `start` is how many rows stand above them. */
  const rows = (some: Kept[], label: string, start = 0) => (
    <MediaList
      aria-label={label}
      className="grid border-t-0 gap-x-section lg:grid-cols-2 tv:grid-cols-2"
    >
      {some.map((kept, offset) => (
        <KeptRow
          key={kept.key}
          kept={kept}
          pageFirst={start + offset === 0}
          primary={actions.primary(kept)}
          menu={actions
            .menu(kept, moves(kept))
            .map((action) =>
              ["Remove from Saved", "Remove from Played"].includes(action.label)
                ? { ...action, run: () => (removing(kept.key, start + offset), action.run?.()) }
                : action,
            )}
          pick={picked && { isPicked: picked.has(kept.key), toggle: () => toggle(kept.key) }}
        />
      ))}
    </MediaList>
  );

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2">
        <PageHeader title="Saved" className="mb-0 mr-auto max-md:sr-only" />
        <FilterInput
          label="Search in Saved"
          placeholder="Search in Saved"
          className="max-sm:min-w-0"
          value={q}
          onChange={(q) => change({ tab, ...(q ? { q } : {}) })}
        />
        {!isIdentified && (
          <>
            <FilterSelect
              label="Sort by"
              value={sort}
              options={options(sortLabels, savedSorts)}
              onChange={(next) => {
                storage.setItem(sortKey, next);
                setSort(next);
              }}
            />
            <Button
              variant={picked ? "secondary" : "ghost"}
              onClick={() => setPicked(picked ? undefined : new Set())}
            >
              {picked ? "Done" : "Select"}
            </Button>
          </>
        )}
      </div>
      <div ref={chips} data-nav-row>
        <FilterChoice
          label="Show"
          value={tab ?? "all"}
          options={tabOptions}
          onChange={(next) => {
            if (picked) setPicked(new Set());
            change({ ...(next === "all" ? {} : { tab: next }), ...(q ? { q } : {}) });
          }}
        />
      </div>
      {tab === "lists" && <SaveUpNext listCount={listCount} />}
      <Problem what="Couldn't save the order." error={moveError} />
      {isIdentified ? (
        <IdentifiedSection credentials={credentials} connected={connected} search={q} />
      ) : (
        <>
          {failed.map(({ what, query }) => (
            <DidntLoad
              key={what}
              title={`${what} didn't load`}
              error={query.error}
              onRetry={() => query.refetch()}
            />
          ))}
          {/* All of Core's lists at once, so that nothing moves as the next one comes. */}
          {isPending ? (
            <MediaRowsSkeleton compact shape="video" />
          ) : shown.length ? (
            <>
              <div ref={list} className="grid min-w-0 gap-section">
                {!!waiting &&
                  rows(shown.slice(0, Math.min(waiting, length)), tabLabels[tab ?? "all"])}
                {length > waiting && !!watched.length && (
                  <section aria-label="Watched" className="grid min-w-0 gap-stack">
                    <div className="flex items-center justify-between gap-2">
                      <ShelfHeading title="Watched" />
                      {!picked && (
                        <Button
                          variant="ghost"
                          disabled={!connected}
                          onClick={() => {
                            const [first] = watched;
                            if (first) removing(first.key, waiting);
                            void actions.remove(watched, severalOf(watched));
                          }}
                        >
                          Remove all
                        </Button>
                      )}
                    </div>
                    {rows(watched.slice(0, length - waiting), "Watched", waiting)}
                  </section>
                )}
              </div>
              {shown.length > length && (
                <More key={length} onNear={() => setLength(length + pageLength)} />
              )}
            </>
          ) : (
            !failed.length && (
              <SavedEmpty
                title={q ? `Nothing found for “${q}”` : title}
                action={<Button onClick={focusSearch}>Search</Button>}
              >
                {q ? "Search looks everywhere else." : help}
              </SavedEmpty>
            )
          )}
        </>
      )}
      {picked && (
        <div className="sticky bottom-[calc(var(--bottom-bar,0px)+0.75rem)] z-20 flex justify-center">
          <div
            role="group"
            aria-label="Selected"
            data-nav-row
            className="flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-lg bg-popover p-2 shadow-2xl ring-1 ring-border"
          >
            <Button
              variant="ghost"
              onClick={() =>
                setPicked(
                  new Set(chosen.length === shown.length ? [] : shown.map((kept) => kept.key)),
                )
              }
            >
              {chosen.length === shown.length ? "Select none" : "Select all"}
            </Button>
            <Button
              disabled={!chosen.some(actions.canPlay)}
              onClick={() =>
                act((all) => actions.playAll(all, what), chosen.filter(actions.canPlay))
              }
            >
              <Play aria-hidden="true" className="fill-current" />
              Play
            </Button>
            <Button
              variant="secondary"
              disabled={!connected || !chosen.length}
              onClick={() => act((all) => actions.enqueue(all, what))}
            >
              Queue
            </Button>
            <Button
              variant="secondary"
              disabled={!connected || !chosen.length}
              onClick={() => act((all) => actions.remove(all, what))}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** What a line says several things are, or the one. */
const severalOf = (all: Kept[]) => ({
  title: all.length === 1 && all[0] ? factsOf(all[0]).title : `${all.length} items`,
  several: all.length > 1,
});

function KeptRow({
  kept,
  pageFirst,
  primary,
  menu,
  pick,
}: {
  kept: Kept;
  pageFirst: boolean;
  primary: NonNullable<Parameters<typeof MediaRow>[0]["primary"]>;
  menu: MenuAction[];
  /** While several are being selected, a press selects. */
  pick?: { isPicked: boolean; toggle: () => void };
}) {
  const { title, meta, shape } = factsOf(kept);
  const { kind, item } = kept;
  const Sign = pick?.isPicked ? CircleCheck : Circle;
  return (
    <MediaRow
      compact
      // Each picture keeps its own shape in a column as wide as a frame, so the titles stand under each other.
      className={cn(
        "grid-cols-[6rem_minmax(0,1fr)] border-b-0 py-1 [&>[data-row-art]]:w-(--row-art) [&_[data-play]>span]:line-clamp-1",
        "max-sm:grid-cols-[4.5rem_minmax(0,1fr)] max-sm:[&>[data-row-art]]:w-[calc(var(--row-art)*0.75)]",
        pick?.isPicked && "rounded-md bg-secondary",
      )}
      data-saved-details={kind === "later" ? item.id : undefined}
      data-history-details={kind === "played" ? item.mediaId : undefined}
      pageFirst={pageFirst}
      shape={shape}
      artFit={kind === "radio" ? "contain" : undefined}
      art={
        <span className="relative">
          {kind === "list" ? (
            <span className="grid size-full place-items-center">
              <ListMusic aria-hidden="true" className="size-6 text-muted-foreground" />
            </span>
          ) : (
            <MediaArtwork
              thumbnail={kind === "radio" ? item.logoUrl : item.thumbnail}
              images={kind === "radio" ? undefined : item.images}
              title={title}
              className="size-full"
            />
          )}
          {pick && (
            <span className="absolute inset-0 grid place-items-center bg-black/55 text-white">
              <Sign aria-hidden="true" className="size-6" />
            </span>
          )}
        </span>
      }
      related={
        pick || kind === "radio" || kind === "list"
          ? undefined
          : { creator: item.creator, collection: item.collection }
      }
      source={kind === "radio" ? stationSources(item) : kind === "list" ? undefined : item.url}
      title={title}
      meta={meta}
      primary={
        pick ? { label: pick.isPicked ? "Unselect" : "Select", onClick: pick.toggle } : primary
      }
      menu={pick ? [] : menu}
    />
  );
}

/** Asks for more rows once the end of the list comes near. */
function More({ onNear }: { onNear: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const near = useRef(onNear);
  near.current = onNear;
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && near.current(),
      { rootMargin: "100% 0px" },
    );
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={root} />;
}
