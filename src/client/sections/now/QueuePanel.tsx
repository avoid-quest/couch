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
  type ComponentProps,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  formatMediaDuration,
  Label,
  MediaRow,
  Switch,
} from "@avoid.quest/ui";
import { SortableHandle, SortableItem, SortableList } from "@avoid.quest/ui/sortable";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { shapeRatio } from "@/art-shape";
import { shareSign } from "@/components/share-sign";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Action, QueueEntry } from "../../../shared/protocol";
import type { Credentials } from "../../session/session";
import { deviceId } from "@/session/device-id";
import { formatEndTime } from "@/time-format";
import { useSave, useSaveEvening } from "@/sections/saved/save";
import { useQueueActions, type QueueActionsProps } from "./QueueActions";
import { useAutoplayList } from "./autoplay-list";
import { browserActions, queuePageUrl } from "@/original-page";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { queueCursorIndex } from "../../../shared/queue";

/** An entry's artwork shape (art-shape.ts): a station is square, an episode a frame, the rest go by their source. */
export const entryShape = (entry: QueueEntry): ArtShape =>
  isRadio(entry)
    ? "square"
    : artShape(sourceLabel(entry.source), entry.collection ? "episode" : "media");

// A few screens of rows: a queue holds up to 500, and drawing them all holds a phone up for seconds.
const rowsAtOnce = 50;
const rows = "-mx-2.5 row-menus-always";
// A title that is a link has no place to break, and may not widen the list.
const column = "grid min-w-0 grid-cols-[minmax(0,1fr)]";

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
  const evening = useSaveEvening(credentials);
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
  const upNext = queue.slice(cursorIndex + 1);
  const wholeQueue = upNext.length <= drawn;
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
  const startsIn =
    currentLength == null
      ? null
      : Math.max(0, currentLength - (playbackClock.position ?? 0)) / (state?.player.speed || 1);
  const doneIn = upNext.reduce<number | null>((seconds, entry) => {
    const length = knownLength(entry);
    return seconds == null || length == null ? null : seconds + length;
  }, startsIn);
  // Each row is a board line starting when the one before it ends: the queued rows, then Autoplay's.
  const board = (entry: QueueEntry, startsIn: number | null) => {
    const length = knownLength(entry);
    return {
      time: startsIn == null ? undefined : formatEndTime(startsIn),
      length: length == null ? null : formatMediaDuration(length),
      next: startsIn == null || length == null ? null : startsIn + length,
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
  let autoplayStarts = doneIn;
  // What a device shares ends with it.
  const canSave = queue.some((entry) => !entry.liveSourceId);
  const autoplayFinding = !!autoplay?.enabled && !!autoplay.pending && !autoplayUpcoming.length;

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
      className={cn(column, "content-start gap-5")}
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
        className={titled ? "text-body font-semibold outline-none" : "sr-only"}
      >
        Up next
      </h2>
      {current && (
        <section aria-label={currentLabel} className={cn(column, "gap-1")}>
          <h3 className="text-sm text-muted-foreground">{currentLabel}</h3>
          <ul className={rows}>
            <QueueRow
              entry={current}
              sign={signOf(current)}
              shape={shape}
              meta={
                !current.endless && currentLength
                  ? (formatMediaDuration(currentLength) ?? undefined)
                  : undefined
              }
              onClose={onClose}
            />
          </ul>
        </section>
      )}
      <Problem error={state?.queueError} />
      {upNext.length > 0 || canSave ? (
        <section className={cn(column, "gap-2")}>
          {/* The list's status line, with what one can do with all of it. */}
          <div data-nav-row className="flex min-h-9 flex-wrap items-center justify-between gap-x-4">
            {(upNext.length > 0 || (!autoplayUpcoming.length && !autoplayFinding)) && (
              <h3 className="text-sm text-muted-foreground">
                {upNext.length
                  ? metaLine(
                      `${upNext.length} to play`,
                      doneIn != null && `until ${formatEndTime(doneIn)}`,
                    )
                  : "Nothing queued"}
              </h3>
            )}
            <div className="-mr-2.5 ml-auto flex items-center">
              {canSave && (
                <Button
                  variant="ghost"
                  aria-label="Save Up next"
                  disabled={!connected || evening.isPending}
                  onClick={() => evening.mutate()}
                >
                  Save
                </Button>
              )}
              {/* Undone from its line as Remove is. The button goes with the list, so the focus waits on the heading. */}
              {upNext.length > 0 && (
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
              )}
            </div>
          </div>
          {upNext.length > 0 && (
            <SortableList
              items={upNext}
              nameOf={(entry) => entry.title}
              onMove={({ id, beforeId }) =>
                run({ type: "move", entryId: id, beforeEntryId: beforeId })
              }
            >
              {(entries) => {
                let starts = startsIn;
                return (
                  <ul aria-label="Up next" className={rows}>
                    {entries.slice(0, drawn).map((entry) => {
                      const { time, length, next } = board(entry, starts);
                      starts = next;
                      const by = entry.addedBy;
                      return (
                        <SortableItem
                          key={entry.id}
                          id={entry.id}
                          disabled={!connected || upNext.length < 2}
                          render={
                            <QueueRow
                              entry={entry}
                              sign={signOf(entry)}
                              shape={shape}
                              meta={metaLine(
                                length,
                                by && by.deviceId !== deviceId() && `added by ${by.name}`,
                              )}
                              time={time}
                              disabled={!available}
                              onPlay={playEntry}
                              index={queue.indexOf(entry)}
                              verbs={verbs}
                              moves
                            />
                          }
                        />
                      );
                    })}
                  </ul>
                );
              }}
            </SortableList>
          )}
          {!wholeQueue && <LoadMore onVisible={() => setDrawn(drawn + rowsAtOnce)} />}
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing queued.</p>
      )}
      {/* What Autoplay picked continues the list, quieter than what someone queued. The switch shows only where Autoplay
        has something to go on with; Settings, Playback always holds it. */}
      {wholeQueue && autoplay && autoplay.upcoming.length > 0 && (
        <section className={cn(column, "gap-2")}>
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
            <ul aria-label="Autoplay" className={rows}>
              {autoplayUpcoming.map((entry) => {
                const { time, length, next } = board(entry, autoplayStarts);
                autoplayStarts = next;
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
        <Collapsible className={cn(column, "gap-2")}>
          <CollapsibleTrigger
            render={<Button variant="ghost" className="-mx-2.5 justify-between text-base" />}
          >
            Played
            <ChevronDown aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul aria-label="Played" className={rows}>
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

/**
 * One press plays the entry; its other verbs are in its menu, where it leads (its series, channel, station) last, as a
 * tile's. Its start time ends the row as a board line does. `quiet` mutes what Autoplay picked.
 * memo: the list is drawn again with every change of what plays, and a queue holds up to 500 rows.
 */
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
  className,
  ...sorted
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
} & Pick<ComponentProps<"li">, "ref" | "style" | "className">) {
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
  const press = onPlay
    ? { "data-play": "", "aria-label": `Play ${entry.title}`, onClick: () => onPlay(entry) }
    : { "data-plays-now": "", "aria-label": `${entry.title}, close Up next`, onClick: onClose };
  return (
    <MediaRow
      {...sorted}
      {...options.item}
      data-nav-row
      data-queue-entry-id={onPlay ? entry.id : undefined}
      className={cn(
        "side-row",
        quiet && "text-muted-foreground",
        options.item.className,
        className,
      )}
      title={entry.title}
      subtitle={metaLine(entry.subtitle, meta)}
      meta={time && <span title={`Estimated start ${time}`}>{time}</span>}
      disabled={disabled}
      artwork={
        <span
          ref={art}
          aria-hidden="true"
          className={cn(
            "block h-12 overflow-hidden rounded-sm bg-muted *:size-full",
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
        </span>
      }
      render={
        onPlay || onClose ? <button type="button" {...options.target} {...press} /> : undefined
      }
      menu={<ItemMenu menu={options} title={entry.title} />}
      actions={moves && <SortableHandle className="tv:hidden" />}
    />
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
