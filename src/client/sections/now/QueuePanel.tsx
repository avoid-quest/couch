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
  type FocusEvent,
  type RefObject,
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

type Focused = {
  element: HTMLElement;
  id: string;
  index: number;
  label: string | null;
};

const rowsIn = (panel: HTMLElement) => [
  ...panel.querySelectorAll<HTMLElement>("[data-queue-entry-id]"),
];

function placeOf(panel: HTMLElement, element: HTMLElement): Focused | null {
  const row = element.closest<HTMLElement>("[data-queue-entry-id]");
  const id = row?.dataset.queueEntryId;
  if (!row || !id) return null;
  const label = element.getAttribute("aria-label");
  return { element, id, index: rowsIn(panel).indexOf(row), label };
}

function insteadOf({ element, id, index, label }: Focused, panel: HTMLElement) {
  const rows = rowsIn(panel);
  const row = rows.find((other) => other.dataset.queueEntryId === id);
  const beside = rows[Math.min(index, rows.length - 1)];
  const buttons = [
    ...(row?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ];
  const isOptions = element.matches("[data-row-options]");
  const within = (scope: string, selector: string) =>
    panel.closest(scope)?.querySelector<HTMLElement>(selector);
  return (
    buttons.find((button) => button.getAttribute("aria-label") === label) ??
    (isOptions
      ? beside?.querySelector<HTMLElement>("[data-row-options]")
      : null) ??
    beside?.querySelector<HTMLElement>("[data-play]:not(:disabled)") ??
    panel.querySelector<HTMLElement>("button:not(:disabled)") ??
    within('[data-slot="sheet-content"]', "button:not(:disabled)") ??
    within("[data-player-idle]", "[data-page-first]:not(:disabled)") ??
    panel.querySelector<HTMLElement>("[data-queue-title]")
  );
}

function useFocusOfGoneRows(panel: RefObject<HTMLElement | null>) {
  const focused = useRef<Focused | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A row that goes with the focus on it gives the focus to the one in its place.
  useLayoutEffect(() => {
    const gone = focused.current;
    if (!gone || gone.element.isConnected) return;
    focused.current = null;
    if (panel.current)
      insteadOf(gone, panel.current)?.focus({ preventScroll: true });
  });
  return ({ target }: FocusEvent<HTMLElement>) => {
    if (panel.current?.contains(target))
      focused.current = placeOf(panel.current, target);
  };
}

function lengthOf(current: QueueEntry | null, played: number | null) {
  if (!current) return 0;
  return current.endless ? null : (played ?? knownLength(current));
}

function useQueuePlan(state: ClientSessionState | null) {
  const clock = usePlaybackClock();
  const queue = state?.queue ?? [];
  const currentId = state?.currentEntryId;
  const cursorIndex = state ? queueCursorIndex(state) : -1;
  const current = queue.find((entry) => entry.id === currentId) ?? null;
  const length = lengthOf(current, clock.duration);
  const upNext = queue.slice(cursorIndex + 1);
  const startsIn = Predicate.isNullish(length)
    ? null
    : Math.max(0, length - (clock.position ?? 0)) / (state?.player.speed || 1);
  return {
    queue,
    cursorIndex,
    current,
    length,
    previous: queue
      .slice(0, cursorIndex + 1)
      .filter((entry) => entry.id !== currentId),
    upNext,
    startsIn,
    doneIn: endOf(upNext, startsIn),
  };
}
type Plan = ReturnType<typeof useQueuePlan>;
type Rows = {
  shape: ArtShape;
  signOf: (entry: QueueEntry) => LucideIcon | undefined;
  disabled: boolean;
  onPlay: (entry: QueueEntry) => void;
  verbs: Omit<QueueActionsProps, "entry" | "index">;
};

function UpNextHeading({
  plan: { queue, upNext, doneIn },
  isToldBelow,
  credentials,
  connected,
  onClear,
}: {
  plan: Plan;
  isToldBelow: boolean;
  credentials: Credentials;
  connected: boolean;
  onClear: () => void;
}) {
  const evening = useSaveEvening(credentials);
  const until = Predicate.isNotNullish(doneIn) && formatEndTime(doneIn);
  return (
    <div
      data-nav-row
      className="flex min-h-9 flex-wrap items-center justify-between gap-x-4"
    >
      {(upNext.length > 0 || !isToldBelow) && (
        <h3 className="text-muted-foreground text-sm">
          {upNext.length
            ? metaLine(`${upNext.length} to play`, until && `until ${until}`)
            : "Nothing queued"}
        </h3>
      )}
      <div className="-mr-2.5 ml-auto flex items-center">
        {queue.some((entry) => !entry.liveSourceId) && (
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
          <Button variant="ghost" disabled={!connected} onClick={onClear}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}

const addedByOther = ({ addedBy }: QueueEntry) =>
  addedBy && addedBy.deviceId !== deviceId() && `added by ${addedBy.name}`;

function UpNextRows({
  plan: { queue, upNext, startsIn },
  drawn,
  rows,
  connected,
  run,
}: {
  plan: Plan;
  drawn: number;
  rows: Rows;
  connected: boolean;
  run: Props["run"];
}) {
  const { signOf, ...row } = rows;
  return (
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
            ({ entry, time, length }) => (
              <SortableItem
                key={entry.id}
                id={entry.id}
                disabled={!connected || upNext.length < 2}
                render={
                  <QueueRow
                    {...row}
                    entry={entry}
                    sign={signOf(entry)}
                    meta={metaLine(length, addedByOther(entry))}
                    time={time}
                    index={queue.indexOf(entry)}
                    moves
                  />
                }
              />
            )
          )}
        </ul>
      )}
    </SortableList>
  );
}

