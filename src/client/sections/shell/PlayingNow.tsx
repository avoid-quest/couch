import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { Pause, Play } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { ButtonLink } from "@/components/ButtonLink";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import type { MenuAction } from "@/components/RowMenu";
import { ShelfHeading } from "@/components/Shelf";
import { placeText } from "@/components/place";
import { cn } from "@/lib/utils";
import { metaLine } from "@/media-caption";
import { useLiveSourceHits } from "@/sections/find/useLiveSourceHits";
import { deviceId } from "@/session/device-id";
import { playingElsewhere } from "@/session/playing-now";
import { useSessionGate } from "@/session/session-context";
import { heldOutOf, liveTitle, type LiveSource } from "../../../shared/live-input";
import type { PlaybackSummary } from "../../../shared/protocol";
import { usePlayHereToo } from "./WelcomeStage";
import { useShell } from "./shell-context";

const useElsewhere = () => {
  const { state } = useSessionGate();
  return useMemo(() => playingElsewhere(state, deviceId()), [state]);
};
/** A share by what it is and whose: the name of a screen or a sound begins with its device's, "Studio laptop · Screen". */
const useShare = () => {
  const { state } = useSessionGate();
  return (source: LiveSource) => {
    const title = liveTitle(source);
    const by = state?.devices?.find((device) => device.id === source.deviceId)?.name ?? "";
    const own = by && title.startsWith(`${by} · `) ? title.slice(by.length + 3) : title;
    return { title: own, by };
  };
};
// A title is cut after a line, or a long one would push everything else aside on a phone.
const row = "border-b-0 py-1 [&_[data-play]]:px-1 [&_[data-play]>span]:line-clamp-1";

/**
 * What else plays in the house and what somebody shares, on Home. What this window controls is in the bar, so it isn't
 * said here; a press on one takes control of it, and the bar shows that one.
 */
