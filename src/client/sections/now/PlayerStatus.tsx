import { Spinner } from "@avoid.quest/ui";
import { LoadingSign } from "@avoid.quest/ui/video";
import { Predicate } from "effect";

import { stalls } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { useNow } from "@/now";
import { playbackStatus } from "@/playback-status";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { playbackControls } from "@/session/playback-controls";

import { CantPlay } from "./CantPlay";
import { usePlaying } from "./usePlaying";

export function PlayerStatus() {
  const { state, connected, run, player, current, osd } = usePlaying();
  const retry =
    Predicate.isNotNullish(state?.radioRetry?.retryAt) &&
    player?.status === "loading"
      ? state.radioRetry
      : null;
  const now = useNow(retry?.retryAt ?? undefined);
  const status = playbackStatus(state, connected, now);
  const broken = player?.status === "error" || player?.status === "unavailable";
  const upcoming =
    state?.queue[
      state.queue.findIndex((entry) => entry.id === current?.id) + 1
    ];
  const canChange = playbackControls(state).programme;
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
      <LoadingSign
        data-player-status
        className="player-status"
        label={status.label}
      />
    );
  return (
    <div
      data-player-status
      className={osd ? "player-status" : "flex items-start gap-2 text-sm"}
    >
      {status.busy && (
        <Spinner
          className={osd ? "size-8" : "mt-0.5 shrink-0"}
          role="presentation"
          aria-hidden="true"
        />
      )}
      <div
        className={cn(
          "min-w-0",
          osd && status.busy && !status.detail && "sr-only"
        )}
      >
        <p role="status" className="font-medium">
          {status.label}
        </p>
        {status.detail && (
          <p
            aria-live={
              player?.status === "loading" && state?.radioRetry
                ? "off"
                : "polite"
            }
            className="text-muted-foreground max-w-prose break-words"
          >
            {status.detail}
          </p>
        )}
      </div>
    </div>
  );
}