function UpNext({
  isToldBelow,
  credentials,
  onClear,
  onMore,
  ...shown
}: ComponentProps<typeof UpNextRows> & {
  isToldBelow: boolean;
  credentials: Credentials;
  onClear: () => void;
  onMore: () => void;
}) {
  const { plan, connected, drawn } = shown;
  const { queue, upNext } = plan;
  if (!upNext.length && queue.every((entry) => entry.liveSourceId))
    return <p className="text-muted-foreground text-sm">Nothing queued.</p>;
  return (
    <section className={cn(column, "gap-2")}>
      <UpNextHeading
        plan={plan}
        isToldBelow={isToldBelow}
        credentials={credentials}
        connected={connected}
        onClear={onClear}
      />
      {upNext.length > 0 && <UpNextRows {...shown} />}
      {upNext.length > drawn && <LoadMore onVisible={onMore} />}
    </section>
  );
}

function Autoplay({
  state: { activeProfile, autoplay },
  list: { entries, hasMore, more },
  doneIn,
  rows: { shape, disabled, onPlay },
  connected,
  run,
}: {
  state: ClientSessionState;
  list: ReturnType<typeof useAutoplayList>;
  doneIn: number | null;
  rows: Rows;
  connected: boolean;
  run: Props["run"];
}) {
  const id = useId();
  const save = useMutation({
    mutationFn: (isOn: boolean) =>
      run({
        type: "preferences",
        profileId: activeProfile.id,
        preferences: { autoplay: isOn },
      }),
  });
  if (!autoplay?.upcoming.length) return null;
  return (
    <section className={cn(column, "gap-2")}>
      <div
        data-nav-row
        className="flex min-h-9 items-center justify-between gap-4"
      >
        <h3 className="text-muted-foreground min-w-0 truncate text-sm">
          {autoplay.enabled ? `Then from ${autoplay.contextTitle}` : ""}
        </h3>
        <Label htmlFor={id} className="touch:min-h-11 text-sm font-normal">
          Autoplay
          <Switch
            size="sm"
            id={id}
            checked={autoplay.enabled}
            disabled={!connected || save.isPending}
            onCheckedChange={(isOn) => save.mutate(isOn)}
          />
        </Label>
      </div>
      {entries.length > 0 && (
        <ul aria-label="Autoplay" className={rowsClass}>
          {board(entries, doneIn).map(({ entry, time, length }) => (
            <QueueRow
              key={entry.id}
              entry={entry}
              shape={shape}
              meta={length ?? undefined}
              time={time}
              quiet
              disabled={disabled}
              onPlay={onPlay}
            />
          ))}
        </ul>
      )}
      {hasMore && <LoadMore onVisible={more} />}
    </section>
  );
}

