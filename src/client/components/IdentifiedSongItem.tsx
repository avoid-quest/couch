import { Button, Item, formatMediaDuration } from "@avoid.quest/ui";
import { Link } from "@tanstack/react-router";
import { Play, X } from "lucide-react";

import { metaLine } from "@/media-caption";
import { searchLocation } from "@/search-route";
import { formatClock, formatDay, isToday, language } from "@/time-format";

import type { IdentifiedSong } from "../../shared/identified-song";
import { MediaArtwork } from "./MediaArtwork";

function Song({
  entry: { track, heardIn, sampledAt, requestedBy },
  history,
}: {
  entry: IdentifiedSong;
  history: boolean;
}) {
  const title = track?.title ?? "No song identified";
  const time = new Date(sampledAt);
  const day = isToday(sampledAt) ? "" : `on ${formatDay(sampledAt)} `;
  return (
    <>
      <MediaArtwork
        thumbnail={track?.artworkUrl}
        title={title}
        whole
        corners="sm"
        className="aspect-square size-14"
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
          {!history && `Identified ${day}at `}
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
            Requested by {requestedBy.name}
          </span>
        )}
      </span>
    </>
  );
}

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
  const query = [track?.artist, track?.title].filter(Boolean).join(" ");
  const { position } = heardIn;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Item
        size="sm"
        // oxlint-disable-next-line shadcn/no-restyle -- The song lines up with the words around it, without the edge and room of an Item.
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
        <Song entry={entry} history={history} />
      </Item>
      {onPlayFrom && position !== undefined && (
        <Button
          variant="ghost"
          aria-label={`Play ${heardIn.title} from ${formatMediaDuration(position)}`}
          title={`Play from ${formatMediaDuration(position)}`}
          onClick={() => onPlayFrom(position)}
        >
          <Play aria-hidden="true" />
          {formatMediaDuration(position)}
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
