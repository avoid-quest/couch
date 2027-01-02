import { Spinner } from "@avoid.quest/ui";
import { LoadingSign } from "@avoid.quest/ui/video";

import { stalls } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { useNow } from "@/now";
import { playbackStatus } from "@/playback-status";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import { playbackControls } from "@/session/playback-controls";

import type { QueueEntry } from "../../../shared/protocol";
import { CantPlay } from "./CantPlay";
import { usePlaying } from "./usePlaying";

type Playing = ReturnType<typeof usePlaying>;
type Status = ReturnType<typeof playbackStatus>;

function Broken({
  playing: { state, connected, run, player, current, osd },
  why,
}: {
  playing: Playing;
  why: string;
}) {
  const canChange = playbackControls(state).programme;
  const play = (entry: QueueEntry) =>
    void run({ type: "play", entryId: entry.id });
  const queue = state?.queue ?? [];
  const next = queue[queue.findIndex((entry) => entry.id === current?.id) + 1];
  const isOver = player?.status !== "error" || player.lasting;
  return (
    <CantPlay
      why={why}
      osd={osd}
      disabled={!connected}
      onRetry={
        current && canChange && !isOver ? () => play(current) : undefined
      }
      next={canChange ? next : undefined}
      onNext={play}
    >
      {player?.status === "unavailable" && state?.playback && (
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
}

function Told({
  status: { busy, label, detail },
  osd,
  isCounting,
}: {
  status: Status;
  osd: boolean;
  isCounting: boolean;
}) {
  return (
    <div
      data-player-status
      className={osd ? "player-status" : "flex items-start gap-2 text-sm"}
    >
      {busy && (
        <Spinner
          className={osd ? "size-8" : "mt-0.5 shrink-0"}
          role="presentation"
          aria-hidden="true"
        />
      )}
      <div className={cn("min-w-0", osd && busy && !detail && "sr-only")}>
        <output className="block font-medium">{label}</output>
        {detail && (
          <p
            aria-live={isCounting ? "off" : "polite"}
            className="text-muted-foreground max-w-prose break-words"
          >
            {detail}
          </p>
        )}
      </div>
    </div>
  );
}

export function PlayerStatus() {
  const playing = usePlaying();
  const { state, connected, player, current, osd } = playing;
  const retry = player?.status === "loading" ? state?.radioRetry : undefined;
  const now = useNow(retry?.retryAt ?? undefined);
  const status = playbackStatus(state, connected, now);
  if (!current || !connected || status.quiet) return null;
  if (player?.status === "error" || player?.status === "unavailable")
    return <Broken playing={playing} why={status.detail} />;
  if (osd && stalls(player))
    return (
      <LoadingSign
        data-player-status
        className="player-status"
        label={status.label}
      />
    );
  return <Told status={status} osd={osd} isCounting={!!retry} />;
}
