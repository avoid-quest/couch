import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { metaLine } from "@/media-caption";
import { useRadioClock } from "@/radio-clock";
import { isToday, language } from "@/time-format";

import type {
  RadioProgrammeDetails,
  RadioScheduleEntry,
} from "../../shared/radio";
import { ProgressLine } from "./DurationBar";
import { CoverFrame, MediaArtwork } from "./MediaArtwork";

export const radioTime = (at: number, now = Date.now()) =>
  new Date(at).toLocaleString(language, {
    ...(isToday(at, now) ? {} : { weekday: "short" }),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export function RadioProgress({
  show,
  className,
}: {
  show?: RadioProgrammeDetails | null;
  className?: string;
}) {
  const now = useRadioClock([], show);
  if (
    show?.start === undefined ||
    show.end === undefined ||
    now < show.start ||
    now >= show.end
  )
    return null;
  return (
    <ProgressLine
      className={className}
      position={(now - show.start) / 1000}
      duration={(show.end - show.start) / 1000}
      label={`${Math.ceil((show.end - now) / 60_000)} min left, ${radioTime(show.start, now)}–${radioTime(show.end, now)}`}
    />
  );
}

export function RadioSlot({
  show,
  className,
}: {
  show: Pick<RadioScheduleEntry, "start" | "title">;
  className?: string;
}) {
  return (
    <span className={className}>
      <time
        dateTime={new Date(show.start).toISOString()}
        className="font-light tabular-nums"
      >
        {radioTime(show.start)}
      </time>{" "}
      {show.title}
    </span>
  );
}

export function RadioNext({
  show,
  className,
}: {
  show?: RadioScheduleEntry;
  className?: string;
}) {
  if (!show) return null;
  return (
    <section
      aria-label="Next programme"
      className={cn(
        "flex w-full max-w-prose min-w-0 items-start gap-3",
        className
      )}
    >
      {show.artworkUrl && (
        <CoverFrame
          shape="square"
          thumbnail={show.artworkUrl}
          images={show.images}
          aria-hidden="true"
          className="cover-h-14 cover-w-19 rounded-sm"
        >
          <MediaArtwork
            thumbnail={show.artworkUrl}
            images={show.images}
            title={show.title}
          />
        </CoverFrame>
      )}
      <div className="gap-caption grid min-w-0">
        <RadioSlot show={show} className="text-body break-words" />
        <p className="text-meta text-muted-foreground">
          {metaLine(...(show.categories ?? []), `until ${radioTime(show.end)}`)}
        </p>
        {show.description && (
          <p className="text-meta text-muted-foreground line-clamp-2 break-words">
            {show.description}
          </p>
        )}
      </div>
    </section>
  );
}

export function RadioStationLine({
  station,
  tags = [],
  className,
}: {
  station: ReactNode;
  tags?: string[];
  className?: string;
}) {
  return (
    <span
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Where it comes from is said in the size of the line it stands in.
        "text-muted-foreground flex min-w-0 flex-wrap items-baseline gap-x-3 [&_[data-media-context]]:[font-size:inherit]",
        className
      )}
    >
      {station}
      {!!tags.length && <span>{tags.join(", ")}</span>}
    </span>
  );
}
