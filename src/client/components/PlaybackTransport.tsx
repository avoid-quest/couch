import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@avoid.quest/ui";
import {
  MediaTime,
  PlayButton as VideoPlayButton,
  SeekBar,
  useVideoPlayer,
  VideoPlayer,
  VolumeControl,
} from "@avoid.quest/ui/video";
import { useMedia } from "@videojs/react";
import { Predicate } from "effect";
import { SkipForward, Volume2, VolumeX } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";
import { mediaCaption, metaLine } from "@/media-caption";
import { adjust, sliders } from "@/navigation";
import { useOnce } from "@/once";
import { comesNext, isEndless } from "@/sections/now/player-presentation";
import {
  CouchMedia,
  onlyVolume,
  type CouchMediaSource,
} from "@/session/couch-media";
import { deviceId } from "@/session/device-id";
import { usePlaybackClock } from "@/session/playback-clock";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { stopsHere } from "@/session/where-it-plays";
import { formatEndTime } from "@/time-format";
import { useWideDesktop } from "@/useRoom";

import { heldOutOf } from "../../shared/live-input";
import type { Action } from "../../shared/protocol";
import { useDurationClock } from "./DurationBar";
import { toolPanel } from "./Pane";
import { PlaybackThumbnail } from "./PlaybackThumbnail";
import { StopButton } from "./StopButton";

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
};

export const stalls = (player: ClientSessionState["player"] | undefined) =>
  player?.status === "loading" &&
  (player.buffering === true || player.seekable);

function isFollowed({ queue, currentEntryId, autoplay }: ClientSessionState) {
  const index = queue.findIndex((entry) => entry.id === currentEntryId);
  if (index < 0) return false;
  return (
    index < queue.length - 1 ||
    (!!autoplay?.enabled && (!!autoplay.upcoming.length || !!autoplay.pending))
  );
}

const started = ["loading", "playing", "paused"];
const kept = [...started, "ended", "error"];

// oxlint-disable-next-line complexity -- A plain list: each line says one thing that the player can do now.
export function playbackCapabilities(
  state: ClientSessionState | null,
  connected: boolean
) {
  const { programme, queue, seek } = playbackControls(state);
  const player = state?.player;
  const playbackId = player?.playbackId;
  const status = player?.status ?? "";
  const isStalled = stalls(player);
  const hasCurrent = !!state?.queue.some(
    (entry) => entry.id === state.currentEntryId
  );
  const available = connected && !!player && status !== "unavailable";
  const isKept = available && programme && kept.includes(status);
  const transportReady =
    available &&
    !!playbackId &&
    (["playing", "paused"].includes(status) || isStalled);
  return {
    available,
    active: !!playbackId && started.includes(status),
    playing: status === "playing" || isStalled,
    stoppable: isKept && hasCurrent,
    audioReady: !state?.systemAudio || state.systemAudio.volume !== null,
    transportReady,
    nextReady: isKept && queue && !!playbackId,
    seekable: seek && !!player?.seekable,
    pausable: programme,
    canTogglePaused:
      hasCurrent &&
      programme &&
      (status === "ended" ? available : transportReady),
    programme,
    hasNext: !!state && isFollowed(state),
  };
}

export function useEndTime(state: ClientSessionState | null | undefined) {
  const playbackClock = usePlaybackClock();
  useDurationClock();
  const current = state?.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  if (
    !state ||
    !current ||
    (!["playing", "paused"].includes(state.player.status) &&
      !stalls(state.player))
  )
    return undefined;
  if (isEndless(current)) return undefined;
  const length = playbackClock.duration || current.duration || 0;
  return length
    ? `ends ${formatEndTime((length - playbackClock.position) / (state.player.speed || 1))}`
    : undefined;
}

