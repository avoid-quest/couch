import { Button, lazyPart } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useLocation } from "@tanstack/react-router";
import {
  ArrowUpDown,
  Circle,
  CircleCheck,
  ListMusic,
  Play,
  ListChecks,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";

import { historyQuery } from "@/api/progress";
import { FilterChoice, Strip } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { LoadBoundary } from "@/components/LoadBoundary";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { PageHeader } from "@/components/PageHeader";
import { DidntLoad, Problem } from "@/components/Problem";
import type { MenuAction } from "@/components/RowMenu";
import { ShelfHeading } from "@/components/Shelf";
import { ignore } from "@/ignore";
import { useLatest } from "@/latest";
import { cn } from "@/lib/utils";
import { SearchHere, searchEverywhere } from "@/page-field";
import { useShell } from "@/sections/shell/shell-context";
import { storage } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";

import { stationSources } from "../../../shared/radio";
import { IdentifiedSection } from "./IdentifiedSection";
import {
  factsOf,
  isWatched,
  keptFor,
  savedSorts,
  type Kept,
  type SavedSort,
} from "./kept";
import { useKeptActions } from "./kept-actions";
import { PlayedDays } from "./PlayedDays";
import { tabToOpen, type SavedTab } from "./saved-tabs";
import { SavedEmpty, useRemovalFocus } from "./SavedStatus";
import { SaveUpNext } from "./SaveUpNext";
import { useKept } from "./useKept";

const PlaylistPage = lazyPart(() =>
  import("./PlaylistPage").then((loaded) => ({ default: loaded.PlaylistPage }))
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
const options = <T extends string>(
  labels: Record<T, string>,
  values: readonly T[]
) => values.map((value) => ({ value, label: labels[value] }));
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
const lastSort = () =>
  savedSorts.find((sort) => sort === storage.getItem(sortKey)) ?? "newest";
const pageLength = 60;

const empty: Partial<Record<SavedTab | "all", [title: string, help: string]>> =
  {
    all: [
      "Nothing saved yet",
      "Choose Save on anything you find, and it waits here.",
    ],
    lists: [
      "No lists yet",
      "Queue a few items, then choose Save in Up next to play them together again.",
    ],
    played: ["Nothing played yet", "What you watch and hear shows up here."],
  };

const keptMediaProps = (kept: Kept) => {
  if (kept.kind === "radio")
    return {
      source: stationSources(kept.item),
      artworkUrl: kept.item.logoUrl,
    };
  if (kept.kind === "list") return {};
  return {
    thumbnail: kept.item.thumbnail,
    images: kept.item.images,
    artworkUrl: kept.item.thumbnail,
    related: { creator: kept.item.creator, collection: kept.item.collection },
    source: kept.item.url,
  };
};

function KeptRowArt({
  kind,
  artworkUrl,
  images,
  title,
  pick,
}: {
  kind: Kept["kind"];
  artworkUrl?: string;
  images?: ComponentProps<typeof MediaArtwork>["images"];
  title: string;
  pick?: { isPicked: boolean; toggle: () => void };
}) {
  const Sign = pick?.isPicked ? CircleCheck : Circle;
  return (
    <span className="relative">
      {kind === "list" ? (
        <span className="grid size-full place-items-center">
          <ListMusic
            aria-hidden="true"
            className="text-muted-foreground size-6"
          />
        </span>
      ) : (
        <MediaArtwork
          thumbnail={artworkUrl}
          images={images}
          title={title}
          className="size-full"
        />
      )}
      {pick && (
        <span className="bg-media/55 text-on-media absolute inset-0 grid place-items-center">
          <Sign aria-hidden="true" className="size-6" />
        </span>
      )}
    </span>
  );
}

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
  pick?: { isPicked: boolean; toggle: () => void };
}) {
  const { title, meta, shape } = factsOf(kept);
  const { kind, item } = kept;
  const media = keptMediaProps(kept);
  return (
    <MediaRow
      // oxlint-disable-next-line shadcn/no-restyle -- What is picked is filled; a row has no such state in kit.
      className={cn(pick?.isPicked && "bg-secondary")}
      data-saved-details={kind === "later" ? item.id : undefined}
      data-history-details={kind === "played" ? item.mediaId : undefined}
      pageFirst={pageFirst}
      logo={kind === "radio"}
      cover={{ shape, thumbnail: media.thumbnail, images: media.images }}
      art={
        <KeptRowArt
          kind={kind}
          artworkUrl={media.artworkUrl}
          images={media.images}
          title={title}
          pick={pick}
        />
      }
      related={pick ? undefined : media.related}
      source={media.source}
      title={title}
      meta={meta}
      primary={
        pick
          ? {
              label: pick.isPicked ? "Unselect" : "Select",
              onClick: pick.toggle,
            }
          : primary
      }
      menu={pick ? [] : menu}
    />
  );
}

