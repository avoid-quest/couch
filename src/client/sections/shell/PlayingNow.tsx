import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Pause, Play } from "lucide-react";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@avoid.quest/ui";
import { ButtonLink } from "@/components/ButtonLink";
import { MediaArtwork } from "@/components/MediaArtwork";
import { shareSign } from "@/components/share-sign";
import { MediaList, MediaRow } from "@/components/MediaRow";
import type { MenuAction } from "@/components/RowMenu";
import { ShelfHeading } from "@/components/Shelf";
import { placeText } from "@/components/place";
import { cn } from "@/lib/utils";
import { mediaCaption, metaLine } from "@/media-caption";
import { useLiveSourceHits } from "@/sections/find/useLiveSourceHits";
import { joinHere } from "@/sections/share/share";
import { deviceId } from "@/session/device-id";
import { playingElsewhere } from "@/session/playing-now";
import { thisDevice } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { heldOutOf, liveTitle, type LiveSource } from "../../../shared/live-input";
import type { PlaybackSummary } from "../../../shared/protocol";
import { usePlayHereToo } from "./play-here-too";
import { useShell } from "./shell-context";

const useElsewhere = () => {
  const { state } = useSessionGate();
  return useMemo(() => playingElsewhere(state, deviceId()), [state]);
};
/** A share by its name, and whose it is on every other device. */
const useShare = () => {
  const { state } = useSessionGate();
  return (source: LiveSource) => ({
    title: liveTitle(source),
    by:
      source.deviceId === deviceId()
        ? ""
        : (state?.devices?.find((device) => device.id === source.deviceId)?.name ?? ""),
  });
};
/** An episode by its series, and which one it is. */
const captionOf = ({ title, series }: PlaybackSummary) =>
  mediaCaption({ title: title ?? "", subtitle: series });
// A title is cut after a line, or a long one would push everything else aside on a phone.
const row = "border-b-0 py-1 [&_[data-play]]:px-1 [&_[data-play]>span]:line-clamp-1";

/**
 * What else plays in the house and what somebody shares, on Home, and under the mixer where no header has it. What this window controls is in the bar, so it isn't
 * said here; a press on one takes control of it, and the bar shows that one.
 */
export function PlayingNow({ titled = true }: { titled?: boolean }) {
  const { playbacks, shares } = useElsewhere();
  // Everything one can do with a share is among its verbs in Search.
  const hits = useLiveSourceHits("");
  const verbs = (source?: LiveSource) =>
    (source && hits.find((hit) => hit.id === `live:${source.id}`)?.actions) ?? [];
  if (!playbacks.length && !shares.length) return null;
  return (
    <section data-playing-now aria-label="Playing now" className="grid min-w-0 gap-1">
      {titled && <ShelfHeading title="Playing now" />}
      <MediaList
        aria-label="Playing now"
        className={cn("grid gap-x-section border-t-0", titled && "lg:grid-cols-2 tv:grid-cols-2")}
      >
        {playbacks.map(({ playback, source }) => (
          <PlaybackRow
            key={playback.id}
            isNarrow={!titled}
            playback={playback}
            source={source}
            menu={verbs(source)}
          />
        ))}
        {shares.map((source) => (
          <ShareRow key={source.id} source={source} menu={verbs(source)} />
        ))}
      </MediaList>
    </section>
  );
}

function PlaybackRow({
  playback,
  source,
  isNarrow,
  menu,
}: {
  playback: PlaybackSummary;
  source?: LiveSource;
  /** In a panel, where the title needs the room as on a phone. */
  isNarrow: boolean;
  menu: MenuAction[];
}) {
  const { state, connected, run } = useSessionGate();
  const { selectPlayback } = useShell();
  const playHereToo = usePlayHereToo();
  const share = useShare();
  // A share by its short name, and whose it is under it with where it plays: its own title is both.
  const caption = captionOf(playback);
  const { title, by } = source ? share(source) : { title: caption.title, by: "" };
  const isLive = playback.mode === "live",
    isPaused = playback.status === "paused";
  const pause = {
    label: isPaused ? "Play" : "Pause",
    disabled: !connected || !["playing", "paused"].includes(playback.status),
    run: () => void run({ type: "pause", playbackId: playback.id, paused: !isPaused }),
  };
  // A channel in mpv plays only in its own window, and nobody receives their own share.
  const mayJoin =
    !isLive &&
    !playback.hostOnly &&
    !playback.outputs.some((output) => output.deviceId === deviceId()) &&
    !(source && heldOutOf(source) === deviceId());
  return (
    <MediaRow
      compact
      className={cn(
        row,
        !playback.audioOnly && (isNarrow ? "[--row-art:4.5rem]" : "max-sm:[--row-art:4.5rem]"),
      )}
      // What has a picture is a film's or a video's frame; its cover stands whole in it.
      shape={playback.audioOnly ? "square" : "video"}
      artFit="contain"
      art={
        <MediaArtwork
          thumbnail={playback.thumbnail}
          title={title}
          sign={source && shareSign(source)}
        />
      }
      title={title}
      meta={
        by
          ? `${by} on ${placeText(state, playback, thisDevice())}`
          : // A phone cuts the line, and where it plays is what one looks for.
            metaLine(placeText(state, playback), caption.lead)
      }
      primary={{
        label: "Control",
        disabled: !connected,
        onClick: () => void selectPlayback(playback.id),
      }}
      // A share has a menu already, so its Pause is there, and its name has the room on a phone.
      menu={
        menu.length && !isLive ? [pause, ...menu.filter((action) => action.label !== "Play")] : menu
      }
      actions={
        <>
          {!menu.length && !isLive && (
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={`${pause.label} ${title}`}
              title={pause.label}
              disabled={pause.disabled}
              onClick={pause.run}
            >
              {isPaused ? (
                <Play aria-hidden="true" className="fill-current" />
              ) : (
                <Pause aria-hidden="true" className="fill-current" />
              )}
            </Button>
          )}
          {mayJoin && (
            <Button
              variant="secondary"
              aria-label={`Play ${title} here too`}
              disabled={!connected}
              onClick={() => void playHereToo(playback)}
            >
              Play here too
            </Button>
          )}
        </>
      }
    />
  );
}

