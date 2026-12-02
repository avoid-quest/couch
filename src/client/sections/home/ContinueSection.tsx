import type { ReactNode } from "react";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { MediaTile } from "@/components/MediaTile";
import { usePlayDestination, usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { Shelf } from "@/components/Shelf";
import { historyShape, majorityShape } from "@/art-shape";
import { mediaCaption, metaLine } from "@/media-caption";
import { formatRuntime } from "@/time-format";
import type { PlayOn } from "../../../shared/protocol";
import type { HistoryItem } from "../../../shared/viewing";
import { SectionOptions } from "./SectionOptions";

type Resume = (item: HistoryItem, options: { fromStart: boolean; on?: PlayOn }) => unknown;
type Props = {
  /** What to continue, in the order Home opened with, what you stopped last first. */
  items: HistoryItem[];
  loading: boolean;
  resume: Resume;
  resumable: (item: HistoryItem) => boolean;
  menu: (item: HistoryItem) => MenuAction[];
  /** A quiet line after the heading (a refresh that failed). */
  note?: ReactNode;
};

// The programme an item belongs to ("Splendida Cornice"), not the list it came from ("Clip").
const programme = (item: Pick<HistoryItem, "collection" | "creator" | "title">) =>
  item.collection?.parent?.title ?? item.collection?.title ?? item.creator?.title;
const left = (item: HistoryItem) =>
  item.duration ? `${formatRuntime(Math.max(0, item.duration - item.position))} left` : undefined;

/**
 * Continue, Home's first section of your own: a strip of what you stopped, the last first, each with how far it got
 * along its picture's foot. A press resumes it where it plays; its menu holds From start, Play on…, Save and the rest.
 * It keeps the order Home opened with, so nothing takes a place while you look at it; with nothing to continue there
 * is no section.
 */
export function ContinueSection({ items, loading, resume, resumable, menu, note }: Props) {
  const { on } = usePlayOn();
  // What plays now is never Continue's (HomePage.tsx), so a resume makes it give way.
  const makesWay = usePlayDestination().playing;
  if (!loading && !items.length) return null;
  const shape = majorityShape(items.map(historyShape));
  return (
    <Shelf
      title="Continue"
      href="/saved?tab=played"
      loading={loading}
      options={<SectionOptions id="continue" name="Continue" />}
      note={
        <>
          {note}
          {makesWay && (
            <span className="max-w-full min-w-0 truncate text-meta text-muted-foreground">
              Replaces{" "}
              {makesWay.collection?.parent?.title ?? makesWay.collection?.title ?? makesWay.title}
            </span>
          )}
        </>
      }
    >
      {loading && !items.length ? (
        <MediaTilesSkeleton count={4} />
      ) : (
        items.map((item, index) => {
          const caption = mediaCaption(item);
          // A film's programme is often itself: its name is said once.
          const from = programme(item);
          return (
            <li key={item.mediaId} className="flex shrink-0">
              <MediaTile
                data-history-details={item.mediaId}
                data-page-first={index === 0 || undefined}
                related={{ collection: item.collection, creator: item.creator }}
                shape={shape}
                own={historyShape(item)}
                title={caption.title}
                meta={metaLine(caption.lead ?? (from !== caption.title && from), left(item))}
                progress={item.duration ? item.position / item.duration : undefined}
                source={item.url}
                thumbnail={item.thumbnail}
                aria-label={on(`Resume ${item.title}`)}
                disabled={!resumable(item)}
                onClick={() => resume(item, { fromStart: false })}
                menu={menu(item)}
              />
            </li>
          );
        })
      )}
    </Shelf>
  );
}
