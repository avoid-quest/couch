import { useRef, type PointerEvent, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { CommandItem } from "@/components/ui/command";
import { TRY_AGAIN } from "@/copy";
import { Kbd, Spinner } from "@avoid.quest/ui";
import { MediaArtwork } from "@/components/MediaArtwork";
import { usePlayOn } from "@/components/PlayOn";
import { cn } from "@/lib/utils";
import { startHold } from "@/hold";
import { askAfter, askFrom } from "@/search";
import type { SearchScope } from "@/search-palette";
import type { SearchHit, SearchResultSummary } from "@/sections/find/SearchOnlineResults";
import { groupLabels } from "@/sections/find/search-groups";
import { hitMeta, names, shapeOf } from "@/sections/find/search-hits";
import { useSearch } from "@/sections/find/useSearch";

// The palette is a glance at the results: the first of each kind.
const perKind = 3;
/** The verbs a row's menu offers in the palette besides its main one, in this order. */
const menuVerbs = ["Play", "Play all", "Play next", "Queue", "Queue all", "Open"];
export const rowMenu = (hit: SearchHit) =>
  hit.actions
    .filter(
      (action) =>
        menuVerbs.includes(action.label) && action.label !== hit.primary.label && action.run,
    )
    .sort((a, b) => menuVerbs.indexOf(a.label) - menuVerbs.indexOf(b.label));

/**
 * The search for what's typed, as the results page shows it (useSearch), once typing pauses. The best match stays once
 * the selection moves (`moved`). See all results opens on what the palette already has.
 */
export function usePaletteHits(text: string, scope: SearchScope, moved: boolean) {
  // As typed, so a space after the last word finishes it (searchRelevance).
  const [typed] = useDebouncedValue(text, { wait: askAfter });
  const query = typed.trim().length >= askFrom ? typed : "";
  const search = useSearch({ query, scope, typing: true, frozen: moved, limit: perKind });
  const groups = search.groups.map((group) => ({ ...group, hits: group.hits.slice(0, perKind) }));
  return {
    query: query.trim(),
    top: search.best,
    awaitsTop: !!query && search.awaitsBest,
    groups,
    hits: [...(search.best ? [search.best] : []), ...groups.flatMap((group) => group.hits)],
    /** The kinds that hold more than shows. */
    more: search.groups
      .filter((group) => group.hits.length > perKind)
      .map((group) => groupLabels[group.id].toLowerCase()),
    asking: search.asking,
    failed: search.summaries.filter(([, summary]) => summary.error),
    sources: search.sources,
  };
}

function Art({ hit, className }: { hit: SearchHit; className?: string }) {
  return (
    <MediaArtwork
      thumbnail={hit.thumbnail}
      images={hit.images}
      title={hit.title}
      collection={!!hit.collection && hit.collection !== "Album"}
      className={cn(
        "w-auto shrink-0 object-cover",
        shapeOf(hit) === "round" ? "aspect-square rounded-full" : "rounded-sm",
        shapeOf(hit) === "video" ? "aspect-video" : "aspect-square",
        className,
      )}
    />
  );
}

/** A touch screen's "…" on a row: it opens the row's menu, as → does on a keyboard. */
function MoreButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`More for ${label}`}
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
      className="-my-1 ml-auto hidden size-11 shrink-0 place-items-center rounded-full text-muted-foreground touch:grid tv:hidden"
    >
      <Ellipsis aria-hidden="true" className="size-5" />
    </button>
  );
}

/** The verbs in a row's menu, under it and indented to its title. */
function MenuRows({
  hit,
  indent,
  onRun,
}: {
  hit: SearchHit;
  indent: string;
  onRun: (run: () => void) => void;
}) {
  const { on } = usePlayOn();
  return rowMenu(hit).map((action) => (
    <CommandItem
      key={action.label}
      value={`menu:${hit.id}:${action.label}`}
      disabled={action.disabled}
      onSelect={() => onRun(action.run!)}
      className={indent}
    >
      {action.label === "Play" ? on("Play") : action.label}
    </CommandItem>
  ));
}

/**
 * A row's menu by right-click or a long press, as every item's (RowMenu's useItemMenu); the click a long press ends in
 * doesn't also press the row. Android's own contextmenu during a long press opens it only once.
 */