function More({ onNear }: { onNear: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const near = useLatest(onNear);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser says when the end of the list comes near.
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && near.current(),
      { rootMargin: "100% 0px" }
    );
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [near]);
  return <div ref={root} />;
}

function SavedSelectionBar({
  chosen,
  shown,
  connected,
  actions,
  onSelect,
  onAct,
}: {
  chosen: Kept[];
  shown: Kept[];
  connected: boolean;
  actions: ReturnType<typeof useKeptActions>;
  onSelect: (next: ReadonlySet<string>) => void;
  onAct: (run: (several: Kept[]) => unknown, several?: Kept[]) => void;
}) {
  return (
    <div
      data-nav-footer
      className="bg-background fixed inset-x-0 bottom-(--bottom-bar,0px) z-20 px-(--gutter) py-3"
    >
      <fieldset
        aria-label="Selected"
        data-nav-row
        className="flex min-w-auto items-center justify-center gap-1.5 max-sm:justify-between max-sm:[&>button]:px-3"
      >
        <Button
          variant="ghost"
          onClick={() =>
            onSelect(
              new Set(
                chosen.length === shown.length
                  ? []
                  : shown.map((kept) => kept.key)
              )
            )
          }
        >
          {chosen.length === shown.length ? "Select none" : "Select all"}
        </Button>
        <Button
          disabled={!chosen.some(actions.canPlay)}
          onClick={() => onAct(actions.playAll, chosen.filter(actions.canPlay))}
        >
          <Play aria-hidden="true" className="fill-current" />
          Play
        </Button>
        <Button
          variant="secondary"
          disabled={!connected || !chosen.length}
          onClick={() => onAct((several) => actions.enqueue(several))}
        >
          Queue
        </Button>
        <Button
          variant="secondary"
          disabled={!connected || !chosen.length}
          onClick={() => onAct(actions.remove)}
        >
          Remove
        </Button>
      </fieldset>
    </div>
  );
}

