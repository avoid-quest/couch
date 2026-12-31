import { useEffect, useState } from "react";
import { BufferingIndicator } from "@videojs/react";
import { Spinner } from "@avoid.quest/ui";
import { stalls } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { playbackStatus } from "@/playback-status";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { playbackControls } from "@/session/playback-controls";
import { CantPlay } from "./CantPlay";
import { usePlaying } from "./usePlaying";

// A key's sign stands in the middle for so long (PlayerSigns), and most stalls and seeks are over by then.
const stallShownAfter = 800;

/**
 * Over a picture the status is the picture's (a spinner centred on it, as YouTube's and Apple's HIG; a problem as a
 * short centred line with its one remedy); beside artwork it follows the title. Plain loading says nothing else.
 */
export function PlayerStatus() {
  const { state, connected, run, player, current, osd } = usePlaying();
  const [now, setNow] = useState(Date.now());
  const retry =
    state?.radioRetry?.retryAt != null && player?.status === "loading" ? state.radioRetry : null;
  useEffect(() => {
    if (!retry) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [retry?.retryAt]);
  const status = playbackStatus(state, connected, now);
  const broken = player?.status === "error" || player?.status === "unavailable";
  const upcoming = state?.queue[state.queue.findIndex((entry) => entry.id === current?.id) + 1];
  const canChange = playbackControls(state).programme;
  // The lost connection is said once, by Couch's line (NoticeLine).
  if (!current || !connected || status.quiet) return null;
  if (broken)
    return (
      <CantPlay
        why={status.detail}
        osd={osd}
        disabled={!connected}
        onRetry={
          player.status === "error" && !player.lasting && canChange
            ? () => void run({ type: "play", entryId: current.id })
            : undefined
        }
        next={canChange ? upcoming : undefined}
        onNext={(entry) => void run({ type: "play", entryId: entry.id })}
      >
        {player.status === "unavailable" && state?.playback && (
          <DevicesButton
            state={state}
            connected={connected}
            run={run}
            label="Choose device"
            className="pointer-events-auto"
          />
        )}
      </CantPlay>
    );
  if (osd && stalls(player))
    return (
      <BufferingIndicator
        delay={stallShownAfter}
        render={(props, { visible }) => (
          <div {...props} data-player-status className="player-status">
            {visible && <Spinner role="presentation" aria-hidden="true" className="size-8" />}
            <p role="status" className="sr-only">
              {visible && status.label}
            </p>
          </div>
        )}
      />
    );
  return (
    <div data-player-status className={osd ? "player-status" : "flex items-start gap-2 text-sm"}>
      {status.busy && (
        <Spinner
          className={osd ? "size-8" : "mt-0.5 shrink-0"}
          role="presentation"
          aria-hidden="true"
        />
      )}
      <div className={cn("min-w-0", osd && status.busy && !status.detail && "sr-only")}>
        <p role="status" className="font-medium">
          {status.label}
        </p>
        {status.detail && (
          <p
            aria-live={player?.status === "loading" && state?.radioRetry ? "off" : "polite"}
            className="max-w-prose break-words text-muted-foreground"
          >
            {status.detail}
          </p>
        )}
      </div>
    </div>
  );
}