export function PlaybackTimeline({
  state,
  connected,
  picture,
  times,
  tellsSeeks,
  className,
}: Omit<Props, "run"> & {
  picture?: string;
} & Pick<
    ComponentProps<typeof SeekBar>,
    "times" | "tellsSeeks" | "className"
  >) {
  const playbackClock = usePlaybackClock();
  const media = useMedia();
  const { playbackId } = state.player;
  const current = state.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const { seekable, transportReady } = playbackCapabilities(state, connected);
  if (!current || !playbackControls(state).seek) return null;
  const live = isEndless(current);
  const canSeek = seekable && !!playbackClock.duration;
  if (!canSeek && (live || !current.duration)) return null;
  const isOpen = live && !!times;
  const preview = (second: number) =>
    playbackId && (
      <PlaybackThumbnail
        playbackId={playbackId}
        second={second}
        // oxlint-disable-next-line shadcn/require-static-classes -- Who draws the line says how large its pictures are.
        className={picture}
      />
    );
  const bar = (
    <SeekBar
      tellsSeeks={tellsSeeks}
      times={isOpen ? undefined : times}
      // oxlint-disable-next-line shadcn/no-restyle -- The times are as large as the other words of the player.
      timesClassName="text-sm"
      className={isOpen ? "min-w-0" : className}
      label="Playback position"
      disabled={!transportReady || !canSeek}
      preview={preview}
      onKeyDownCapture={(event) => {
        if (
          /^Arrow(?:Left|Right)$/u.test(event.key) &&
          media instanceof CouchMedia
        )
          media.seekKey();
        if (
          event.key !== "ArrowDown" ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        const play = event.currentTarget
          .closest(".player-page")
          ?.querySelector<HTMLElement>("[data-play-button]:not(:disabled)");
        if (!play) return;
        event.preventDefault();
        event.stopPropagation();
        play.focus();
      }}
    />
  );
  return isOpen ? (
    <div className={cn("flex w-full items-center gap-3", className)}>
      <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
        <MediaTime type="current" />
      </span>
      {bar}
    </div>
  ) : (
    bar
  );
}

export function PlayerClock({
  state,
  connected,
  className,
}: Omit<Props, "run"> & { className?: string }) {
  const playbackClock = usePlaybackClock();
  const current = state.queue.find(
    (entry) => entry.id === state.currentEntryId
  );
  const length = playbackClock.duration || current?.duration || 0;
  if (!current || !length || !playbackControls(state).seek) return null;
  const live = isEndless(current);
  if (live && !playbackCapabilities(state, connected).seekable) return null;
  return (
    <span
      className={cn(
        "text-muted-foreground text-sm whitespace-nowrap tabular-nums",
        className
      )}
    >
      <span className="text-foreground">
        <MediaTime type="current" />
      </span>
      {!live && (
        <>
          {" / "}
          <MediaTime type="duration" />
        </>
      )}
    </span>
  );
}

export function PlayButton({
  state,
  connected,
  pageFirst = false,
  iconClassName = "size-5",
}: Omit<Props, "run"> & { pageFirst?: boolean; iconClassName?: string }) {
  const { player } = state;
  const { available, transportReady, pausable, programme } =
    playbackCapabilities(state, connected);
  if (livePlayback(state)) return null;
  const isCurrent = state.queue.some(
    (entry) => entry.id === state.currentEntryId
  );
  const hasEnded = player.status === "ended" && isCurrent;
  const hasFailed =
    isCurrent &&
    (player.status === "error" ||
      (player.status === "loading" &&
        Predicate.isNotNullish(state.radioRetry?.retryAt)));
  const enabled =
    hasEnded || hasFailed
      ? available && programme && !player.lasting
      : transportReady && pausable;
  return (
    <VideoPlayButton
      tone="strong"
      iconClassName={iconClassName}
      data-page-first={(pageFirst && enabled) || undefined}
      data-play-button
      disabled={!enabled}
      canRetry={hasFailed && !player.lasting}
    />
  );
}

export function StopPlayback({
  state,
  connected,
  run,
  asksHere = true,
  className,
}: Props & { asksHere?: boolean; className?: string }) {
  const { stoppable } = playbackCapabilities(state, connected);
  if (livePlayback(state)) return null;
  return (
    <StopButton
      key={state.playback}
      here={asksHere ? stopsHere(state, deviceId()) : null}
      run={run}
      className={className}
      disabled={!stoppable}
    />
  );
}

export function PlaybackTransport({
  asksHere,
  ...props
}: Props & { asksHere?: boolean }) {
  return (
    <fieldset
      className="flex min-w-auto shrink-0 items-center gap-0.5"
      aria-label="Playback controls"
    >
      <PlayButton {...props} />
      <StopPlayback {...props} asksHere={asksHere} />
    </fieldset>
  );
}

export function NextButton({
  state,
  connected,
  run,
  className,
}: Props & { className?: string }) {
  const { nextReady, hasNext } = playbackCapabilities(state, connected);
  const playbackId = state.player.playbackId;
  const row = useRef<Element | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A Next that goes with the focus on it gives the focus to its neighbour.
  useLayoutEffect(() => {
    if (hasNext || !row.current) return;
    row.current
      .querySelector<HTMLElement>(
        '[data-panel="queue"]:not(:disabled), [aria-label^="Devices"]'
      )
      ?.focus({ preventScroll: true });
    row.current = null;
  }, [hasNext]);
  if (!hasNext) return null;
  const next = comesNext(state);
  const caption = next && mediaCaption(next);
  const title = caption && metaLine(caption.title, caption.lead);
  return (
    <Button
      variant="ghost"
      size="icon"
      tone="strong"
      className={className}
      onFocus={({ currentTarget }) => {
        row.current = currentTarget.closest(
          '[data-slot="player-controls-choices"]'
        );
      }}
      onBlur={() => void (row.current = null)}
      aria-label="Next"
      title={title ? `Next: ${title}` : "Next"}
      disabled={!nextReady}
      onClick={() => {
        if (playbackId) void run({ type: "next", playbackId });
      }}
    >
      <SkipForward aria-hidden="true" className="fill-current" />
    </Button>
  );
}

export function muted(state: ClientSessionState | null | undefined) {
  if (livePlayback(state))
    return (
      state?.devices?.find((device) => device.id === deviceId())?.muted ?? false
    );
  const sounding = new Set(
    state?.outputs
      ?.filter((output) => output.sound)
      .map((output) => output.deviceId)
  );
  if (!sounding.size) sounding.add(state?.controlling ?? deviceId());
  const devices =
      state?.devices?.filter((device) => sounding.has(device.id)) ?? [],
    moved = devices.filter(
      (device) => device.id === deviceId() || device.sharing?.audio === true
    );
  const read = moved.length ? moved : devices;
  return read.length > 0 && read.every((device) => device.muted);
}

const VolumeValue = () =>
  Math.round(useVideoPlayer((player) => player.volume) * 100);

export function DevicePlayer({
  source,
  run,
  children,
}: Pick<Props, "run"> & { source: CouchMediaSource; children: ReactNode }) {
  const media = useOnce(() => new CouchMedia(source, run));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Video.js shows what Core says.
  useLayoutEffect(() => media.sync(source, run));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Video.js lets go of a device's player with its row.
  useEffect(() => () => media.dispose(), [media]);
  return <VideoPlayer media={media}>{children}</VideoPlayer>;
}

function canAdjust({ state, connected }: Omit<Props, "run">, target?: string) {
  if (target)
    return (
      connected && !!state.devices?.find((item) => item.id === target)?.online
    );
  const { available, audioReady } = playbackCapabilities(state, connected);
  return available && audioReady;
}

export function PlaybackVolume({
  state,
  connected,
  run,
  showValue = true,
  targetDeviceId,
  slider = "always",
  className,
}: Props & {
  showValue?: boolean;
  targetDeviceId?: string;
  className?: string;
} & Pick<ComponentProps<typeof VolumeControl>, "slider">) {
  const isLive = livePlayback(state);
  const target = targetDeviceId ?? (isLive ? deviceId() : undefined);
  const device = state.devices?.find((item) => item.id === target);
  const isUnknown = !target && state.systemAudio?.volume === null;
  const volume = (
    <fieldset
      data-volume
      aria-label={isLive && !targetDeviceId ? "Your volume" : "Volume"}
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <VolumeControl
        key={target ?? state.playback}
        // oxlint-disable-next-line shadcn/no-restyle -- The sign and the slider stand as close as in a line of the mixer.
        className={cn(slider === "always" && "flex-1 gap-2")}
        slider={slider}
        disabled={!canAdjust({ state, connected }, target)}
        step={isTvPresentation() ? 2 : 1}
      />
      {showValue && (
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Room for 100, so the slider keeps its length.
        <span className="w-[3ch] shrink-0 text-right tabular-nums">
          {isUnknown ? "—" : <VolumeValue />}
        </span>
      )}
    </fieldset>
  );
  if (!targetDeviceId) return volume;
  return (
    <DevicePlayer
      source={onlyVolume(
        targetDeviceId,
        device?.volume ?? state.player.volume,
        device?.muted ?? muted(state)
      )}
      run={run}
    >
      {volume}
    </DevicePlayer>
  );
}

function VolumeButton({ state, connected, run }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const tv = isTvPresentation();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        ref={trigger}
        render={<Button variant="ghost" size="icon" />}
        aria-label="Volume"
        title="Volume"
      >
        {muted(state) ? (
          <VolumeX aria-hidden="true" />
        ) : (
          <Volume2 aria-hidden="true" />
        )}
      </PopoverTrigger>
      {open && (
        <PopoverContent
          ref={panel}
          // oxlint-disable-next-line react/refs -- The panel stands where its button is each time it is drawn.
          {...toolPanel(trigger.current)}
          aria-label="Volume controls"
          flush
          initialFocus={() => {
            const slider = tv
              ? panel.current?.querySelector<HTMLElement>(sliders)
              : null;
            if (slider) adjust(slider);
            return slider ?? true;
          }}
        >
          <div className="p-3">
            <PlaybackVolume state={state} connected={connected} run={run} />
          </div>
        </PopoverContent>
      )}
    </Popover>
  );
}

export function ToolVolume({ state, connected, run }: Props) {
  const isWide = useWideDesktop() && !isTvPresentation();
  const sourceId = state.playbacks?.find(
    (playback) => playback.id === state.playback
  )?.liveSourceId;
  if (
    state.liveSources?.some(
      (source) =>
        source.id === sourceId &&
        source.intent === "live" &&
        heldOutOf(source) === deviceId()
    )
  )
    return null;
  if (isWide)
    return (
      <PlaybackVolume
        state={state}
        connected={connected}
        run={run}
        slider="out"
        showValue={false}
      />
    );
  return livePlayback(state) ? (
    <VolumeButton state={state} connected={connected} run={run} />
  ) : null;
}
