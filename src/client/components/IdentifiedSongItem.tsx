import { Button, Item, formatMediaDuration } from "@avoid.quest/ui";
import { Link } from "@tanstack/react-router";
import { Play, X } from "lucide-react";

import { metaLine } from "@/media-caption";
import { searchLocation } from "@/search-route";
import { formatClock, formatDay, isToday, language } from "@/time-format";

import type { IdentifiedSong } from "../../shared/identified-song";
import { MediaArtwork } from "./MediaArtwork";

export function IdentifiedSongItem({
  entry,
  history = false,
  onPlayFrom,
  onDismiss,
}: {
  entry: IdentifiedSong;
  history?: boolean;
  onPlayFrom?: (position: number) => void;
  onDismiss?: () => void;
}) {
  const { track, heardIn } = entry;
  const time = new Date(entry.sampledAt);
  const title = track?.title ?? "No song identified";
  const query = [track?.artist, track?.title].filter(Boolean).join(" ");
  const content = (
    <>
      <MediaArtwork
        thumbnail={track?.artworkUrl}
        title={title}
        whole
        className="aspect-square size-14 rounded-sm"
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span
          data-recognition-title
          className={`line-clamp-2 text-base leading-snug font-medium break-words underline-offset-4${track ? " decoration-foreground/40 group-hover/item:decoration-foreground underline" : ""}`}
        >
          {title}
        </span>
        {track?.artist && (
          <span className="text-muted-foreground text-sm">{track.artist}</span>
        )}
        {history && track?.album && (
          <span className="text-muted-foreground text-sm">{track.album}</span>
        )}
        {history && (
          <span className="text-muted-foreground text-sm text-pretty">
            {metaLine(heardIn.title, heardIn.programme)}
          </span>
        )}
        <span className="text-meta text-muted-foreground">
          {!history &&
            `Identified ${isToday(entry.sampledAt) ? "" : `on ${formatDay(entry.sampledAt)} `}at `}
          <time dateTime={time.toISOString()}>
            {history
              ? time.toLocaleString(language, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : formatClock(time.getTime())}
          </time>
        </span>
        {history && (
          <span className="text-meta text-muted-foreground">
            Requested by {entry.requestedBy.name}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Item
        size="sm"
        className="min-w-0 flex-1 flex-nowrap gap-3 rounded-sm border-0 p-0 text-left"
        render={
          track ? (
            <Link
              to={searchLocation({ query, source: "All", kind: "audio" })}
              aria-label={`Search Couch for ${query}`}
            />
          ) : undefined
        }
      >
        {content}
      </Item>
      {onPlayFrom && heardIn.position !== undefined && (
        <Button
          variant="ghost"
          className="tabular-nums"
          aria-label={`Play ${heardIn.title} from ${formatMediaDuration(heardIn.position)}`}
          title={`Play from ${formatMediaDuration(heardIn.position)}`}
          onClick={() => onPlayFrom(heardIn.position!)}
        >
          <Play aria-hidden="true" />
          {formatMediaDuration(heardIn.position)}
        </Button>
      )}
      {onDismiss && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Clear result"
          title="Clear result"
          onClick={onDismiss}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
