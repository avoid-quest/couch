import { useEffect, useMemo, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@avoid.quest/ui";
import { CoverFrame, MediaArtwork } from "@/components/MediaArtwork";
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
    <section data-playing-now aria-label="Playing now" className="min-w-0">
      {titled && <ShelfHeading title="Playing now" />}
      <MediaList
        aria-label="Playing now"
        className={cn(titled && "gap-x-7 lg:grid-cols-2 tv:grid-cols-2")}
      >
        {playbacks.map(({ playback, source }) => (
          <PlaybackRow key={playback.id} playback={playback} source={source} menu={verbs(source)} />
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
  menu,
}: {
  playback: PlaybackSummary;
  source?: LiveSource;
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
      art={
        <MediaArtwork
          thumbnail={playback.thumbnail}
          title={title}
          sign={source && shareSign(source)}
        />
      }
      cover={{ shape: "video", thumbnail: playback.thumbnail }}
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
              // A phone's line keeps the name: a press on it takes control, and the bar pauses.
              className="max-sm:hidden"
              size="icon"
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

/** What else plays in the house, in the header of every page but Home: one picture that opens the list. */
export function PlayingNowButton() {
  const { playbacks, shares } = useElsewhere();
  const { state } = useSessionGate();
  const [open, setOpen] = useState(false);
  // One of it became what this window controls.
  useEffect(() => setOpen(false), [state?.playback]);
  const count = playbacks.length + shares.length;
  if (!count) return null;
  const { playback, source = shares[0] } = playbacks[0] ?? {};
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost" className="shrink-0 px-2" />}
        aria-label={`Playing now: ${count}`}
        title="Playing now"
      >
        <CoverFrame
          shape="video"
          thumbnail={playback?.thumbnail}
          className="rounded-sm [--cover-h:1.75rem] [--cover-w:2.75rem]"
        >
          <MediaArtwork
            thumbnail={playback?.thumbnail}
            title={playback ? captionOf(playback).title : source ? liveTitle(source) : ""}
            sign={source && shareSign(source)}
          />
        </CoverFrame>
        {count > 1 && `+ ${count - 1}`}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Playing now"
        className="max-h-(--available-height) w-[min(27.5rem,calc(100vw-2rem))] gap-0 overflow-y-auto px-5 py-2.5"
      >
        <PlayingNow titled={false} />
      </PopoverContent>
    </Popover>
  );
}
