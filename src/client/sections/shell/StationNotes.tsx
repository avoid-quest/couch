import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { radioProgrammesQuery, radioStationQuery } from "@/api/radio";
import { RadioProgress, RadioSlot } from "@/components/RadioSchedule";
import { RadioRecognition } from "@/components/RadioRecognition";
import { SearchNames } from "@/components/SearchNames";
import { metaLine } from "@/media-caption";
import { useRadioClock } from "@/radio-clock";
import type { ClientSessionState } from "@/session/session";
import { useShell } from "./shell-context";
import { useUncut } from "./uncut";
import type { QueueEntry } from "../../../shared/protocol";
import { radioNext, radioShowNames, type RadioProgrammeDetails } from "../../../shared/radio";

/**
 * A station's notes, where the side player keeps Up next for everything else: the show's time left, labels and host
 * (else the station's tags), the song, the synopsis, then the next show in its guide and Identify song with what it
 * found. Its name is under the title and "On air now" at the transport's end.
 */
export function StationNotes({
  state,
  connected,
  station,
  show,
}: {
  state: ClientSessionState;
  connected: boolean;
  station: QueueEntry;
  show: RadioProgrammeDetails | null;
}) {
  const { credentials } = useShell();
  const id = station.source.startsWith("radio:") ? station.source.slice(6) : "";
  const guides = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: connected && !!id,
    refetchInterval: 60_000,
  });
  const tags = useQuery({
    ...radioStationQuery(credentials, id),
    enabled: connected && !!id && !show,
  }).data?.tags;
  const guide = id ? guides.data?.[id] : undefined;
  const next = radioNext(guide, useRadioClock(guide ? [guide] : []));
  const { player } = state;
  const song = [player.nowPlaying?.artist, player.nowPlaying?.title].filter(Boolean).join(" — ");
  // A show's styles and host search everything for them, as in the full player; a station's tags are words.
  const names = radioShowNames(show);
  const about = show
    ? names.length > 0 && <SearchNames names={names} />
    : metaLine(...(tags ?? []));
  const box = useRef<HTMLElement>(null);
  // Notes the column would cut wait unseen, whole, so the playing devices keep their rows; a fade says more waits.
  useUncut(box, "[data-note]", JSON.stringify([show?.title, names, tags, song, next?.id]));
  return (
    <section
      ref={box}
      aria-label={station.title}
      className="mt-3.5 grid min-h-[3.25rem] shrink-[100] auto-rows-max content-start gap-1.5 overflow-hidden text-meta text-muted-foreground"
    >
      <div data-note className="empty:hidden">
        <RadioProgress show={show} />
      </div>
      {about && (
        <p data-note className="text-foreground">
          {about}
        </p>
      )}
      {song && (
        <p data-note className="text-foreground">
          {song}
        </p>
      )}
      {/* Three lines, two where the column is short for its width (a TV, a low window). */}
      {show?.description && (
        <p
          data-note
          data-lines
          className="line-clamp-3 text-pretty [@media(min-aspect-ratio:5/3)]:line-clamp-2"
        >
          {show.description}
        </p>
      )}
      {/* The next show and Identify song share a line, ends apart; what it found takes the line under them. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        {next && (
          <p data-note className="min-w-0">
            Next <RadioSlot show={next} className="text-foreground" />
          </p>
        )}
        {player.playbackId && (
          <RadioRecognition
            key={JSON.stringify([
              credentials.origin,
              credentials.token,
              player.playbackId,
              station.id,
            ])}
            credentials={credentials}
            playbackId={player.playbackId}
            connected={connected}
            className="ml-auto justify-items-end has-[[data-radio-recognition]]:basis-full [&>button]:-mr-2 [&>button]:ml-0"
          />
        )}
      </div>
    </section>
  );
}
