import { Problem } from "@/components/Problem";
import { playbackControls } from "@/session/playback-controls";
import { metaLine } from "@/media-caption";
import { useRelatedMenu } from "@/components/MediaContext";
import { queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { artAspect, artShape, majorityShape, type ArtShape } from "@/art-shape";
import { sourceLabel } from "@/source-label";
import { isRadio } from "../../../shared/radio";
import { playbackStatus } from "@/playback-status";
import { usePlaybackClock } from "@/session/playback-clock";
import type { ClientSessionState } from "@/session/session";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { apiSend } from "@/api/client";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Label,
  Switch,
} from "@avoid.quest/ui";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { shapeRatio } from "@/components/Stage";
import { shareSign } from "@/components/share-sign";
import { ChevronDown, GripVertical, Play, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Action, QueueEntry } from "../../../shared/protocol";
import type { Credentials } from "../../session/session";
import { deviceId } from "@/session/device-id";
import { formatEndTime } from "@/time-format";
import { useSave } from "@/sections/saved/save";
import { useQueueActions, type QueueActionsProps } from "./QueueActions";
import { useAutoplayList } from "./autoplay-list";
import { browserActions, queuePageUrl } from "@/original-page";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { queueCursorIndex } from "../../../shared/queue";
import { applyIdOrder, reorderedIds, useDndSensors } from "@/lib/dnd";
import { notice } from "@/toasts";

/** An entry's artwork shape (art-shape.ts): a station is square, an episode a frame, the rest go by their source. */
export const entryShape = (entry: QueueEntry): ArtShape =>
  isRadio(entry)
    ? "square"
    : artShape(sourceLabel(entry.source), entry.collection ? "episode" : "media");

// A few screens of rows: a queue holds up to 500, and drawing them all holds a phone up for seconds.
const rowsAtOnce = 50;

type Props = {
  state: ClientSessionState | null;
  credentials: Credentials;
  connected: boolean;
  available: boolean;
  run: (action: Action) => Promise<boolean>;
  /** Its own heading; what comes from below on a phone has one. */
  titled?: boolean;
  /** Where it opens over something: a press on what plays goes back to it. */
  onClose?: () => void;
};

const entryId = (entry: QueueEntry) => entry.id;

function duration(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3_600);
  const minutes = Math.floor((value % 3_600) / 60);
  return `${hours ? `${hours}:` : ""}${String(minutes).padStart(hours ? 2 : 1, "0")}:${String(value % 60).padStart(2, "0")}`;
}

export function knownLength(entry: QueueEntry): number | null {
  return entry.endless || entry.duration == null || !Number.isFinite(entry.duration)
    ? null
    : Math.max(0, entry.duration);
}

