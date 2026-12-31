import { useCallback, useId, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { AudioLinesIcon } from "lucide-react";
import { Button, Spinner } from "@avoid.quest/ui";
import { identifiedSongsQuery } from "@/api/identified-songs";
import { IdentifiedSongItem } from "@/components/IdentifiedSongItem";
import { Problem } from "@/components/Problem";
import { RadioNext, RadioSlot } from "@/components/RadioSchedule";
import { useIdentifySong } from "@/components/useIdentifySong";
import { useRadioBoundaryClock } from "@/radio-clock";
import { isToday } from "@/time-format";
import type { IdentifiedSong } from "../../../shared/identified-song";
import type { RadioGuide } from "../../../shared/radio";
import { heardIn } from "./player-presentation";
import { usePlaying } from "./usePlaying";

const heading = "text-title font-semibold";

/** The songs that anybody identified in what plays. */
export function useHeardHere(enabled: boolean) {
  const { credentials, connected, current, state, show, radio } = usePlaying();
  const mediaId = state?.playbacks?.find((playback) => playback.id === state.playback)?.mediaId;
  const heard = useQuery({
    ...identifiedSongsQuery(credentials),
    enabled: enabled && connected,
  });
  if (!enabled) return [];
  return heardIn(heard.data?.items ?? [], {
    radio,
    title: current?.title,
    show: show?.title,
    mediaId,
  });
}

/** Asks which song plays. What it finds stands beside the artwork (IdentifiedHere). */
export function IdentifyButton({ playbackId }: { playbackId: string }) {
  const { credentials, connected } = usePlaying();
  const { identify, cancel, pending, result, error, trigger, cancelControl } = useIdentifySong({
    credentials,
    playbackId,
    connected,
  });
  return (
    <div className="grid justify-items-start gap-2">
      <div data-nav-row className="flex items-center gap-1">
        <Button
          ref={trigger}
          variant="secondary"
          disabled={!connected || pending}
          onClick={() => void identify()}
        >
          {pending ? (
            <Spinner aria-hidden="true" role="presentation" />
          ) : (
            <AudioLinesIcon aria-hidden="true" />
          )}
          {pending ? "Identifying…" : "Identify song"}
        </Button>
        {pending && (
          <Button ref={cancelControl} variant="ghost" onClick={cancel}>
            Cancel
          </Button>
        )}
      </div>
      <p role="status" className="text-body text-muted-foreground empty:hidden">
        {result && !result.track && "No song identified. Try another moment."}
        {result?.track && <span className="sr-only">{result.track.title}</span>}
      </p>
      <Problem error={error} />
    </div>
  );
}

export function IdentifiedHere({ songs }: { songs: IdentifiedSong[] }) {
  const { run, player } = usePlaying();
  const playbackId = player?.playbackId;
  return (
    <section className="grid min-w-0 content-start gap-3">
      <h2 className={heading}>Identified songs</h2>
      <ul className="grid">
        {songs.map((song) => (
          <li key={song.id} data-nav-row className="py-2">
            <IdentifiedSongItem
              entry={song}
              onPlayFrom={
                playbackId && player?.seekable
                  ? (position) => void run({ type: "seek", playbackId, position })
                  : undefined
              }
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Nothing in a day can be pressed, so a remote couldn't reach the end of one that is taller than the screen: there it is
 * a stop of its own, where Up and Down scroll until its end.
 */
function useLongDay() {
  const { tvPresentation } = usePlaying();
  const [isLong, setIsLong] = useState(false);
  const ref = useCallback((day: HTMLElement | null) => {
    if (!day) return;
    const observer = new ResizeObserver(() => setIsLong(day.scrollHeight > day.clientHeight + 1));
    observer.observe(day);
    return () => observer.disconnect();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
    const isDown = event.key === "ArrowDown";
    const left = isDown ? scrollHeight - clientHeight - scrollTop : scrollTop;
    if ((!isDown && event.key !== "ArrowUp") || left <= 1) return;
    event.preventDefault();
    event.currentTarget.scrollBy({ top: (clientHeight / 2) * (isDown ? 1 : -1) });
  };
  return { ref, ...(tvPresentation && isLong ? { tabIndex: 0, onKeyDown } : {}) };
}

/** What the station plays after this show: the next one in full, then the rest of its day. */
export function LaterToday({ guide }: { guide: RadioGuide }) {
  const now = useRadioBoundaryClock([guide]);
  const titled = useId();
  const long = useLongDay();
  const [next, ...others] = guide.programmes
    .filter((show) => show.start > now)
    .sort((a, b) => a.start - b.start);
  if (!next) return null;
  return (
    <section
      {...long}
      aria-labelledby={titled}
      className="player-day grid min-w-0 content-start gap-3"
    >
      <h2 id={titled} className={heading}>
        {isToday(next.start, now) ? "Later today" : "Next"}
      </h2>
      <RadioNext show={next} />
      <ul className="grid gap-3">
        {others
          .filter((show) => isToday(show.start, now))
          .map((show) => (
            <li key={show.start}>
              <RadioSlot show={show} className="text-body break-words" />
            </li>
          ))}
      </ul>
    </section>
  );
}
