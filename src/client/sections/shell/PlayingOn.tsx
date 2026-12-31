import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Laptop, Pause, Play, Smartphone, Speaker, Tablet, TvIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { TRY_AGAIN } from "@/copy";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { deviceKind, isTouch } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { useSessionGate } from "@/session/session-context";
import { hear, onBlocked } from "@/session/tap-to-hear";
import { receiverStatus } from "@/session/where-it-plays";
import type { PlaybackSummary } from "../../../shared/protocol";
import { Artwork, useLeave, usePlayHereToo, useShownItem, WelcomeStage } from "./WelcomeStage";
import { useShell } from "./shell-context";

// Core knows of the others only whether one is a TV.
const ownIcons = { phone: Smartphone, tablet: Tablet, computer: Laptop, TV: TvIcon };

/** One press later: what plays, where, and how loud on each. */
export function PlayingOn({
  state,
  playback,
}: {
  state: ClientSessionState;
  playback: PlaybackSummary;
}) {
  const { connected, run } = useSessionGate();
  const { openPlayer } = useShell();
  const leave = useLeave();
  const playHereToo = usePlayHereToo();
  const { title, artwork, from } = useShownItem(playback);
  const [isBlocked, setIsBlocked] = useState(false);
  useEffect(() => onBlocked(setIsBlocked), []);
  const isPaused = playback.status === "paused";
  const own = playback.outputs.find((output) => output.deviceId === deviceId())!;
  const count = playback.outputs.filter((output) => !output.error).length;
  const place = count === 1 ? `this ${deviceKind()}` : count === 2 ? "both" : `all ${count}`;
  const devices = playback.outputs
    .toSorted((a, b) => Number(b === own) - Number(a === own))
    .flatMap((output) => {
      const device = state.devices?.find((item) => item.id === output.deviceId);
      return device ? [{ device, output }] : [];
    });
  const tryAgain = useMutation({
    mutationFn: async () => {
      // Alone it has nothing to come back to, so the item starts again.
      if (playback.outputs.length === 1 && playback.id === state.playback && state.currentEntryId)
        return void (await run({ type: "play", entryId: state.currentEntryId }));
      if (!(await run({ type: "leave", playbackId: playback.id }))) return;
      if (playback.outputs.length > 1) await playHereToo(playback);
    },
  });
  const isInSync = playback.delivery === "scheduled" && count > 1 && !isPaused;
  const words = own.error ? (
    own.error
  ) : isBlocked ? (
    "Sound is waiting for a tap."
  ) : own.state === "joining" ? (
    `Starting on this ${deviceKind()}…`
  ) : isInSync ? (
    <>
      In sync.
      {deviceKind() === "phone" &&
        ` Take this phone to another room and ${own.picture && !playback.audioOnly ? "it" : "the music"} comes along.`}
    </>
  ) : undefined;
  const names = (
    <span className="grid min-w-0 text-left">
      <span className="line-clamp-3 text-title font-semibold [overflow-wrap:anywhere]">
        {title}
      </span>
      {from && <span className="truncate text-meta text-muted-foreground">{from}</span>}
    </span>
  );
  return (
    <WelcomeStage
      playback={playback}
      small
      title={
        own.error
          ? `Can't play on this ${deviceKind()}`
          : `${isPaused ? "Paused" : "Playing"} on ${place}`
      }
      description={words && <p role="status">{words}</p>}
    >
      <div className="grid gap-6">
        <div className="flex items-center gap-4">
          <Artwork {...artwork} className="max-w-28 rounded-md [--art-height:4rem] lg:hidden" />
          <div className="min-w-0 flex-1">
            {own.picture && !playback.audioOnly ? (
              <Button
                variant="link"
                className="h-auto w-full justify-start p-0 whitespace-normal text-foreground"
                aria-label={`Open player: ${title}`}
                onClick={() => openPlayer()}
              >
                {names}
              </Button>
            ) : (
              names
            )}
          </div>
          {playback.mode !== "live" && (
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={isPaused ? "Play" : "Pause"}
              title={isPaused ? "Play" : "Pause"}
              disabled={!connected || !["playing", "paused"].includes(playback.status)}
              onClick={() =>
                void run({ type: "pause", playbackId: playback.id, paused: !isPaused })
              }
            >
              {isPaused ? (
                <Play aria-hidden="true" className="fill-current" />
              ) : (
                <Pause aria-hidden="true" className="fill-current" />
              )}
            </Button>
          )}
        </div>
        <ul className="grid gap-3">
          {devices.map(({ device, output }) => {
            const isOwn = output === own;
            const Icon = isOwn ? ownIcons[deviceKind()] : device.tv ? TvIcon : Speaker;
            const status = isOwn ? "" : receiverStatus(output);
            return (
              <li
                key={device.id}
                data-nav-row
                aria-label={isOwn ? `This ${deviceKind()}` : device.name}
                className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3"
              >
                <Icon aria-hidden="true" className="size-5" />
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-body">
                  <span className="[overflow-wrap:anywhere]">
                    {isOwn ? `This ${deviceKind()}` : device.name}
                  </span>
                  {status && (
                    <span
                      className={cn(
                        "text-meta",
                        output.error ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {status}
                    </span>
                  )}
                </span>
                {/* Live keeps each listener to its own level. */}
                {output.sound && (isOwn || (device.sharing?.audio && playback.mode !== "live")) && (
                  <PlaybackVolume
                    state={state}
                    connected={connected}
                    run={run}
                    targetDeviceId={device.id}
                    className="col-start-2 -ml-2.5"
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <div className="grid gap-3 max-lg:mt-auto lg:justify-items-start">
        {isBlocked && !own.error && (
          <Button size="lg" onClick={hear}>
            Tap to hear
          </Button>
        )}
        {own.error && (
          <Button
            size="lg"
            variant="outline"
            disabled={!connected || tryAgain.isPending}
            onClick={() => tryAgain.mutate()}
          >
            {TRY_AGAIN}
          </Button>
        )}
        <Button
          autoFocus={!isTouch()}
          size="lg"
          variant={isBlocked ? "outline" : "default"}
          data-page-first
          data-back
          onClick={leave}
        >
          Find something else to play
        </Button>
      </div>
    </WelcomeStage>
  );
}
