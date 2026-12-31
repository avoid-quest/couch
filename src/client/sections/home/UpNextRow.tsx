import { useContext, useState } from "react";
import { X } from "lucide-react";
import { Button, Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@avoid.quest/ui";
import { artShape, majorityShape, type ArtShape } from "@/art-shape";
import { useDurationClock } from "@/components/DurationBar";
import { lazyNamed, LoadBoundary } from "@/components/LazyPart";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { ShelfHeading } from "@/components/Shelf";
import { mediaCaption, metaLine } from "@/media-caption";
import { useSave } from "@/sections/saved/save";
import { useQueueActions, type QueueActionsProps } from "@/sections/now/QueueActions";
import { useShell } from "@/sections/shell/shell-context";
import { PlaybackClockContext, positionAt } from "@/session/playback-clock";
import { playbackControls } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { sourceLabel } from "@/source-label";
import { formatDuration, formatEndTime } from "@/time-format";
import type { QueueEntry } from "../../../shared/protocol";
import { isRadio } from "../../../shared/radio";
import { homeRowLabels } from "./home-rows";

const QueuePanel = lazyNamed(
  () => import("@/sections/now/QueuePanel"),
  (loaded) => loaded.QueuePanel,
);

const entryShape = (entry: QueueEntry): ArtShape =>
  isRadio(entry)
    ? "square"
    : artShape(sourceLabel(entry.source), entry.collection ? "episode" : "media");

function knownLength(entry: QueueEntry): number | null {
  return entry.endless || entry.duration == null || !Number.isFinite(entry.duration)
    ? null
    : Math.max(0, entry.duration);
}

// The first few; the rest is a press away.
const listLength = 4;

/** Up next as a timetable: each entry starts when the one before it ends. */
export function UpNextRow() {
  const { credentials, available, current } = useShell();
  const { state, connected, run } = useSessionGate();
  const save = useSave(credentials);
  const [isOpen, setIsOpen] = useState(false);
  const clockContext = useContext(PlaybackClockContext);
  const queue = state?.queue ?? [];
  const currentIndex = queue.findIndex((entry) => entry.id === state?.currentEntryId);
  const cursor =
    currentIndex >= 0
      ? currentIndex
      : queue.findIndex((entry) => entry.id === state?.queueCursorEntryId);
  const upcoming = playbackControls(state).queue ? queue.slice(cursor + 1) : [];
  // End times stand still while playing at constant speed, so only tick while paused or idle with upcoming items.
  const tickedNow = useDurationClock(upcoming.length > 0 && clockContext.rate === 0);
  const now = tickedNow || Date.now();
  const shape = majorityShape(upcoming.slice(0, listLength).map(entryShape));
  const length = current
    ? current.endless
      ? null
      : clockContext.duration || knownLength(current)
    : 0;
  let clock =
    length == null
      ? null
      : Math.max(0, length - positionAt(clockContext)) / (state?.player.speed || 1);
  const plan = upcoming.map((entry) => {
    const starts = clock,
      seconds = knownLength(entry);
    clock = clock == null || seconds == null ? null : clock + seconds;
    return { entry, starts, seconds };
  });
  const title = homeRowLabels.upNext;
  if (!upcoming.length) return null;
  return (
    <section aria-label={title} className="grid min-w-0 gap-2">
      <ShelfHeading
        title={title}
        time={clock != null ? `until ${formatEndTime(clock, now)}` : undefined}
      />
      <MediaList aria-label={title} className="border-t-0 [&>li]:border-0 [&>li]:py-2.5">
        {plan.slice(0, listLength).map(({ entry, starts, seconds }, index) => (
          <UpNextEntry
            key={entry.id}
            entry={entry}
            shape={shape}
            pageFirst={index === 0}
            disabled={!available}
            onPlay={() => void run({ type: "play", entryId: entry.id })}
            meta={
              seconds == null
                ? undefined
                : metaLine(
                    formatDuration(seconds),
                    starts != null && `ends ${formatEndTime(starts + seconds, now)}`,
                  )
            }
            verbs={{
              save,
              entry,
              index: cursor + 1 + index,
              queue,
              connected,
              run,
              firstUpcomingIndex: cursor + 1,
              lastUpcomingIndex: queue.length - 1,
            }}
          />
        ))}
      </MediaList>
      {upcoming.length > listLength && (
        <Button
          variant="ghost"
          className="-ml-3.5 justify-self-start text-muted-foreground"
          onPointerEnter={QueuePanel.preload}
          onFocus={QueuePanel.preload}
          onClick={() => setIsOpen(true)}
        >
          {upcoming.length - listLength} more
        </Button>
      )}
      <Sheet open={isOpen} onOpenChange={setIsOpen}>
        <SheetContent
          size="lg"
          className="w-full gap-0 overflow-y-auto bg-background"
          showCloseButton={false}
        >
          <SheetHeader className="sticky top-0 z-10 flex-row items-center justify-between gap-2 border-b bg-background px-6 py-4">
            <SheetTitle>Up next</SheetTitle>
            <SheetClose
              render={<Button variant="ghost" size="icon-lg" className="-mr-2.5 size-11" />}
              aria-label="Close"
              title="Close"
            >
              <X aria-hidden="true" />
            </SheetClose>
          </SheetHeader>
          <div className="px-6 pt-4 pb-8">
            {isOpen && (
              <LoadBoundary title="Up next didn't load">
                <QueuePanel
                  state={state}
                  credentials={credentials}
                  connected={connected}
                  available={available}
                  run={run}
                  titled={false}
                />
              </LoadBoundary>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}

/** An Up next entry's row: its press plays it now, and its menu holds what its Up next row in the player does. */
function UpNextEntry({
  entry,
  shape,
  meta,
  disabled,
  onPlay,
  verbs,
  pageFirst,
}: {
  entry: QueueEntry;
  shape: ArtShape;
  meta?: string;
  disabled: boolean;
  onPlay: () => void;
  verbs: QueueActionsProps;
  pageFirst: boolean;
}) {
  const caption = mediaCaption(entry);
  return (
    <MediaRow
      compact
      pageFirst={pageFirst}
      related={{ collection: entry.collection, creator: entry.creator }}
      shape={shape}
      own={entryShape(entry)}
      title={caption.title}
      art={<MediaArtwork thumbnail={entry.thumbnail} images={entry.images} title={entry.title} />}
      meta={metaLine(caption.lead, meta)}
      primary={{ label: "Play", disabled, onClick: onPlay }}
      menu={useQueueActions(verbs)}
    />
  );
}