export function PlayingNow() {
  const { playbacks, shares } = useElsewhere();
  // Everything one can do with a share is among its verbs in Search.
  const hits = useLiveSourceHits("");
  const verbs = (source?: LiveSource) =>
    (source && hits.find((hit) => hit.id === `live:${source.id}`)?.actions) ?? [];
  if (!playbacks.length && !shares.length) return null;
  return (
    <section data-playing-now aria-label="Playing now" className="grid min-w-0 gap-1">
      <ShelfHeading title="Playing now" />
      <MediaList
        aria-label="Playing now"
        className="grid gap-x-section border-t-0 lg:grid-cols-2 tv:grid-cols-2"
      >
        {playbacks.map(({ playback, source }) => (
          <PlaybackRow
            key={playback.id}
            playback={playback}
            isOwnShare={!!source && heldOutOf(source) === deviceId()}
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
  isOwnShare,
  menu,
}: {
  playback: PlaybackSummary;
  isOwnShare: boolean;
  menu: MenuAction[];
}) {
  const { state, connected } = useSessionGate();
  const { selectPlayback } = useShell();
  const title = playback.title ?? "";
  return (
    <MediaRow
      compact
      className={cn(row, !playback.audioOnly && "max-sm:[--row-art:4.5rem]")}
      // What has a picture is a film's or a video's frame; its cover stands whole in it.
      shape={playback.audioOnly ? "square" : "video"}
      artFit="contain"
      art={<MediaArtwork thumbnail={playback.thumbnail} title={title} />}
      title={title}
      meta={placeText(state, playback)}
      primary={{
        label: "Control",
        disabled: !connected,
        onClick: () => void selectPlayback(playback.id),
      }}
      menu={menu.filter((action) => action.label !== "Play")}
      actions={<PlaybackActions playback={playback} isOwnShare={isOwnShare} />}
    />
  );
}

/** Pause, and Play here too unless it plays here, for a Playback this window doesn't look at. */
function PlaybackActions({
  playback,
  isOwnShare,
}: {
  playback: PlaybackSummary;
  isOwnShare: boolean;
}) {
  const { connected, run } = useSessionGate();
  const playHereToo = usePlayHereToo();
  const title = playback.title ?? "";
  if (playback.mode === "live") return null;
  const isPaused = playback.status === "paused",
    isHere = playback.outputs.some((output) => output.deviceId === deviceId());
  const verb = isPaused ? "Play" : "Pause";
  return (
    <>
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label={`${verb} ${title}`}
        title={verb}
        disabled={!connected || !["playing", "paused"].includes(playback.status)}
        onClick={() => void run({ type: "pause", playbackId: playback.id, paused: !isPaused })}
      >
        {isPaused ? (
          <Play aria-hidden="true" className="fill-current" />
        ) : (
          <Pause aria-hidden="true" className="fill-current" />
        )}
      </Button>
      {/* A channel in mpv plays only in its own window, and nobody receives their own share. */}
      {!isHere && !isOwnShare && !playback.hostOnly && (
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
  );
}

function ShareRow({ source, menu }: { source: LiveSource; menu: MenuAction[] }) {
  const { connected, run } = useSessionGate();
  const isLive = source.intent === "live";
  // The one who shares never receives it, so there the press asks where it plays.
  const verb = isLive ? "Join" : source.deviceId === deviceId() ? "Play on…" : "Play here";
  const { title, by } = useShare()(source);
  return (
    <MediaRow
      compact
      className={row}
      art={<MediaArtwork title={title} />}
      title={title}
      meta={metaLine(isLive && "Live", source.metadata?.description, by)}
      menu={menu.filter((action) => !["Play", "Join"].includes(action.label))}
      actions={
        <Button
          variant={isLive ? "default" : "secondary"}
          aria-label={`${verb}: ${title}, ${by}`}
          disabled={!connected}
          onClick={() => void run({ type: "playLive", sourceId: source.id, deviceId: deviceId() })}
        >
          {verb}
        </Button>
      }
    />
  );
}

// The header keeps room for the search beside them; the rest is a press away, on Home.
const buttons = 2;
const chip = "h-11 min-w-0 gap-2 px-2 text-(length:--text-meta) text-muted-foreground";

/** The same on every other page of a laptop or a TV: a small button for each in the header. */
export function PlayingNowButtons() {
  const { state, connected } = useSessionGate();
  const { selectPlayback } = useShell();
  const { playbacks, shares } = useElsewhere();
  const nameOf = useShare();
  const all = [
    ...playbacks.map(({ playback }) => ({
      id: playback.id,
      title: playback.title ?? "",
      thumbnail: playback.thumbnail,
      place: placeText(state, playback),
      isShare: false,
    })),
    ...shares.map((source) => {
      const { title, by } = nameOf(source);
      return {
        id: source.id,
        title,
        thumbnail: undefined,
        place: source.intent === "live" ? title : by || title,
        isShare: true,
      };
    }),
  ];
  if (!all.length) return null;
  const more = all.length - buttons;
  return (
    <div role="group" aria-label="Playing now" className="flex min-w-0 gap-1">
      {all.slice(0, buttons).map((item) => {
        const face = (
          <>
            <MediaArtwork
              thumbnail={item.thumbnail}
              title={item.title}
              className="aspect-square h-7 w-auto shrink-0 rounded-sm"
            />
            <span className="max-w-36 truncate @max-[60rem]/header:hidden">{item.place}</span>
          </>
        );
        // A share is joined or played on Home, where its other verbs are.
        return item.isShare ? (
          <ButtonLink
            key={item.id}
            variant="ghost"
            className={chip}
            aria-label={`Playing now: ${item.title}`}
            title={item.title}
            render={<Link to="/" />}
          >
            {face}
          </ButtonLink>
        ) : (
          <Button
            key={item.id}
            variant="ghost"
            className={chip}
            disabled={!connected}
            aria-label={`Control ${item.title}, ${item.place}`}
            title={item.title}
            onClick={() => void selectPlayback(item.id)}
          >
            {face}
          </Button>
        );
      })}
      {more > 0 && (
        <ButtonLink
          variant="ghost"
          className={chip}
          aria-label={`Playing now: ${more} more`}
          render={<Link to="/" />}
        >
          {more} more
        </ButtonLink>
      )}
    </div>
  );
}
