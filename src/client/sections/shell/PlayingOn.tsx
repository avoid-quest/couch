import { Button } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { useEffect, useState } from "react";

import { DeviceIcon } from "@/components/DeviceIcon";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { TRY_AGAIN } from "@/copy";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { deviceKind, isTouch } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { useSessionGate } from "@/session/session-context";
import { hear, onBlocked } from "@/session/tap-to-hear";
import { receiverStatus } from "@/session/where-it-plays";

import type {
  DeviceSummary,
  Output,
  PlaybackSummary,
} from "../../../shared/protocol";
import { useShell } from "./shell-context";
import {
  Artwork,
  useLeave,
  usePlayHereToo,
  useShownItem,
  WelcomeStage,
} from "./WelcomeStage";

const isThis = (output: Output) => output.deviceId === deviceId();
const isSeen = (playback: PlaybackSummary, output: Output) =>
  output.picture && !playback.audioOnly;

function placeOf(count: number) {
  if (count === 1) return `this ${deviceKind()}`;
  return count === 2 ? "both" : `all ${count}`;
}

function wordsOf(
  own: Output,
  playback: PlaybackSummary,
  isBlocked: boolean,
  isInSync: boolean
) {
  if (own.error) return own.error;
  if (isBlocked) return "Sound is waiting for a tap.";
  if (own.state === "joining") return `Starting on this ${deviceKind()}…`;
  if (!isInSync) return undefined;
  const what = isSeen(playback, own) ? "it" : "the music";
  return deviceKind() === "phone"
    ? `In sync. Take this phone to another room and ${what} comes along.`
    : "In sync.";
}

function DeviceRow({
  device,
  output,
  hasVolume,
  state,
  connected,
  run,
}: {
  device: DeviceSummary;
  output: Output;
  hasVolume: boolean;
  state: ClientSessionState;
  connected: boolean;
  run: ReturnType<typeof useSessionGate>["run"];
}) {
  const isOwn = isThis(output);
  const name = isOwn ? `This ${deviceKind()}` : device.name;
  const status = isOwn ? "" : receiverStatus(output);
  return (
    <li
      data-nav-row
      aria-label={name}
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- Names and volumes start at the same place in every line.
      className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3"
    >
      <DeviceIcon device={device} className="size-5" />
      <span className="text-body flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="wrap-anywhere">{name}</span>
        {status && (
          <span
            className={cn(
              "text-meta",
              output.error ? "text-foreground" : "text-muted-foreground"
            )}
          >
            {status}
          </span>
        )}
      </span>
      {output.sound && hasVolume && (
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
}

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
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser says when it lets no sound out.
  useEffect(() => onBlocked(setIsBlocked), []);
  const isPaused = playback.status === "paused";
  const isLive = playback.mode === "live";
  const own = playback.outputs.find(isThis);
  const count = playback.outputs.filter((output) => !output.error).length;
  const devices = playback.outputs
    .toSorted((a, b) => Number(b === own) - Number(a === own))
    .flatMap((output) => {
      const device = state.devices?.find((item) => item.id === output.deviceId);
      return device ? [{ device, output }] : [];
    });
  const tryAgain = useMutation({
    mutationFn: async () => {
      if (
        playback.outputs.length === 1 &&
        playback.id === state.playback &&
        state.currentEntryId
      ) {
        await run({ type: "play", entryId: state.currentEntryId });
        return;
      }
      if (!(await run({ type: "leave", playbackId: playback.id }))) return;
      if (playback.outputs.length > 1) await playHereToo(playback);
    },
  });
  if (!own) return null;
  const isInSync = playback.delivery === "scheduled" && count > 1 && !isPaused;
  const words = wordsOf(own, playback, isBlocked, isInSync);
  const names = (
    <span className="grid min-w-0 text-left">
      <span className="text-body line-clamp-3 font-semibold wrap-anywhere">
        {title}
      </span>
      {from && (
        <span className="text-meta text-muted-foreground truncate">{from}</span>
      )}
    </span>
  );
  return (
    <WelcomeStage
      playback={playback}
      small
      title={
        own.error
          ? `Can't play on this ${deviceKind()}`
          : `${isPaused ? "Paused" : "Playing"} on ${placeOf(count)}`
      }
      description={words && <output className="block">{words}</output>}
    >
      <div className="grid gap-6">
        <div className="flex items-center gap-4">
          <Artwork
            {...artwork}
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- On a phone the cover stands beside the title, 4rem high.
            className="max-w-28 rounded-md [--art-height:4rem] lg:hidden"
          />
          <div className="grid min-w-0 flex-1">
            {isSeen(playback, own) ? (
              <Button
                variant="link"
                size="inline"
                tone="strong"
                className="justify-start"
                aria-label={`Open player: ${title}`}
                onClick={() => openPlayer()}
              >
                {names}
              </Button>
            ) : (
              names
            )}
          </div>
          {!isLive && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={isPaused ? "Play" : "Pause"}
              title={isPaused ? "Play" : "Pause"}
              disabled={
                !connected || !["playing", "paused"].includes(playback.status)
              }
              onClick={() =>
                void run({
                  type: "pause",
                  playbackId: playback.id,
                  paused: !isPaused,
                })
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
          {devices.map(({ device, output }) => (
            <DeviceRow
              key={device.id}
              device={device}
              output={output}
              hasVolume={
                output === own || (device.sharing?.audio === true && !isLive)
              }
              state={state}
              connected={connected}
              run={run}
            />
          ))}
        </ul>
      </div>
      <div className="grid gap-3 max-lg:mt-auto lg:justify-items-start">
        {isBlocked && !own.error && <Button onClick={hear}>Tap to hear</Button>}
        {own.error && (
          <Button
            variant="secondary"
            disabled={!connected || tryAgain.isPending}
            onClick={() => tryAgain.mutate()}
          >
            {TRY_AGAIN}
          </Button>
        )}
        <Button
          autoFocus={!isTouch()}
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
