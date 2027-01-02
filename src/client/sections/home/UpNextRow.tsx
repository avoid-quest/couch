import { Button, formatMediaDuration, lazyPart } from "@avoid.quest/ui";
import { Predicate } from "effect";
import { useContext, useRef, useState } from "react";

import { entryShape } from "@/art-shape";
import { useDurationClock } from "@/components/DurationBar";
import { LoadBoundary } from "@/components/LoadBoundary";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { Pane } from "@/components/Pane";
import { ShelfHeading } from "@/components/Shelf";
import { mediaCaption, metaLine } from "@/media-caption";
import {
  useQueueActions,
  type QueueActionsProps,
} from "@/sections/now/QueueActions";
import { useSave } from "@/sections/saved/save";
import { useShell } from "@/sections/shell/shell-context";
import { PlaybackClockContext, positionAt } from "@/session/playback-clock";
import { playbackControls } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { formatEndTime, knownLength } from "@/time-format";

import type { QueueEntry } from "../../../shared/protocol";
import { homeRowLabels } from "./home-rows";

const QueuePanel = lazyPart(() =>
  import("@/sections/now/QueuePanel").then((loaded) => ({
    default: loaded.QueuePanel,
  }))
);

const listLength = 4;

function UpNextEntry({
  entry,
  meta,
  ends,
  disabled,
  onPlay,
  verbs,
  pageFirst,
}: {
  entry: QueueEntry;
  meta?: string;
  ends?: string;
  disabled: boolean;
  onPlay: () => void;
  verbs: QueueActionsProps;
  pageFirst: boolean;
}) {
  const caption = mediaCaption(entry);
  return (
    <MediaRow
      pageFirst={pageFirst}
      related={{ collection: entry.collection, creator: entry.creator }}
      title={caption.title}
      art={
        <MediaArtwork
          thumbnail={entry.thumbnail}
          images={entry.images}
          title={entry.title}
        />
      }
      cover={{
        shape: entryShape(entry),
        thumbnail: entry.thumbnail,
        images: entry.images,
      }}
      meta={metaLine(caption.lead, meta)}
      value={ends}
      primary={{ label: "Play", disabled, onClick: onPlay }}
      menu={useQueueActions(verbs)}
    />
  );
}

export function UpNextRow() {
  const { credentials, available, current } = useShell();
  const { state, connected, run } = useSessionGate();
  const save = useSave(credentials);
  const [isOpen, setIsOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const clockContext = useContext(PlaybackClockContext);
  const queue = state?.queue ?? [];
  const currentIndex = queue.findIndex(
    (entry) => entry.id === state?.currentEntryId
  );
  const cursor =
    currentIndex >= 0
      ? currentIndex
      : queue.findIndex((entry) => entry.id === state?.queueCursorEntryId);
  const upcoming = playbackControls(state).queue ? queue.slice(cursor + 1) : [];
  const tickedNow = useDurationClock(
    upcoming.length > 0 && clockContext.rate === 0
  );
  // oxlint-disable-next-line react/purity -- The position beside it is read at the same moment, so that the end doesn't jump.
  const now = tickedNow || Date.now();
  const length = current
    ? current.endless
      ? null
      : clockContext.duration || knownLength(current)
    : 0;
  let clock = Predicate.isNullish(length)
    ? null
    : Math.max(0, length - positionAt(clockContext)) /
      (state?.player.speed || 1);
  const plan: {
    entry: QueueEntry;
    starts: number | null;
    seconds: number | null | undefined;
  }[] = [];
  for (const entry of upcoming) {
    const seconds = knownLength(entry);
    plan.push({ entry, starts: clock, seconds });
    clock =
      Predicate.isNullish(clock) || Predicate.isNullish(seconds)
        ? null
        : clock + seconds;
  }
  const title = homeRowLabels.upNext;
  if (!upcoming.length) return null;
  return (
    <section aria-label={title} className="grid min-w-0 gap-2">
      <ShelfHeading
        title={title}
        time={
          Predicate.isNotNullish(clock)
            ? `until ${formatEndTime(clock, now)}`
            : undefined
        }
      />
      <MediaList aria-label={title}>
        {plan.slice(0, listLength).map(({ entry, starts, seconds }, index) => (
          <UpNextEntry
            key={entry.id}
            entry={entry}
            pageFirst={index === 0}
            disabled={!available}
            onPlay={() => void run({ type: "play", entryId: entry.id })}
            meta={formatMediaDuration(seconds ?? undefined) ?? undefined}
            ends={
              Predicate.isNotNullish(seconds) && Predicate.isNotNullish(starts)
                ? `ends ${formatEndTime(starts + seconds, now)}`
                : undefined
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
        <Pane
          title={title}
          anchor={more}
          open={isOpen}
          onOpenChange={setIsOpen}
          trigger={
            <Button
              ref={more}
              variant="ghost"
              tone="muted"
              className="-ml-4.5"
              onPointerEnter={QueuePanel.preload}
              onFocus={QueuePanel.preload}
            >
              {upcoming.length - listLength} more
            </Button>
          }
        >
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
        </Pane>
      )}
    </section>
  );
}