function Played({
  plan: { queue, previous },
  rows: { signOf, ...row },
}: {
  plan: Plan;
  rows: Rows;
}) {
  return (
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
              {...row}
              key={entry.id}
              entry={entry}
              sign={signOf(entry)}
              index={queue.indexOf(entry)}
            />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function useRows(
  { state, credentials, connected, available, run }: Props,
  { queue, cursorIndex, current, upNext, previous }: Plan,
  autoplay: QueueEntry[]
): Rows {
  const save = useSave(credentials);
  const onPlay = useCallback(
    (entry: QueueEntry) => void run({ type: "play", entryId: entry.id }),
    [run]
  );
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
  return {
    shape: majorityShape(
      [...upNext, ...autoplay, ...previous].map(entryShape),
      current ? entryShape(current) : "video"
    ),
    signOf: ({ liveSourceId }) => {
      const share = state?.liveSources?.find(({ id }) => id === liveSourceId);
      return share && shareSign(share);
    },
    disabled: !available,
    onPlay,
    verbs,
  };
}

export function QueuePanel(props: Props) {
  const { state, credentials, connected, run, titled = true, onClose } = props;
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const keepPlace = useFocusOfGoneRows(panel);
  const returning = useLocation({
    select: (location) => !!location.state.detailFocus,
  });
  const [drawn, setDrawn] = useState(returning ? Infinity : rowsAtOnce);
  const plan = useQueuePlan(state);
  const { current, length, upNext, previous } = plan;
  const autoplay = state?.autoplay;
  const list = useAutoplayList(credentials, state?.playback, autoplay);
  const rows = useRows(props, plan, list.entries);
  const label = playbackStatus(state, connected).label;
  const isWhole = upNext.length <= drawn;
  const isFinding =
    !!autoplay?.enabled && !!autoplay.pending && !list.entries.length;
  const clear = () => {
    panel.current
      ?.querySelector<HTMLElement>("[data-queue-title]")
      ?.focus({ preventScroll: true });
    void run({ type: "clearUpNext" });
  };
  if (!playbackControls(state).queue) return null;
  return (
    <section
      ref={panel}
      data-queue-panel
      className={cn(column, "content-start gap-5")}
      aria-labelledby={titleId}
      onFocusCapture={keepPlace}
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
        <section aria-label={label} className={cn(column, "gap-1")}>
          <h3 className="text-muted-foreground text-sm">{label}</h3>
          <ul className={rowsClass}>
            <QueueRow
              entry={current}
              sign={rows.signOf(current)}
              shape={rows.shape}
              meta={(length && formatMediaDuration(length)) || undefined}
              onClose={onClose}
            />
          </ul>
        </section>
      )}
      <Problem error={state?.queueError} />
      <UpNext
        plan={plan}
        drawn={drawn}
        rows={rows}
        connected={connected}
        run={run}
        credentials={credentials}
        isToldBelow={list.entries.length > 0 || isFinding}
        onClear={clear}
        onMore={() => setDrawn(drawn + rowsAtOnce)}
      />
      {isWhole && state && (
        <Autoplay
          state={state}
          list={list}
          doneIn={plan.doneIn}
          rows={rows}
          connected={connected}
          run={run}
        />
      )}
      {isFinding && (
        <p className="text-muted-foreground text-sm">Finding the next item…</p>
      )}
      {isWhole && previous.length > 0 && <Played plan={plan} rows={rows} />}
    </section>
  );
}
