import { useLayoutEffect, useRef, useState } from "react";
import { AudioLines, Lock, ScreenShare } from "lucide-react";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MediaArtwork } from "@/components/MediaArtwork";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { ProgrammeArt } from "@/components/MixerKeys";
import { playbackCapabilities, toolPanel } from "@/components/PlaybackTransport";
import { hasUpcoming, QueuePanel } from "@/sections/now/QueuePanel";
import { useUpNextMenu } from "@/sections/now/UpNextMenu";
import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { formatDuration } from "@/time-format";
import { cn } from "@/lib/utils";
import { viewersOf } from "@/sections/share/share";
import { useShell } from "./shell-context";
import type { Action, PlaybackSummary } from "../../../shared/protocol";
import { upcomingQueue } from "../../../shared/queue";

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
};

/**
 * Where a Playback plays, in a few words: "This device", "Living room TV and Kitchen", "Living room TV +4"; for a Live
 * listener, how many listen.
 */
export function whereWords(state: ClientSessionState, playback?: PlaybackSummary) {
  if (!playback && livePlayback(state)) {
    if (!playbackControls(state).leave) return "Not joined";
    const source = state.playbacks?.find((item) => item.id === state.playback)?.liveSourceId;
    return `${source ? viewersOf(state, source).length : 1} listening`;
  }
  const outputs = playback?.outputs ?? state.outputs ?? [];
  const names = [...new Set(outputs.map((output) => output.deviceId))].map((id) =>
    id === deviceId()
      ? "This device"
      : (state.devices?.find((device) => device.id === id)?.name ?? "Another device"),
  );
  if (!names.length) return "Not on any device";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} +${names.length - 1}`;
}

/**
 * The Playbacks the strip shows: every one running, then the private ones, as plates nobody here can open, after
 * those that can be.
 */
export const stripPlaybacks = (state: ClientSessionState) => {
  const shown =
    state.playbacks?.filter(
      (playback) => playback.id === state.playback || playback.running || playback.private,
    ) ?? [];
  return [
    ...shown.filter((playback) => !playback.private),
    ...shown.filter((playback) => playback.private),
  ];
};

/**
 * Every Playback as its picture, at the left of the player's top line while more than one plays: the one in view is
 * ringed, the others half ink; pressing one makes it the one the player shows and changes. A private one is a plate with
 * a lock that can't be pressed, after the others; a share without a picture is its mark (a screen, or sound). Up to
 * three (two beside Identify song), "N playing" follows them.
 */
export function PlaybackStrip({
  state,
  crowded = false,
}: {
  state: ClientSessionState;
  /** Its line holds one more tool (Identify song), so the count gives way a picture sooner. */
  crowded?: boolean;
}) {
  const { connected } = useSessionGate();
  const { selectPlayback } = useShell();
  const strip = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState<"left" | "right" | "sides">();
  const playbacks = stripPlaybacks(state);
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    // The one in view stays in sight where the line is too short for them all (a phone's top line).
    const reveal = () => {
      const selected = element.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!selected) return;
      const line = element.getBoundingClientRect(),
        at = selected.getBoundingClientRect();
      // Boxes are measured on screen, the scroll in the line's own pixels (Text size zooms them apart).
      const zoom = line.width / element.offsetWidth || 1;
      if (at.left < line.left) element.scrollLeft -= (line.left - at.left) / zoom;
      else if (at.right > line.right) element.scrollLeft += (at.right - line.right) / zoom;
    };
    // Either end that runs out of sight fades, so a picture scrolled half away reads as scrolled, not broken.
    const measure = () => {
      const left = element.scrollLeft > 2,
        right = element.scrollWidth - element.scrollLeft > element.clientWidth + 2;
      setCut(left && right ? "sides" : left ? "left" : right ? "right" : undefined);
    };
    const resized = () => {
      reveal();
      measure();
    };
    resized();
    const observer = new ResizeObserver(resized);
    observer.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [playbacks.length, state.playback]);
  if (playbacks.length < 2) return null;
  return (
    // A group of buttons, not a tablist, so a remote's Left and Right walk through it to the tools beside it.
    <div
      ref={strip}
      role="group"
      aria-label={`${playbacks.length} playing`}
      data-cut={cut}
      // However short its line, the one in view shows whole.
      className="mr-1 flex min-w-[3.25rem] shrink items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {playbacks.map((playback) => {
        const selected = playback.id === state.playback;
        const label = playback.private
          ? `Something private, ${whereWords(state, playback)}`
          : `${playback.title ?? "Playing"}, ${playback.status === "paused" ? "paused, " : ""}${whereWords(state, playback)}`;
        return (
          <button
            key={playback.id}
            type="button"
            aria-pressed={selected}
            aria-disabled={playback.private || undefined}
            aria-label={label}
            title={label}
            disabled={!connected}
            onClick={() => {
              if (!playback.private && !selected) void selectPlayback(playback.id);
            }}
            className="shrink-0 rounded-sm p-[0.1875rem] opacity-50 outline-none hover:opacity-85 aria-disabled:cursor-default aria-pressed:opacity-100 aria-pressed:shadow-[inset_0_0_0_0.125rem_var(--foreground)]"
          >
            {playback.private ? (
              <span className={cn(plate, "aspect-square")}>
                <Lock aria-hidden="true" className="size-3" />
              </span>
            ) : playback.liveSourceId && !playback.thumbnail ? (
              <span className={cn(plate, "aspect-video")}>
                {playback.plays === "screen" ? (
                  <ScreenShare aria-hidden="true" className="size-3.5" />
                ) : (
                  <AudioLines aria-hidden="true" className="size-3.5" />
                )}
              </span>
            ) : (
              <ProgrammeArt
                thumbnail={playback.thumbnail}
                title={playback.title ?? ""}
                className={cn(inner, "block aspect-video h-[1.625rem] w-auto object-cover")}
              />
            )}
          </button>
        );
      })}
      {playbacks.length < (crowded ? 3 : 4) && (
        <span className="ml-1.5 shrink-0 text-meta whitespace-nowrap text-subtle-foreground max-sm:hidden">
          {playbacks.length} playing
        </span>
      )}
    </div>
  );
}

// A strip picture's corner sits inside its ring's, which is the ring's less its inset.
const inner = "rounded-[calc(var(--radius-sm)-0.1875rem)]";
const plate = cn(inner, "grid h-[1.625rem] place-items-center bg-(--fill-2) text-muted-foreground");

/**
 * Up next, on the room: at least two of its first items when it has them, cut softly where the desk begins; each plays
 * at once. Its heading opens the whole list beside the player (or, with `onOpen`, in the full player's own place for
 * it), and its "…" holds the list's own verbs.
 */
export function UpNext({
  state,
  connected,
  run,
  onOpen,
  compact = false,
  className,
}: Props & {
  onOpen?: () => void;
  /** Under a station's notes: its first two from what the notes and the devices leave, at least its heading. */
  compact?: boolean;
  className?: string;
}) {
  const { credentials } = useShell();
  const box = useRef<HTMLElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const [cut, setCut] = useState(false);
  const entries = playbackControls(state).queue
    ? [...upcomingQueue(state), ...(state.autoplay?.enabled ? state.autoplay.upcoming : [])].slice(
        0,
        compact ? 2 : 6,
      )
    : [];
  const { available } = playbackCapabilities(state, connected);
  const list = useUpNextMenu({
    state,
    credentials,
    connected,
    run,
    upcoming: upcomingQueue(state).length,
    options: () => box.current?.querySelector<HTMLElement>("[data-row-options]"),
  });
  const menu = useItemMenu(list.actions);
  // The rows fade where the desk cuts them; the heading always stands whole.
  useLayoutEffect(() => {
    const element = rows.current;
    if (!element) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [entries.length]);
  // Only while something is still ahead: played rows alone leave no heading over an empty band.
  if (!hasUpcoming(state)) return null;
  return (
    <section
      ref={box}
      aria-label="Up next"
      style={{
        minHeight: compact
          ? "2rem"
          : entries.length > 1
            ? "8rem"
            : entries.length
              ? "5.25rem"
              : "2rem",
      }}
      className={cn(
        "flex shrink-[100] flex-col overflow-hidden px-3.5",
        compact ? "mt-2" : "mt-4",
        className,
      )}
    >
      <div className="-mr-1.5 flex h-8 shrink-0 items-center justify-between">
        {onOpen ? (
          <Button
            variant="ghost"
            className="-ml-2 h-7 px-2 text-meta font-semibold text-muted-foreground"
            onClick={onOpen}
          >
            Up next
          </Button>
        ) : (
          <UpNextPanel state={state} connected={connected} run={run} />
        )}
        <ItemMenu menu={menu} title="Up next" className="size-7" />
        {list.dialog}
      </div>
      <ul
        ref={rows}
        data-cut={cut ? "end" : undefined}
        className="-mx-2 my-0 grid min-h-0 shrink list-none content-start overflow-hidden px-2 py-0"
      >
        {entries.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              disabled={!available}
              onClick={() => void run({ type: "play", entryId: entry.id })}
              className="flex h-13 w-full min-w-0 items-center gap-3 rounded-sm text-left outline-none disabled:opacity-50 [&:is(:hover,:focus-visible)_.up-next-art]:outline-3 [&:is(:hover,:focus-visible)_.up-next-art]:outline-offset-2 [&:is(:hover,:focus-visible)_.up-next-art]:outline-foreground"
            >
              <span className="up-next-art block aspect-video w-18 shrink-0 overflow-hidden rounded-sm bg-black">
                <MediaArtwork
                  thumbnail={entry.thumbnail}
                  title={entry.title}
                  className="size-full"
                />
              </span>
              <span className="grid min-w-0">
                <span className="truncate text-sm font-medium">{entry.title}</span>
                {entry.duration != null && !entry.endless && (
                  <span className="text-caption text-subtle-foreground tabular-nums">
                    {formatDuration(Math.round(entry.duration))}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The whole of Up next, opening from its heading beside the side player; closing returns focus to the heading. */
function UpNextPanel({ state, connected, run }: Props) {
  const { credentials } = useShell();
  const { nativeHost, videoQualityPreference } = useSessionGate();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          data-panel="queue"
          variant="ghost"
          className="-ml-2 h-7 px-2 text-meta font-semibold text-muted-foreground"
        >
          Up next
        </Button>
      </PopoverTrigger>
      {open && (
        <PopoverContent
          {...toolPanel(trigger.current)}
          aria-label="Up next"
          className="flex max-h-[min(40rem,calc(var(--radix-popover-content-available-height)-1rem))] w-[min(28rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden px-3 pt-1 pb-3"
        >
          <QueuePanel
            state={state}
            credentials={credentials}
            connected={connected}
            available={playbackCapabilities(state, connected).available}
            nativeHost={nativeHost}
            defaultQuality={videoQualityPreference.quality}
            run={run}
            current={false}
            onClose={() => setOpen(false)}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}
