import { mediaCaption, metaLine } from "@/media-caption";
import { comesNext } from "@/sections/now/player-presentation";
import { usePlaybackClock } from "@/session/playback-clock";
import type { ClientSessionState } from "@/session/session";
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { SkipForward, Volume2, VolumeX } from "lucide-react";
import { Button, Popover, PopoverContent, PopoverTrigger, VolumeControl } from "@avoid.quest/ui";
import { MediaTime, PlayButton as VideoPlayButton, SeekBar } from "@avoid.quest/ui/video";
import { useMedia } from "@videojs/react";
import type { Action } from "../../shared/protocol";
import { isRadio } from "../../shared/radio";
import { heldOutOf } from "../../shared/live-input";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { moveVolume, type VolumeMove } from "@/session/move-volume";
import { isTvPresentation } from "@/session/presentation";
import { adjust, sliders } from "@/navigation";
import { formatEndTime } from "@/time-format";
import { useVolume } from "./RangeControl";
import { PlaybackThumbnail } from "./PlaybackThumbnail";
import { useDurationClock } from "./DurationBar";
import { toolPanel } from "./Pane";
import { CouchMedia } from "@/session/couch-media";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import { stopsHere } from "@/session/where-it-plays";
import { useWideDesktop } from "@/useDesktop";
import { StopButton } from "./StopButton";

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
};

/**
 * It loads, and one can pause and seek all the same: in a stall, after a seek, which a group's sound reports as loading
 * alone, and just before it starts, once its length is known. Core's session takes both meanwhile.
 */
export const stalls = (player: ClientSessionState["player"] | undefined) =>
  player?.status === "loading" && (player.buffering === true || player.seekable);

export function playbackCapabilities(state: ClientSessionState | null, connected: boolean) {
  const controls = playbackControls(state);
  const player = state?.player;
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  const available = connected && !!player && player.status !== "unavailable";
  const currentIndex = state?.queue.findIndex((entry) => entry.id === state.currentEntryId) ?? -1;
  const transportReady =
    available &&
    !!player?.playbackId &&
    (["playing", "paused"].includes(player.status) || stalls(player));
  // Everything with programme controls pauses, live media too: it resumes at the live edge (renderer.ts, mpv.ts,
  // scheduled-audio.ts).
  const pausable = controls.programme;
  return {
    available,
    active: !!player?.playbackId && ["loading", "playing", "paused"].includes(player.status),
    playing: player?.status === "playing" || stalls(player),
    // Stop clears whatever is current: loading or playing, paused, finished or failed.
    stoppable:
      controls.programme &&
      available &&
      !!current &&
      !!player &&
      ["loading", "playing", "paused", "ended", "error"].includes(player.status),
    audioReady: !state?.systemAudio || state.systemAudio.volume !== null,
    transportReady,
    nextReady:
      controls.programme &&
      controls.queue &&
      available &&
      !!player?.playbackId &&
      ["loading", "playing", "paused", "ended", "error"].includes(player.status),
    seekable: controls.seek && !!player?.seekable,
    pausable,
    canTogglePaused:
      !!current &&
      (player?.status === "ended" ? available && controls.programme : transportReady && pausable),
    programme: controls.programme,
    hasNext:
      currentIndex >= 0 &&
      (currentIndex < (state?.queue.length ?? 0) - 1 ||
        (!!state?.autoplay?.enabled &&
          (!!state.autoplay.upcoming.length || !!state.autoplay.pending))),
  };
}

/**
 * Secondary timing for what plays: "ends 21:42" in clock time; nothing for live media, without a length or once
 * it has ended. The duration clock keeps a paused item's end time moving.
 */
export function useEndTime(state: ClientSessionState | null | undefined) {
  const playbackClock = usePlaybackClock();
  useDurationClock();
  const current = state?.queue.find((entry) => entry.id === state.currentEntryId);
  if (
    !state ||
    !current ||
    (!["playing", "paused"].includes(state.player.status) && !stalls(state.player))
  )
    return undefined;
  if (current.endless || isRadio(current)) return undefined;
  const length = playbackClock.duration || current.duration || 0;
  return length
    ? `ends ${formatEndTime((length - playbackClock.position) / (state.player.speed || 1))}`
    : undefined;
}

/**
 * Where it is and the way to another second, only where that means something: media that seeks, or has a length to seek
 * through once loaded (the line stays, disabled, meanwhile). Live media that can't seek shows nothing. CouchPlayer's
 * media feeds it, and a drag sends one seek as it is let go.
 */