function useRowHold(onMenu: () => void) {
  const press = useRef<{ release: () => boolean; x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    press.current?.release();
    press.current = null;
  };
  return {
    className: "select-none [-webkit-touch-callout:none]",
    onContextMenu: (event: { preventDefault: () => void }) => {
      event.preventDefault();
      const opened = held.current;
      if (press.current) held.current = true;
      cancel();
      if (!opened) onMenu();
    },
    onPointerDown: (event: PointerEvent) => {
      held.current = false;
      if (event.pointerType !== "touch") return;
      press.current = {
        ...startHold(() => {
          held.current = true;
          onMenu();
        }),
        x: event.clientX,
        y: event.clientY,
      };
    },
    onPointerMove: (event: PointerEvent) => {
      if (
        press.current &&
        Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
      if (!held.current) return;
      event.preventDefault();
      event.stopPropagation();
      held.current = false;
    },
  };
}

/**
 * A source's hit as a palette row: its artwork, its title over one meta line. Enter does its main verb (Play, or Open
 * for a film, series or list); its menu (→, "…" on a touch screen, right-click or a long press) opens under it. The top
 * row is a size larger.
 */
export function HitRow({
  hit,
  large = false,
  menu,
  onMenu,
  onRun,
}: {
  hit: SearchHit;
  large?: boolean;
  menu: boolean;
  onMenu: () => void;
  onRun: (run: () => void) => void;
}) {
  const { className, ...hold } = useRowHold(onMenu);
  const menuable = rowMenu(hit).length > 0;
  // With its main verb unavailable, a row with a menu stays selectable, dimmed, for the menu's Queue.
  const unavailable = hit.primary.disabled;
  return (
    <>
      <CommandItem
        value={`hit:${hit.id}`}
        disabled={unavailable && !menuable}
        onSelect={() => {
          if (!unavailable) onRun(hit.primary.run);
        }}
        {...(menuable ? hold : {})}
        className={cn("gap-3", large && "py-2", menuable && className)}
      >
        <Art
          hit={hit}
          className={cn(large ? "h-14" : "h-10", unavailable && menuable && "opacity-50")}
        />
        <span className={cn("grid min-w-0 flex-1", unavailable && menuable && "opacity-50")}>
          <span className={cn("truncate", large ? "text-title font-medium" : "text-body")}>
            {hit.title}
          </span>
          <span className="truncate text-meta text-muted-foreground tv:text-sm">
            {hitMeta(hit, true, true)}
          </span>
        </span>
        {menuable && <MoreButton label={hit.title} onPress={onMenu} />}
      </CommandItem>
      {menu && (
        <MenuRows hit={hit} onRun={onRun} indent={large ? "pl-[4.75rem]" : "pl-[3.875rem]"} />
      )}
    </>
  );
}

/**
 * The TV's top row: the closest match as a hero, its main verb selected first, then Queue and "…" on one line that
 * Left and Right move along. Its menu opens under it.
 */
export function TopHero({
  hit,
  menu,
  onMenu,
  onRun,
}: {
  hit: SearchHit;
  menu: boolean;
  onMenu: () => void;
  onRun: (run: () => void) => void;
}) {
  const { on } = usePlayOn();
  const queue = hit.actions.find((action) => action.label.startsWith("Queue") && action.run);
  const verb = "min-h-12! rounded-full px-6 text-lg";
  return (
    <>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-8 px-2 pb-4">
        <Art hit={hit} className="h-48 shadow-(--object-shadow)" />
        <div className="grid min-w-0 gap-3">
          <p className="font-display text-4xl leading-tight font-semibold tracking-tight">
            {hit.title}
          </p>
          <p className="text-base text-muted-foreground">{hitMeta(hit, true, true)}</p>
          <div className="flex gap-2">
            <CommandItem
              value="top:main"
              disabled={hit.primary.disabled}
              onSelect={() => onRun(hit.primary.run)}
              className={cn(verb, "bg-secondary")}
            >
              {hit.primary.label === "Play" ? on("Play") : hit.primary.label}
            </CommandItem>
            {queue && (
              <CommandItem
                value="top:queue"
                disabled={queue.disabled}
                onSelect={() => onRun(queue.run!)}
                className={verb}
              >
                {queue.label}
              </CommandItem>
            )}
            {rowMenu(hit).length > 0 && (
              <CommandItem value="top:more" aria-label="More" onSelect={onMenu} className={verb}>
                <Ellipsis aria-hidden="true" className="size-6!" />
              </CommandItem>
            )}
          </div>
        </div>
      </div>
      {menu && <MenuRows hit={hit} onRun={onRun} indent="pl-4" />}
    </>
  );
}

/**
 * The palette's foot: how many sources are still answering, and which didn't, with Try again, in one quiet line, and on a
 * screen with a pointer the keys for the selected row.
 */
export function PaletteFoot({
  asking,
  failed,
  keys,
}: {
  asking: string[];
  failed: [source: string, summary: SearchResultSummary][];
  keys?: { enter: string; queue?: string; menu: boolean };
}) {
  const status = [
    asking.length > 0 &&
      `Searching ${asking.length > 2 ? `${asking.length} sources` : names(asking)}…`,
    failed.length > 0 && `${names(failed.map(([source]) => source))} didn't answer.`,
  ].filter(Boolean);
  const key = (label: ReactNode, verb: string) => (
    <span className="flex items-center gap-1">
      {label} {verb}
    </span>
  );
  if (!status.length && !keys) return null;
  return (
    <div
      className={cn(
        "sticky -bottom-2 mt-1 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t bg-popover px-2.5 pt-2 pb-3 text-caption text-muted-foreground touch:bg-background tv:-bottom-8 tv:bg-background tv:pb-8 tv:text-sm",
        // Only a screen with a pointer shows the keys; elsewhere the foot is there only while it has a status.
        status.length ? "flex" : "hidden pointer-fine:flex touch:hidden tv:hidden",
      )}
    >
      <span role="status" className="flex min-w-0 items-center gap-1.5">
        {asking.length > 0 && <Spinner aria-hidden="true" className="size-3" />}
        {status.join(" ")}
      </span>
      {failed.length > 0 && (
        <CommandItem
          value="retry"
          onSelect={() => failed.forEach(([, summary]) => summary.retry?.())}
          className="mr-auto min-h-8! rounded-full px-3 text-meta! text-foreground touch:min-h-11!"
        >
          {TRY_AGAIN}
        </CommandItem>
      )}
      {keys && (
        <span
          aria-hidden="true"
          className="hidden items-center gap-3 pointer-fine:flex touch:hidden tv:hidden"
        >
          {key(<Kbd>Enter</Kbd>, keys.enter)}
          {keys.queue &&
            key(
              <>
                <Kbd>Shift</Kbd>
                <Kbd>Enter</Kbd>
              </>,
              keys.queue,
            )}
          {keys.menu && key(<Kbd>→</Kbd>, "More")}
        </span>
      )}
    </div>
  );
}
