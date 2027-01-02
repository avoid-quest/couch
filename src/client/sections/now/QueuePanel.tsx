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
import {
  SortableHandle,
  SortableItem,
  SortableList,
} from "@avoid.quest/ui/sortable";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { Predicate } from "effect";
import { ChevronDown, type LucideIcon } from "lucide-react";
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

import {
  artAspect,
  entryShape,
  majorityShape,
  shapeRatio,
  type ArtShape,
} from "@/art-shape";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { useRelatedMenu } from "@/components/MediaContext";
import { Problem } from "@/components/Problem";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { shareSign } from "@/components/share-sign";
import { queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { metaLine } from "@/media-caption";
import { browserActions, queuePageUrl } from "@/original-page";
import { playbackStatus } from "@/playback-status";
import { useSave, useSaveEvening } from "@/sections/saved/save";
import { deviceId } from "@/session/device-id";
import { usePlaybackClock } from "@/session/playback-clock";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import { formatEndTime, knownLength } from "@/time-format";

import type { Action, QueueEntry } from "../../../shared/protocol";
import { queueCursorIndex } from "../../../shared/queue";
import type { Credentials } from "../../session/session";
import { useAutoplayList } from "./autoplay-list";
import { useQueueActions, type QueueActionsProps } from "./QueueActions";

const rowsAtOnce = 50;
const rowsClass = "-mx-2.5 row-menus-always";
const column = "grid min-w-0 grid-cols-[minmax(0,1fr)]";

type Props = {
  state: ClientSessionState | null;
  credentials: Credentials;
  connected: boolean;
  available: boolean;
  run: (action: Action) => Promise<boolean>;
  titled?: boolean;
  onClose?: () => void;
};

function endOf(entries: readonly QueueEntry[], startsIn: number | null) {
  let ends = startsIn;
  for (const entry of entries) {
    const length = knownLength(entry);
    if (ends === null || length === null) return null;
    ends += length;
  }
  return ends;
}

function board(entries: readonly QueueEntry[], startsIn: number | null) {
  let starts = startsIn;
  const plan: { entry: QueueEntry; time?: string; length: string | null }[] =
    [];
  for (const entry of entries) {
    const length = knownLength(entry);
    plan.push({
      entry,
      time: Predicate.isNullish(starts) ? undefined : formatEndTime(starts),
      length: Predicate.isNullish(length) ? null : formatMediaDuration(length),
    });
    starts =
      Predicate.isNullish(starts) || Predicate.isNullish(length)
        ? null
        : starts + length;
  }
  return plan;
}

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
  sign?: LucideIcon;
  shape: ArtShape;
  meta?: string;
  time?: string;
  onPlay?: (entry: QueueEntry) => void;
  onClose?: () => void;
  disabled?: boolean;
  index?: number;
  verbs?: Omit<QueueActionsProps, "entry" | "index">;
  quiet?: boolean;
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
          {
            label: "Details",
            run: () => details.open(queueItemLocation(entry)),
          },
          ...browserActions(queuePageUrl(entry)),
        ]),
    ...related,
  ]);
  const [art, ratio] = useArtRatio(
    entry.thumbnail,
    shapeRatio[entryShape(entry)]
  );
  const fills = Math.abs(Math.log(ratio / shapeRatio[shape])) < 0.1;
  const press = onPlay
    ? {
        "data-play": "",
        "aria-label": `Play ${entry.title}`,
        onClick: () => onPlay(entry),
      }
    : {
        "data-plays-now": "",
        "aria-label": `${entry.title}, close Up next`,
        onClick: onClose,
      };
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
        className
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
            "bg-muted block h-12 overflow-hidden rounded-sm *:size-full",
            artAspect[shape],
            fills ? "[&_img]:object-cover" : "[&_img]:object-contain"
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
        onPlay || onClose ? (
          <button type="button" {...options.target} {...press} />
        ) : undefined
      }
      menu={<ItemMenu menu={options} title={entry.title} />}
      actions={moves && <SortableHandle className="tv:hidden" />}
    />
  );
});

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
          { rootMargin: "400px", scrollMargin: "400px" }
        );
        observer.observe(element);
        return () => observer.disconnect();
      }}
    />
  );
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
    [run]
  );
  const panelRef = useRef<HTMLElement>(null);
  const focusedEntry = useRef<{
    element: HTMLElement;
    id: string;
    index: number;
    label: string | null;
  } | null>(null);
  const returning = useLocation({
    select: (location) => !!location.state.detailFocus,
  });
  const [drawn, setDrawn] = useState(returning ? Infinity : rowsAtOnce);
  const queue = state?.queue ?? [];
  const currentIndex = queue.findIndex(
    (entry) => entry.id === state?.currentEntryId
  );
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
    [save, queue, connected, run, cursorIndex]
  );
  const current = currentIndex >= 0 ? queue[currentIndex] : null;
  const signOf = (entry: QueueEntry) => {
    const share = state?.liveSources?.find(
      (source) => source.id === entry.liveSourceId
    );
    return share && shareSign(share);
  };
  const currentLabel = playbackStatus(state, connected).label;
  const currentLength = current
    ? current.endless
      ? null
      : (playbackClock.duration ?? knownLength(current))
    : 0;
  const startsIn = Predicate.isNullish(currentLength)
    ? null
    : Math.max(0, currentLength - (playbackClock.position ?? 0)) /
      (state?.player.speed || 1);
  const doneIn = endOf(upNext, startsIn);
  const autoplay = state?.autoplay;
  const autoplayList = useAutoplayList(credentials, state?.playback, autoplay);
  const autoplayUpcoming = autoplayList.entries;
  const shape = majorityShape(
    [...upNext, ...autoplayUpcoming, ...previous].map(entryShape),
    current ? entryShape(current) : "video"
  );
  const canSave = queue.some((entry) => !entry.liveSourceId);
  const autoplayFinding =
    !!autoplay?.enabled && !!autoplay.pending && !autoplayUpcoming.length;

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A row that goes with the focus on it gives the focus to the one in its place.
  useLayoutEffect(() => {
    const focused = focusedEntry.current;
    if (!focused || focused.element.isConnected) return;
    const rows = [
      ...(panelRef.current?.querySelectorAll<HTMLElement>(
        "[data-queue-entry-id]"
      ) ?? []),
    ];
    const row = rows.find((other) => other.dataset.queueEntryId === focused.id);
    const adjacent = rows[Math.min(focused.index, rows.length - 1)];
    const replacement =
      [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
        (button) => button.getAttribute("aria-label") === focused.label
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
        const id = row?.dataset.queueEntryId;
        focusedEntry.current =
          row && id
            ? {
                element,
                id,
                index: [
                  ...panelRef.current.querySelectorAll("[data-queue-entry-id]"),
                ].indexOf(row),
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
          <h3 className="text-muted-foreground text-sm">{currentLabel}</h3>
          <ul className={rowsClass}>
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
          <div
            data-nav-row
            className="flex min-h-9 flex-wrap items-center justify-between gap-x-4"
          >
            {(upNext.length > 0 ||
              (!autoplayUpcoming.length && !autoplayFinding)) && (
              <h3 className="text-muted-foreground text-sm">
                {upNext.length
                  ? metaLine(
                      `${upNext.length} to play`,
                      Predicate.isNotNullish(doneIn) &&
                        `until ${formatEndTime(doneIn)}`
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
              {(entries) => (
                <ul aria-label="Up next" className={rowsClass}>
                  {board(entries.slice(0, drawn), startsIn).map(
                    ({ entry, time, length }) => {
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
                                by &&
                                  by.deviceId !== deviceId() &&
                                  `added by ${by.name}`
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
                    }
                  )}
                </ul>
              )}
            </SortableList>
          )}
          {!wholeQueue && (
            <LoadMore onVisible={() => setDrawn(drawn + rowsAtOnce)} />
          )}
        </section>
      ) : (
        <p className="text-muted-foreground text-sm">Nothing queued.</p>
      )}
      {wholeQueue && autoplay && autoplay.upcoming.length > 0 && (
        <section className={cn(column, "gap-2")}>
          <div
            data-nav-row
            className="flex min-h-9 items-center justify-between gap-4"
          >
            <h3 className="text-muted-foreground min-w-0 truncate text-sm">
              {autoplay.enabled ? `Then from ${autoplay.contextTitle}` : ""}
            </h3>
            <Label
              htmlFor={autoplayId}
              className="touch:min-h-11 text-sm font-normal"
            >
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
            <ul aria-label="Autoplay" className={rowsClass}>
              {board(autoplayUpcoming, doneIn).map(
                ({ entry, time, length }) => (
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
                )
              )}
            </ul>
          )}
          {autoplayList.hasMore && <LoadMore onVisible={autoplayList.more} />}
        </section>
      )}
      {autoplayFinding && (
        <p className="text-muted-foreground text-sm">Finding the next item…</p>
      )}
      {wholeQueue && previous.length > 0 && (
        <Collapsible className={cn(column, "gap-2")}>
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                className="-mx-2.5 justify-between text-base"
              />
            }
          >
            Played
            <ChevronDown aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul aria-label="Played" className={rowsClass}>
              {previous.toReversed().map((entry) => (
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
