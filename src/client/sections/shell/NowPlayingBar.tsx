import { useState } from "react";
import { PlayerControl } from "@avoid.quest/ui";
import { entryShape } from "@/art-shape";
import { CoverFrame, MediaArtwork } from "@/components/MediaArtwork";
import { MediaContext } from "@/components/MediaContext";
import { PlaybackGear } from "@/components/PlaybackGear";
import {
  NextButton,
  PlaybackTimeline,
  PlayButton,
  StopPlayback,
  ToolVolume,
} from "@/components/PlaybackTransport";
import { shownPlace } from "@/components/place";
import { cn } from "@/lib/utils";
import { playbackStatus, statusLine } from "@/playback-status";
import { LiveBar } from "@/sections/live/LiveBar";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { UpNextTool } from "@/sections/now/UpNextTool";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { deviceId } from "@/session/device-id";
import { livePlayback } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../../shared/protocol";
import { BarFrame, barPicture } from "./BarFrame";
import type { Shown } from "./NoticeLine";

/** While nothing plays, where Play goes stands alone, where the bar has its devices button. */
export function PlaceBar({
  state,
  connected,
  run,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
}) {
  return (
    <div className="pointer-events-none flex justify-end">
      <div className="glass pointer-events-auto">
        <DevicesButton state={state} connected={connected} run={run} />
      </div>
    </div>
  );
}

/** What plays, on every page but its own: its picture and title open the player, and its upper edge is the time. */
export function NowPlayingBar({
  news,
  state,
  connected,
  run,
  onOpen,
}: {
  /** What Couch says now. */
  news?: Shown;
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  onOpen: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [queue, setQueue] = useState(false);
  const { title, episode, byline, artwork, station } = useWhatPlays();
  const isHere = state.outputs?.length === 1 && state.outputs[0]?.deviceId === deviceId();
  const current = state.queue.find((entry) => entry.id === state.currentEntryId);
  if (!current) return null;
  const props = { state, connected, run };
  if (livePlayback(state)) return <LiveBar {...props} news={news} onOpen={onOpen} />;
  // The player's words, less the title shown right above them and the plain states the transport already shows.
  // The status line says where it reconnects.
  const status = statusLine(playbackStatus(state, connected));
  return (
    <BarFrame
      news={news}
      onOpen={onOpen}
      title={title ?? ""}
      picture={
        <CoverFrame
          shape={entryShape(current)}
          thumbnail={artwork.thumbnail}
          images={artwork.images}
          className={barPicture}
        >
          <MediaArtwork {...artwork} />
        </CoverFrame>
      }
      // On a phone the devices button is only a sign, so the line says where it plays, or what is wrong.
      subtitle={
        <span className="flex min-w-0 items-center gap-x-2">
          <span className={cn("shrink-0 truncate", isHere && "sm:hidden", status && "hidden")}>
            {shownPlace(state).name}
          </span>
          <span className="contents max-sm:hidden">
            {byline && <span className="truncate">{byline}</span>}
            {episode ? (
              <span className="truncate">{episode}</span>
            ) : (
              <MediaContext
                creator={current.creator}
                collection={current.collection}
                radio={station}
                className="min-w-0 shrink flex-nowrap overflow-x-clip text-meta [&_a]:-my-1 [&_a]:block [&_a]:min-h-0 [&_a]:truncate [&_a]:py-1"
              />
            )}
          </span>
          <span role="status" className="min-w-0 truncate empty:hidden" title={status}>
            {status}
          </span>
        </span>
      }
      line={<PlaybackTimeline state={state} connected={connected} />}
      // A phone keeps what one reaches for: what plays, where, and Pause. The rest is on the player, a press on the title away.
      choices={
        <>
          <ToolVolume {...props} />
          <NextButton {...props} />
          <UpNextTool {...props} open={queue} onOpenChange={setQueue} />
          <PlayerControl onPhone={1}>
            <DevicesButton {...props} />
          </PlayerControl>
          <PlaybackGear
            {...props}
            open={menu}
            onOpenChange={setMenu}
            detailsFocus={() => '[data-now-playing] button[aria-label="Options"]'}
          />
        </>
      }
    >
      <PlayerControl onPhone={2}>
        <PlayButton state={state} connected={connected} iconClassName="size-8" />
      </PlayerControl>
      <StopPlayback {...props} />
    </BarFrame>
  );
}