export function PlaybackTimeline({
  state,
  connected,
  picture,
  ...shown
}: Omit<Props, "run"> & {
  /** How large the picture of the second pointed at is. */
  picture?: string;
} & Pick<ComponentProps<typeof SeekBar>, "times" | "timesClassName" | "tellsSeeks" | "className">) {
  const playbackClock = usePlaybackClock();
  const media = useMedia();
  const { playbackId } = state.player;
  const current = state.queue.find((entry) => entry.id === state.currentEntryId);
  const { seekable, transportReady } = playbackCapabilities(state, connected);
  if (!current || !playbackControls(state).seek) return null;
  const live = current.endless || isRadio(current);
  const canSeek = seekable && !!playbackClock.duration;
  if (!canSeek && (live || !current.duration)) return null;
  const { times, timesClassName, className } = shown;
  const isOpen = live && !!times;
  const bar = (
    <SeekBar
      {...shown}
      times={isOpen ? undefined : times}
      className={isOpen ? "min-w-0" : className}
      label="Playback position"
      disabled={!transportReady || !canSeek}
      preview={(second) =>
        playbackId && (
          <PlaybackThumbnail playbackId={playbackId} second={second} className={picture} />
        )
      }
      onKeyDownCapture={(event) => {
        if (/^Arrow(Left|Right)$/.test(event.key) && media instanceof CouchMedia) media.seekKey();
        // Down leaves the timeline for Play/Pause, as on a TV remote, rather than seeking back.
        if (event.key !== "ArrowDown" || event.altKey || event.ctrlKey || event.metaKey) return;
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
      <span className={cn("shrink-0 text-muted-foreground tabular-nums", timesClassName)}>
        <MediaTime type="current" />
      </span>
      {bar}
    </div>
  ) : (
    bar
  );
}

/** Where it is and how long it is, "22:52 / 1:02:44", beside Pause; of what has no end, only where it is. */
export function PlayerClock({
  state,
  connected,
  className,
}: Omit<Props, "run"> & { className?: string }) {
  const playbackClock = usePlaybackClock();
  const current = state.queue.find((entry) => entry.id === state.currentEntryId);
  const length = playbackClock.duration || current?.duration || 0;
  if (!current || !length || !playbackControls(state).seek) return null;
  const live = current.endless || isRadio(current);
  if (live && !playbackCapabilities(state, connected).seekable) return null;
  return (
    <span className={cn("text-sm whitespace-nowrap text-muted-foreground tabular-nums", className)}>
      <MediaTime type="current" className="text-foreground" />
      {!live && (
        <>
          {" / "}
          <MediaTime type="duration" />
        </>
      )}
    </span>
  );
}

/**
 * Play, Pause, Replay once it has ended, Try again after an error: one button in its place for every kind of media. With
 * `pageFirst`, a page change's first key lands on it, never on Stop beside it. CouchMedia sends each to Core.
 */
export function PlayButton({
  state,
  connected,
  pageFirst = false,
  iconClassName = "size-5",
}: Omit<Props, "run"> & { pageFirst?: boolean; iconClassName?: string }) {
  const { player } = state;
  const { available, transportReady, pausable, programme } = playbackCapabilities(state, connected);
  // A Live has its own bar and page (sections/live).
  if (livePlayback(state)) return null;
  const isCurrent = state.queue.some((entry) => entry.id === state.currentEntryId);
  const hasEnded = player.status === "ended" && isCurrent;
  const hasFailed =
    isCurrent &&
    (player.status === "error" ||
      (player.status === "loading" && state.radioRetry?.retryAt != null));
  const enabled =
    hasEnded || hasFailed ? available && programme && !player.lasting : transportReady && pausable;
  return (
    <VideoPlayButton
      className="text-foreground"
      iconClassName={iconClassName}
      data-page-first={(pageFirst && enabled) || undefined}
      data-play-button
      disabled={!enabled}
      // An error that trying again won't pass (DRM, region, offline) offers no Try again: the place stays, a disabled Play.
      canRetry={hasFailed && !player.lasting}
    />
  );
}

/** Stop, beside Pause. `asksHere` lets it ask whether only this device stops; a Remote stops what its TV plays. */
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
    // Its question is about what plays now: with something else in view it closes.
    <StopButton
      key={state.playback}
      here={asksHere ? stopsHere(state, deviceId()) : null}
      run={run}
      className={cn("text-foreground", className)}
      disabled={!stoppable}
    />
  );
}

/** Both in a row of their own: Remote's and the mixer's, which covers a phone's bar. */
export function PlaybackTransport({ asksHere, ...props }: Props & { asksHere?: boolean }) {
  return (
    <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Playback controls">
      <PlayButton {...props} />
      <StopPlayback {...props} asksHere={asksHere} />
    </div>
  );
}