function SavedContent({
  tab,
  q,
  sort,
  shown,
  waiting,
  watched,
  length,
  picked,
  connected,
  isPending,
  failed,
  listRef,
  rows,
  removing,
  actions,
  onShowMore,
}: {
  tab: SavedTab | undefined;
  q: string;
  sort: SavedSort;
  shown: Kept[];
  waiting: number;
  watched: Kept[];
  length: number;
  picked: ReadonlySet<string> | undefined;
  connected: boolean;
  isPending: boolean;
  failed: ReturnType<typeof useKept>["failed"];
  listRef: RefObject<HTMLDivElement | null>;
  rows: (some: Kept[], label: string, start?: number) => ReactNode;
  removing: ReturnType<typeof useRemovalFocus>;
  actions: ReturnType<typeof useKeptActions>;
  onShowMore: () => void;
}) {
  const [title, help] = empty[tab ?? "all"] ?? [
    "Nothing here yet",
    "Choose Save on anything you find, and it waits here.",
  ];
  return (
    <>
      {failed.map(({ what, query }) => (
        <DidntLoad
          key={what}
          title={`${what} didn't load`}
          error={query.error}
          onRetry={() => query.refetch()}
        />
      ))}
      {isPending ? (
        <MediaRowsSkeleton />
      ) : shown.length && tab === "played" && !picked && sort === "newest" ? (
        <PlayedDays
          items={shown.flatMap((kept) =>
            kept.kind === "played" ? [kept.item] : []
          )}
        />
      ) : shown.length ? (
        <>
          <div ref={listRef} className="gap-section grid min-w-0">
            {!!waiting &&
              rows(
                shown.slice(0, Math.min(waiting, length)),
                tabLabels[tab ?? "all"]
              )}
            {length > waiting && !!watched.length && (
              <section aria-label="Watched" className="gap-stack grid min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <ShelfHeading title="Watched" />
                  {!picked && (
                    <Button
                      variant="ghost"
                      disabled={!connected}
                      onClick={() => {
                        const [first] = watched;
                        if (first) removing(first.key, waiting);
                        void actions.remove(watched);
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
          {shown.length > length && <More key={length} onNear={onShowMore} />}
        </>
      ) : (
        !failed.length && (
          <SavedEmpty
            title={q ? `Nothing found for “${q}”` : title}
            action={<Button onClick={() => searchEverywhere()}>Search</Button>}
          >
            {q ? "Search looks everywhere else." : help}
          </SavedEmpty>
        )
      )}
    </>
  );
}

function SavedFilters({
  shownTab,
  isIdentified,
  hasActions,
  sort,
  picked,
  onSort,
  onPick,
  onTab,
}: {
  shownTab: SavedTab | "all";
  isIdentified: boolean;
  hasActions: boolean;
  sort: SavedSort;
  picked: ReadonlySet<string> | undefined;
  onSort: (next: SavedSort) => void;
  onPick: () => void;
  onTab: (next: SavedTab | "all") => void;
}) {
  return (
    <Strip
      label="Saved filters"
      actions={
        !isIdentified &&
        hasActions && (
          <>
            <FilterSelect
              label="Sort by"
              sign={ArrowUpDown}
              value={sort}
              options={options(sortLabels, savedSorts)}
              onChange={onSort}
            />
            <Button
              variant="ghost"
              aria-label={picked ? "Done" : "Select"}
              title={picked ? "Done" : "Select"}
              onClick={onPick}
            >
              {picked ? "Done" : <ListChecks aria-hidden="true" />}
            </Button>
          </>
        )
      }
    >
      <FilterChoice
        label="Show"
        value={shownTab}
        options={tabOptions}
        onChange={onTab}
      />
    </Strip>
  );
}

function SavedList() {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const { tab: asked, q = "" } = route.useSearch();
  const navigate = route.useNavigate();
  const history = useQuery({
    ...historyQuery(credentials),
    enabled: connected,
  });
  const [opened, setOpened] = useState<SavedTab | "all">();
  const shownTab = asked ?? opened ?? "all";
  const tab = shownTab === "all" ? undefined : shownTab;
  const [sort, setSort] = useState<SavedSort>(lastSort);
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const length =
    useLocation({ select: ({ state }) => state.savedLength }) ?? pageLength;
  const showMore = () =>
    void navigate({
      search: (previous) => previous,
      state: (previous) => ({ ...previous, savedLength: length + pageLength }),
      replace: true,
      resetScroll: false,
    });
  const { all, move, moveError, isPending, failed, listCount, savedCount } =
    useKept(tab);
  if (!opened && savedCount !== undefined && !history.isPending)
    setOpened(tabToOpen(savedCount, history.data?.items.length ?? 0));
  const actions = useKeptActions(
    (id) => void navigate({ search: { list: id } })
  );
  const shown = useMemo(() => keptFor(all, tab, sort, q), [all, tab, sort, q]);
  const list = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const removing = useRemovalFocus(
    shown.map((kept) => kept.key),
    list,
    () => chips.current?.querySelector<HTMLElement>("[aria-pressed=true]")
  );
  const change = (next: { tab: SavedTab | "all"; q?: string }) => {
    void navigate({ search: next, replace: true, resetScroll: false });
  };
  const isIdentified = tab === "identified";
  const chosen = shown.filter((kept) => picked?.has(kept.key));
  const watched = shown.filter(isWatched);
  const waiting = shown.length - watched.length;
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };
  const act = (run: (several: Kept[]) => unknown, several = chosen) => {
    setPicked(undefined);
    void run(several);
  };
  const moves = (kept: Kept): MenuAction[] =>
    sort !== "newest" || kept.kind === "played" || isWatched(kept)
      ? []
      : ([-1, 1] as const).map((by) => {
          const run = move(kept, by, shown);
          return {
            label: by < 0 ? "Move up" : "Move down",
            disabled: !run,
            run: () => void run?.().catch(ignore),
          };
        });

  const rows = (some: Kept[], label: string, start = 0) => (
    <MediaList
      aria-label={label}
      className="gap-x-section tv:grid-cols-2 lg:grid-cols-2"
    >
      {some.map((kept, offset) => (
        <KeptRow
          key={kept.key}
          kept={kept}
          pageFirst={start + offset === 0}
          primary={actions.primary(kept)}
          menu={actions.menu(kept, moves(kept)).map((action) =>
            ["Remove from Saved", "Remove from Played"].includes(action.label)
              ? {
                  ...action,
                  run: () => {
                    removing(kept.key, start + offset);
                    action.run?.();
                  },
                }
              : action
          )}
          pick={
            picked && {
              isPicked: picked.has(kept.key),
              toggle: () => toggle(kept.key),
            }
          }
        />
      ))}
    </MediaList>
  );

  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-1 gap-4",
        picked && "pb-20 **:scroll-mb-20"
      )}
    >
      <PageHeader title="Saved" className="sr-only" />
      <SearchHere
        label="Saved"
        value={q}
        onChange={(next) =>
          change({ tab: shownTab, ...(next ? { q: next } : {}) })
        }
      />
      <div ref={chips} className="contents">
        <SavedFilters
          shownTab={shownTab}
          isIdentified={isIdentified}
          hasActions={shown.length > 0 || !!picked}
          sort={sort}
          picked={picked}
          onSort={(next) => {
            storage.setItem(sortKey, next);
            setSort(next);
          }}
          onPick={() => setPicked(picked ? undefined : new Set())}
          onTab={(next) => {
            if (picked) setPicked(new Set());
            change({ tab: next, ...(q ? { q } : {}) });
          }}
        />
      </div>
      {tab === "lists" && <SaveUpNext listCount={listCount} />}
      <Problem what="Couldn't save the order." error={moveError} />
      {isIdentified ? (
        <IdentifiedSection
          credentials={credentials}
          connected={connected}
          search={q}
        />
      ) : (
        <SavedContent
          tab={tab}
          q={q}
          sort={sort}
          shown={shown}
          waiting={waiting}
          watched={watched}
          length={length}
          picked={picked}
          connected={connected}
          isPending={isPending}
          failed={failed}
          listRef={list}
          rows={rows}
          removing={removing}
          actions={actions}
          onShowMore={showMore}
        />
      )}
      {picked && (
        <SavedSelectionBar
          chosen={chosen}
          shown={shown}
          connected={connected}
          actions={actions}
          onSelect={setPicked}
          onAct={act}
        />
      )}
    </div>
  );
}

export function SavedPage() {
  const { list } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <section data-page="Saved" className="min-w-0">
      {list ? (
        <LoadBoundary key={list} page title="This list didn't load">
          <PlaylistPage
            id={list}
            onBack={() => void navigate({ search: { tab: "lists" } })}
          />
        </LoadBoundary>
      ) : (
        <SavedList />
      )}
    </section>
  );
}