function ShareRow({ source, menu }: { source: LiveSource; menu: MenuAction[] }) {
  const { state, connected, run } = useSessionGate();
  const isLive = source.intent === "live";
  // The one who shares never receives it, so there the press asks where it plays.
  const verb = isLive ? "Join" : source.deviceId === deviceId() ? "Play on…" : "Play here";
  const { title, by } = useShare()(source);
  return (
    <MediaRow
      compact
      className={row}
      art={<MediaArtwork title={title} sign={shareSign(source)} />}
      title={title}
      meta={metaLine(isLive && "Live", source.metadata?.description, by)}
      menu={menu.filter((action) => !["Play", "Join"].includes(action.label))}
      actions={
        <Button
          variant={isLive ? "default" : "secondary"}
          aria-label={`${verb}: ${metaLine(title, by)}`}
          disabled={!connected}
          onClick={() =>
            void (isLive
              ? joinHere(run, state, source)
              : run({ type: "playLive", sourceId: source.id, deviceId: deviceId() }))
          }
        >
          {verb}
        </Button>
      }
    />
  );
}

const chip =
  "h-11 shrink-0 gap-2 px-2 text-(length:--text-meta) text-muted-foreground @min-[1400px]/header:min-w-0 @min-[1400px]/header:shrink";
// Names stand only in a header that has the room; in pixels, since a rem grows with the window.
const wide = "hidden @min-[1400px]/header:inline-flex",
  narrow = "@min-[1400px]/header:hidden";

/**
 * The same on every other page of a laptop or a TV, small, in the header: two by their devices' names where it is wide,
 * else one as its picture, and a press on the rest opens them all.
 */
export function PlayingNowButtons() {
  const { state, connected, localLiveSourceId } = useSessionGate();
  const { selectPlayback } = useShell();
  const { playbacks, shares } = useElsewhere();
  const nameOf = useShare();
  const all = [
    ...playbacks.map(({ playback, source }) => ({
      id: playback.id,
      title: source ? nameOf(source).title : captionOf(playback).title,
      thumbnail: playback.thumbnail,
      sign: source && shareSign(source),
      place: placeText(state, playback),
      isShare: false,
    })),
    ...shares.map((source) => {
      const { title, by } = nameOf(source);
      return {
        id: source.id,
        title,
        thumbnail: undefined,
        sign: shareSign(source),
        place: source.intent === "live" ? title : by || title,
        isShare: true,
      };
    }),
  ];
  if (!all.length) return null;
  // What this device shares needs the room, and its Stop must never leave the window.
  if (localLiveSourceId) return <Rest count={all.length} />;
  return (
    <div role="group" aria-label="Playing now" className="flex shrink-0 gap-1">
      {all.slice(0, 2).map((item, index) => {
        const className = cn(chip, index > 0 && wide);
        const face = (
          <>
            <MediaArtwork
              thumbnail={item.thumbnail}
              title={item.title}
              sign={item.sign}
              className="aspect-square h-7 w-auto shrink-0 rounded-sm"
            />
            <span className="hidden max-w-36 truncate @min-[1400px]/header:inline">
              {item.place}
            </span>
          </>
        );
        // A share is joined or played on Home, where its other verbs are.
        return item.isShare ? (
          <ButtonLink
            key={item.id}
            variant="ghost"
            className={className}
            aria-label={`Playing now: ${item.title}, ${item.place}`}
            title={item.title}
            render={<Link to="/" />}
          >
            {face}
          </ButtonLink>
        ) : (
          <Button
            key={item.id}
            variant="ghost"
            className={className}
            disabled={!connected}
            aria-label={`Control ${item.title}, ${item.place}`}
            title={item.title}
            onClick={() => void selectPlayback(item.id)}
          >
            {face}
          </Button>
        );
      })}
      {all.length > 1 && <Rest count={all.length - 1} className={narrow} />}
      {all.length > 2 && <Rest count={all.length - 2} className={wide} />}
    </div>
  );
}

/** What the header has no room for: a number that opens the whole list, until one of it is what this window controls. */
function Rest({ count, className }: { count: number; className?: string }) {
  const { state } = useSessionGate();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [state?.playback]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost" className={cn(chip, "tabular-nums", className)} />}
        aria-label={`Playing now: ${count} more`}
      >
        + {count}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Playing now"
        className="max-h-(--available-height) w-[min(26rem,calc(100vw-2rem))] gap-0 overflow-y-auto p-3"
      >
        <PlayingNow titled={false} />
      </PopoverContent>
    </Popover>
  );
}