export function QueuePanel({
  state,
  credentials,
  connected,
  available,
  run,
  titled = true,
  onClose,
}: Props) {
  const playbackClock = usePlaybackClock();
  const autoplayId = useId();
  const titleId = useId();
  const [saveOpen, setSaveOpen] = useState(false);
  const sensors = useDndSensors();
  // Where somebody just dropped a row, until Core says the same.
  const [dropped, setDropped] = useState<string[]>();
  const [listName, setListName] = useState("");
  const keep = useMutation({
    mutationFn: (name: string) =>
      apiSend(credentials, "/api/playlists", { name, scope: "upNext" }, "POST", 20_000),
  });
  const autoplaySave = useMutation({
    mutationFn: async (autoplay: boolean) => {
      if (state)
        await run({
          type: "preferences",
          profileId: state.activeProfile.id,
          preferences: { autoplay },
        });
    },
  });
  const keeping = keep.isPending;
  const playEntry = useCallback(
    (entry: QueueEntry) => void run({ type: "play", entryId: entry.id }),
    [run],
  );
  const panelRef = useRef<HTMLElement>(null);
  const focusedEntry = useRef<{
    element: HTMLElement;
    id: string;
    index: number;
    label: string | null;
  } | null>(null);
  // Back from a row's Details needs that row at once, wherever it is.
  const returning = useLocation({ select: (location) => !!location.state.detailFocus });
  const [drawn, setDrawn] = useState(returning ? Infinity : rowsAtOnce);
  const queue = state?.queue ?? [];
  const currentIndex = queue.findIndex((entry) => entry.id === state?.currentEntryId);
  const cursorIndex = state ? queueCursorIndex(state) : -1;
  const previous = queue
    .slice(0, cursorIndex + 1)
    .filter((entry) => entry.id !== state?.currentEntryId);
  const upNext = applyIdOrder(queue.slice(cursorIndex + 1), dropped, entryId);
  useEffect(() => setDropped(undefined), [queue]);
  const wholeQueue = upNext.length <= drawn;
  const order = upNext.map(entryId).join();
  const sortable = useMemo(() => order.split(",").slice(0, drawn), [order, drawn]);
  const drop = ({ active, over }: DragEndEvent) => {
    const moved = over && reorderedIds(upNext, entryId, String(active.id), String(over.id));
    if (!moved) return;
    const ids = moved.map(entryId);
    setDropped(ids);
    void run({
      type: "move",
      entryId: String(active.id),
      beforeEntryId: ids[ids.indexOf(String(active.id)) + 1] ?? null,
    }).then((ok) => {
      if (!ok) setDropped(undefined);
    });
  };
  const save = useSave(credentials);
  const verbs = useMemo(
    () => ({
      save,
      queue,
      connected,
      run,
      firstUpcomingIndex: cursorIndex + 1,
      lastUpcomingIndex: queue.length - 1,
    }),
    [save, queue, connected, run, cursorIndex],
  );
  const current = currentIndex >= 0 ? queue[currentIndex] : null;
  const signOf = (entry: QueueEntry) => {
    const share = state?.liveSources?.find((source) => source.id === entry.liveSourceId);
    return share && shareSign(share);
  };
  const currentLabel = playbackStatus(state, connected).label;
  const currentLength = current
    ? current.endless
      ? null
      : (playbackClock.duration ?? knownLength(current))
    : 0;
  let startsIn =
    currentLength == null
      ? null
      : Math.max(0, currentLength - (playbackClock.position ?? 0)) / (state?.player.speed || 1);
  const doneIn = upNext.reduce<number | null>((seconds, entry) => {
    const length = knownLength(entry);
    return seconds == null || length == null ? null : seconds + length;
  }, startsIn);
  // Each row is a board line starting when the one before it ends: the queued rows, then Autoplay's.
  const board = (entry: QueueEntry) => {
    const starts = startsIn;
    const length = knownLength(entry);
    startsIn = startsIn == null || length == null ? null : startsIn + length;
    return {
      time: starts == null ? undefined : formatEndTime(starts),
      length: entry.endless || length == null ? null : duration(length),
    };
  };
  const autoplay = state?.autoplay;
  const autoplayList = useAutoplayList(credentials, state?.playback, autoplay);
  const autoplayUpcoming = autoplayList.entries;
  // The list takes its rows' majority shape, as Home's Up next does; a row of another shape is contained in that frame.
  const shape = majorityShape(
    [...upNext, ...autoplayUpcoming, ...previous].map(entryShape),
    current ? entryShape(current) : "video",
  );
  const autoplayFinding = !!autoplay?.enabled && !!autoplay.pending && !autoplayUpcoming.length;

  const keepUpNext = async () => {
    if (!connected || keeping || !upNext.length || !listName.trim()) return;
    try {
      const name = listName.trim();
      await keep.mutateAsync(name);
      setSaveOpen(false);
      setListName("");
      notice("Saved as a list", name);
    } catch {
      /* The field keeps the name and shows the mutation error for retry. */
    }
  };

  useLayoutEffect(() => {
    const focused = focusedEntry.current;
    if (!focused || focused.element.isConnected) return;
    const rows = [
      ...(panelRef.current?.querySelectorAll<HTMLElement>("[data-queue-entry-id]") ?? []),
    ];
    const row = rows.find((row) => row.dataset.queueEntryId === focused.id);
    const adjacent = rows[Math.min(focused.index, rows.length - 1)];
    // A removed row leaves focus on the adjacent one, on the control that opened its menu: its "…", else its one target.
    const replacement =
      [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
        (button) => button.getAttribute("aria-label") === focused.label,
      ) ??
      (focused.element.matches("[data-row-options]")
        ? adjacent?.querySelector<HTMLElement>("[data-row-options]")
        : null) ??
      adjacent?.querySelector<HTMLElement>("[data-play]:not(:disabled)") ??
      panelRef.current?.querySelector<HTMLElement>("button:not(:disabled)") ??
      panelRef.current
        ?.closest('[data-slot="sheet-content"]')
        ?.querySelector<HTMLElement>("button:not(:disabled)") ??
      panelRef.current
        ?.closest("[data-player-idle]")
        ?.querySelector<HTMLElement>("[data-page-first]:not(:disabled)") ??
      panelRef.current?.querySelector<HTMLElement>("[data-queue-title]");
    focusedEntry.current = null;
    replacement?.focus({ preventScroll: true });
  });

  if (!playbackControls(state).queue) return null;
  return (
    <section
      ref={panelRef}
      data-queue-panel
      className="grid min-w-0 content-start gap-5"
      aria-labelledby={titleId}
      onFocusCapture={(event) => {
        const element = event.target;
        if (!panelRef.current?.contains(element)) return;
        const row = element.closest<HTMLElement>("[data-queue-entry-id]");
        focusedEntry.current = row
          ? {
              element,
              id: row.dataset.queueEntryId!,
              index: [...panelRef.current.querySelectorAll("[data-queue-entry-id]")].indexOf(row),
              label: element.getAttribute("aria-label"),
            }
          : null;
      }}
    >
      <h2
        id={titleId}
        data-queue-title
        tabIndex={-1}
        className={titled ? "text-title font-semibold outline-none" : "sr-only"}
      >
        Up next
      </h2>
      {current && (
        <section aria-label={currentLabel} className="grid gap-1">
          <h3 className="text-sm text-muted-foreground">{currentLabel}</h3>
          <ul className="m-0 list-none p-0">
            <QueueRow
              entry={current}
              sign={signOf(current)}
              shape={shape}
              meta={!current.endless && currentLength ? duration(currentLength) : undefined}
              onClose={onClose}
            />
          </ul>
        </section>
      )}
      <Problem error={state?.queueError} />
      {upNext.length > 0 ? (
        <section className="grid gap-2">
          {/* The list's status line, with what one can do with all of it. */}
          <div data-nav-row className="flex min-h-9 flex-wrap items-center justify-between gap-x-4">
            <h3 className="text-sm text-muted-foreground">
              {upNext.length} to play
              {doneIn == null ? "" : `, until ${formatEndTime(doneIn)}`}
            </h3>
            <div className="-mr-2.5 flex items-center">
              <Button
                variant="ghost"
                aria-expanded={saveOpen}
                disabled={!connected}
                onClick={() => {
                  keep.reset();
                  setSaveOpen(!saveOpen);
                }}
              >
                Save as list
              </Button>
              {/* Undone from its line as Remove is. The button goes with the list, so the focus waits on the heading. */}
              <Button
                variant="ghost"
                disabled={!connected}
                onClick={() => {
                  panelRef.current
                    ?.querySelector<HTMLElement>("[data-queue-title]")
                    ?.focus({ preventScroll: true });
                  void run({ type: "clearUpNext" });
                }}
              >
                Clear
              </Button>
            </div>
          </div>
          {saveOpen && (
            <form
              data-nav-row
              className="grid gap-2 pb-2"
              onSubmit={(event) => {
                event.preventDefault();
                void keepUpNext();
              }}
            >
              <div className="flex items-center gap-2">
                <Input
                  autoFocus
                  aria-label="List name"
                  placeholder="List name"
                  value={listName}
                  maxLength={80}
                  onChange={(event) => setListName(event.target.value)}
                />
                <Button type="submit" disabled={!connected || keeping || !listName.trim()}>
                  {keeping ? "Saving…" : "Save"}
                </Button>
              </div>
              <Problem what="Couldn't save this list." error={keep.error} />
            </form>
          )}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
            <SortableContext items={sortable} strategy={verticalListSortingStrategy}>
              <ul aria-label="Up next" className="m-0 list-none divide-y border-y p-0">
                {upNext.slice(0, drawn).map((entry, index) => {
                  const { time, length } = board(entry);
                  const meta = [
                    length,
                    entry.addedBy &&
                      entry.addedBy.deviceId !== deviceId() &&
                      `added by ${entry.addedBy.name}`,
                  ]
                    .filter(Boolean)
                    .join(", ");
                  return (
                    <QueueRow
                      key={entry.id}
                      entry={entry}
                      sign={signOf(entry)}
                      shape={shape}
                      meta={meta || undefined}
                      time={time}
                      disabled={!available}
                      onPlay={playEntry}
                      index={cursorIndex + 1 + index}
                      verbs={verbs}
                      moves={connected && upNext.length > 1}
                    />
                  );
                })}
              </ul>
            </SortableContext>
          </DndContext>
          {!wholeQueue && <LoadMore onVisible={() => setDrawn(drawn + rowsAtOnce)} />}
        </section>
      ) : (
        !autoplayUpcoming.length &&
        !autoplayFinding && <p className="text-sm text-muted-foreground">Nothing queued.</p>
      )}
      {/* What Autoplay picked continues the list, quieter than what someone queued. The switch shows only where Autoplay
        has something to go on with; Settings, Playback always holds it. */}
      {wholeQueue && autoplay && autoplay.upcoming.length > 0 && (
        <section className="grid gap-2">
          <div data-nav-row className="flex min-h-9 items-center justify-between gap-4">
            <h3 className="min-w-0 truncate text-sm text-muted-foreground">
              {autoplay.enabled ? `Then from ${autoplay.contextTitle}` : ""}
            </h3>
            <Label htmlFor={autoplayId} className="text-sm font-normal touch:min-h-11">
              Autoplay
              <Switch
                size="sm"
                id={autoplayId}
                checked={autoplay.enabled}
                disabled={!connected || autoplaySave.isPending}
                onCheckedChange={(value) => autoplaySave.mutate(value)}
              />
            </Label>
          </div>
          {autoplayUpcoming.length > 0 && (
            <ul aria-label="Autoplay" className="m-0 list-none divide-y border-y p-0">
              {autoplayUpcoming.map((entry) => {
                const { time, length } = board(entry);
                return (
                  <QueueRow
                    key={entry.id}
                    entry={entry}
                    shape={shape}
                    meta={length ?? undefined}
                    time={time}
                    quiet
                    disabled={!available}
                    onPlay={playEntry}
                  />
                );
              })}
            </ul>
          )}
          {autoplayList.hasMore && <LoadMore onVisible={autoplayList.more} />}
        </section>
      )}
      {autoplayFinding && <p className="text-sm text-muted-foreground">Finding the next item…</p>}
      {wholeQueue && previous.length > 0 && (
        <Collapsible className="grid gap-2">
          <CollapsibleTrigger
            render={<Button variant="ghost" className="-mx-2.5 justify-between text-base" />}
          >
            Played
            <ChevronDown aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul aria-label="Played" className="m-0 list-none divide-y border-y p-0">
              {[...previous].reverse().map((entry) => (
                <QueueRow
                  key={entry.id}
                  entry={entry}
                  sign={signOf(entry)}
                  shape={shape}
                  disabled={!available}
                  onPlay={playEntry}
                  index={queue.indexOf(entry)}
                  verbs={verbs}
                />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}

// One target that plays the entry, with its other verbs in its menu, where it leads (its series, channel, station) last, as
// a tile's. An entry's page holds only Play and Save, so the row keeps its "…". Its start time ends the row as a board line
// does: the name heavy, the time light (docs/design.md).
// `quiet` mutes its title (what Autoplay picked), leaving its meta and links at their contrast.
// memo: the list draws again every second for its clock, and a queue holds up to 500 rows.
const QueueRow = memo(function QueueRow({
  entry,
  sign,
  shape,
  meta,
  time,
  onPlay,
  onClose,
  disabled,
  index = -1,
  verbs,
  quiet = false,
  moves = false,
}: {
  entry: QueueEntry;
  /** For what is shared, which has no picture. */
  sign?: LucideIcon;
  shape: ArtShape;
  meta?: string;
  time?: string;
  onPlay?: (entry: QueueEntry) => void;
  /** For what plays, in place of onPlay. */
  onClose?: () => void;
  disabled?: boolean;
  index?: number;
  verbs?: Omit<QueueActionsProps, "entry" | "index">;
  quiet?: boolean;
  /** It can be dragged by its handle; a remote moves it with its menu. */
  moves?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: entry.id,
    disabled: !moves,
  });
  const details = useDetailNavigation();
  const actions = useQueueActions(verbs && { ...verbs, entry, index });
  const related = useRelatedMenu({
    collection: entry.collection,
    creator: entry.creator,
    radio: entry.source.startsWith("radio:")
      ? { id: entry.source.slice(6), title: entry.title }
      : undefined,
  });
  const options = useItemMenu([
    ...(verbs
      ? actions
      : [
          { label: "Details", run: () => details.open(queueItemLocation(entry)) },
          ...browserActions(queuePageUrl(entry)),
        ]),
    ...related,
  ]);
  // The picture fills the list's frame only when it has that shape (a letterboxed frame counts, useArtRatio); else it is contained.
  const [art, ratio] = useArtRatio(entry.thumbnail, shapeRatio[entryShape(entry)]);
  const fills = Math.abs(Math.log(ratio / shapeRatio[shape])) < 0.1;
  meta = metaLine(entry.subtitle, meta);
  const content = (
    <>
      <span
        ref={art}
        aria-hidden="true"
        className={cn(
          "relative h-12 shrink-0 overflow-hidden rounded-sm bg-muted [&_img]:size-full [&>*]:size-full",
          artAspect[shape],
          fills ? "[&_img]:object-cover" : "[&_img]:object-contain",
        )}
      >
        <MediaArtwork
          thumbnail={entry.thumbnail}
          images={entry.images}
          title={entry.title}
          sign={sign}
        />
        {onPlay && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 touch:opacity-100">
            <Play className="size-5 fill-current" />
          </span>
        )}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span
          className={cn(
            "line-clamp-2 text-base font-medium break-words",
            quiet && "text-muted-foreground",
          )}
        >
          {entry.title}
        </span>
        {meta && <span className="truncate text-sm text-muted-foreground">{meta}</span>}
      </span>
      {time && (
        <span
          data-queue-time
          title={`Estimated start ${time}`}
          className="shrink-0 pl-2 text-base font-light tabular-nums"
        >
          {time}
        </span>
      )}
    </>
  );
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      data-nav-row
      data-queue-entry-id={onPlay ? entry.id : undefined}
      {...options.item}
      className={cn(
        "flex min-w-0 items-center gap-1 py-2",
        isDragging && "relative z-10 rounded-md bg-popover shadow-xl",
        options.item.className,
      )}
    >
      {onPlay || onClose ? (
        <Button
          {...(onPlay ? { "data-play": "" } : { "data-plays-now": "" })}
          variant="ghost"
          {...options.target}
          aria-label={onPlay ? `Play ${entry.title}` : `${entry.title}, close Up next`}
          disabled={disabled}
          onClick={() => (onPlay ? onPlay(entry) : onClose?.())}
          className="group -my-1.5 -ml-1.5 text-foreground h-auto min-w-0 flex-1 justify-start gap-3 rounded-md p-1.5 pr-2.5 text-left font-normal whitespace-normal"
        >
          {content}
        </Button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{content}</div>
      )}
      <ItemMenu menu={options} title={entry.title} />
      {moves && (
        <Button
          variant="ghost"
          size="icon"
          className="-mr-2 cursor-grab touch-none text-muted-foreground hover:text-foreground tv:hidden"
          aria-label={`Move ${entry.title}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden="true" />
        </Button>
      )}
    </li>
  );
});

/** Asks for more as it nears the view: more of the queue draws, and Autoplay's next page loads, before Up next's end shows. */
function LoadMore({ onVisible }: { onVisible: () => void }) {
  return (
    <div
      aria-hidden="true"
      ref={(element) => {
        if (!element) return;
        const observer = new IntersectionObserver(
          (items) => {
            if (items.some((item) => item.isIntersecting)) onVisible();
          },
          // Up next scrolls in its own box, which rootMargin doesn't widen.
          { rootMargin: "400px", scrollMargin: "400px" },
        );
        observer.observe(element);
        return () => observer.disconnect();
      }}
    />
  );
}