/** Goes to what comes next, which its name says; there is none while nothing does. */
export function NextButton({ state, connected, run, className }: Props & { className?: string }) {
  const { nextReady, hasNext } = playbackCapabilities(state, connected);
  const playbackId = state.player.playbackId;
  // After the last one there is none any more, and the keys that pressed it go on beside it, never to the page.
  const row = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (hasNext || !row.current) return;
    row.current
      .querySelector<HTMLElement>('[data-panel="queue"]:not(:disabled), [aria-label^="Devices"]')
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
      className={cn("text-foreground", className)}
      onFocus={({ currentTarget }) => {
        row.current = currentTarget.closest('[data-slot="player-controls-choices"]');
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

/**
 * Whether the controlled Devices are muted: every one in the controlled Playback's sound, else the controlled Device.
 * Like Core's Volume, it reads only the sound this device may control while there is any, since that is what Mute moves.
 */
export function muted(state: ClientSessionState | null | undefined) {
  if (livePlayback(state))
    return state?.devices?.find((device) => device.id === deviceId())?.muted ?? false;
  const sounding = new Set(
    state?.outputs?.filter((output) => output.sound).map((output) => output.deviceId),
  );
  if (!sounding.size) sounding.add(state?.controlling ?? deviceId());
  const devices = state?.devices?.filter((device) => sounding.has(device.id)) ?? [],
    moved = devices.filter((device) => device.id === deviceId() || device.sharing?.audio === true);
  const read = moved.length ? moved : devices;
  return read.length > 0 && read.every((device) => device.muted);
}

/** The controlled Devices' volume: the loudest one this device may control, as Core reports it; moving it scales those. */
export function PlaybackVolume({
  state,
  connected,
  run,
  showValue = true,
  targetDeviceId,
  ...place
}: Props & {
  showValue?: boolean;
  targetDeviceId?: string;
} & Pick<ComponentProps<typeof Loudness>, "slider" | "className">) {
  const { available, audioReady } = playbackCapabilities(state, connected);
  const target = targetDeviceId ?? (livePlayback(state) ? deviceId() : undefined);
  const on = target ? { deviceId: target } : {};
  const device = state.devices?.find((item) => item.id === target);
  const isMuted = device?.muted ?? muted(state);
  const ready = target ? connected && !!device?.online : available && audioReady;
  const isUnknown = !target && state.systemAudio?.volume === null;
  return (
    <Loudness
      {...place}
      // Another playback's volume is another one.
      key={target ?? state.playback}
      label={livePlayback(state) && !targetDeviceId ? "Your volume" : "Volume"}
      value={device?.volume ?? state.player.volume}
      shows={showValue && (isUnknown ? "—" : "value")}
      isMuted={isMuted}
      disabled={!ready}
      playback={target ? undefined : state.playback}
      onMutedChange={(muted) => void run({ type: "mute", muted, ...on })}
      begin={() =>
        moveVolume(run, {
          deviceId: target,
          isMuted,
          last: (volume) => ({ type: "volume", volume, ...on }),
        })
      }
    />
  );
}

/** Mute and the slider beside it. */
function Loudness({
  label,
  value,
  shows,
  isMuted,
  disabled,
  playback,
  onMutedChange,
  begin,
  slider = "always",
  className,
}: {
  label: string;
  value: number;
  /** Its number reads like each device fader's, with no "%". */
  shows: false | "value" | "—";
  isMuted: boolean;
  disabled: boolean;
  playback?: string | null;
  onMutedChange: (isMuted: boolean) => void;
  begin: () => VolumeMove;
  className?: string;
} & Pick<ComponentProps<typeof VolumeControl>, "slider">) {
  // A remote's press moves it 2, fine enough for a level between quiet and loud.
  const step = isTvPresentation() ? 2 : 1;
  const volume = useVolume({ value, disabled, playback, step, begin });
  return (
    <div
      {...volume.keys}
      data-volume
      role="group"
      aria-label={label}
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <VolumeControl
        className={cn(slider === "always" && "flex-1 gap-2")}
        slider={slider}
        volume={volume.shown / 100}
        isMuted={isMuted && !volume.isDraft}
        disabled={disabled}
        // Turned up it is heard again: the move says that itself, once.
        onMutedChange={(muted) => {
          if (!volume.isMoving()) onMutedChange(muted);
        }}
        onVolumeChange={(next) => volume.change(next * 100)}
        onVolumeCommit={(next) => volume.commit(next * 100)}
        onVolumeCancel={volume.cancel}
      />
      {shows && (
        <span className="w-[3ch] shrink-0 text-right tabular-nums">
          {shows === "value" ? volume.shown : shows}
        </span>
      )}
    </div>
  );
}

/**
 * The band's and the now-playing bar's volume, beside their other tools where a desktop has room. Elsewhere it stands in
 * the mixer; who listens to a Live has none, so there a speaker opens it.
 */
export function ToolVolume({ state, connected, run }: Props) {
  const isWide = useWideDesktop() && !isTvPresentation();
  const sourceId = state.playbacks?.find(
    (playback) => playback.id === state.playback,
  )?.liveSourceId;
  if (
    state.liveSources?.some(
      (source) =>
        source.id === sourceId && source.intent === "live" && heldOutOf(source) === deviceId(),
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

/** A speaker that opens the slider and Mute in a Popover. */
function VolumeButton({ state, connected, run }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Controlled, so it places itself as it opens (toolPanel).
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
        {muted(state) ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
      </PopoverTrigger>
      {open && (
        <PopoverContent
          ref={panel}
          {...toolPanel(trigger.current)}
          aria-label="Volume controls"
          className="p-3"
          // A remote opens Volume on its level, the slider already taking Left and Right, rather than on Mute.
          initialFocus={() => {
            const slider = tv ? panel.current?.querySelector<HTMLElement>(sliders) : null;
            if (slider) adjust(slider);
            return slider ?? true;
          }}
        >
          <PlaybackVolume state={state} connected={connected} run={run} />
        </PopoverContent>
      )}
    </Popover>
  );
}
