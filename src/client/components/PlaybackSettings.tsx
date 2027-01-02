import { Button, ButtonGroup } from "@avoid.quest/ui";
import {
  useAudioTrackOptions,
  useCaptionsOptions,
  usePlaybackRateOptions,
} from "@videojs/react";
import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ChoiceGroup } from "@/components/ChoiceGroup";
import { Problem } from "@/components/Problem";
import { chapterAt, chapterName } from "@/sections/now/player-presentation";
import type { ClientPlayerState, Credentials } from "@/session/session";
import { videoQualityOffers } from "@/video-quality";

import {
  playbackDefault,
  type PlaybackDefaultSetting,
} from "../../shared/playback-default";
import type {
  Action,
  PlaybackControls,
  PlaybackPreferences as Preferences,
  QueueEntry,
  VideoQualityLabels,
} from "../../shared/protocol";
import { supportsCurrentVideoQuality } from "../../shared/video-quality";
import type { WatchingProfile } from "../../shared/viewing";
import { SubtitleUpload } from "./SubtitleUpload";

export type PlaybackSettingsProps = {
  controls?: PlaybackControls;
  entry?: QueueEntry;
  player: ClientPlayerState;
  ready: boolean;
  connected: boolean;
  credentials: Credentials;
  preferences: Preferences;
  profile: WatchingProfile;
  videoQualities?: VideoQualityLabels | null;
  onCommand: (action: Action) => Promise<boolean>;
};

function Stepper({
  label,
  value,
  disabled,
  onStep,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onStep: (direction: -1 | 1) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <ButtonGroup aria-label={`${label} adjustment`}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${label} earlier`}
          disabled={disabled}
          onClick={() => onStep(-1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <span className="w-16 self-center text-center tabular-nums">
          {value}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${label} later`}
          disabled={disabled}
          onClick={() => onStep(1)}
        >
          <Plus aria-hidden="true" />
        </Button>
      </ButtonGroup>
    </div>
  );
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const seconds = (value: number) =>
  `${value > 0 ? "+" : ""}${value.toFixed(1)} s`;
export const speedLabel = (speed: number) => `${speed}×`;

export function usePlaybackCommands({
  entry,
  player,
  ready,
  credentials,
  preferences,
  profile,
  onCommand,
}: PlaybackSettingsProps) {
  const [pending, setPending] = useState(false);
  const { playbackId, seekable, tracks } = player;
  const commandPending = useRef(false);
  const focusRequest = useRef<{
    trigger: HTMLButtonElement;
    cancel: () => void;
  } | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A button that was off while Core worked has the focus again.
  useEffect(() => {
    if (!ready || pending || !focusRequest.current) return;
    const frame = requestAnimationFrame(() => {
      const request = focusRequest.current;
      const active = document.activeElement;
      if (
        request?.trigger.isConnected &&
        !request.trigger.disabled &&
        request.trigger.getClientRects().length &&
        (active === request.trigger ||
          active === document.body ||
          active === request.trigger.closest('[role="dialog"]'))
      ) {
        request.trigger.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Core can start the item again for what was chosen, and the button is off once more.
  }, [ready, pending, playbackId, seekable, tracks]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- It listens to the keys until somebody presses one.
  useEffect(
    () => () => focusRequest.current?.cancel(),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- With another item the button is another one.
    [entry?.id, profile.id, credentials.origin, credentials.token]
  );
  const disabled = !ready || pending;
  const run = async (action: Action) => {
    if (commandPending.current) return false;
    commandPending.current = true;
    const trigger =
      document.activeElement instanceof HTMLButtonElement
        ? document.activeElement
        : null;
    focusRequest.current?.cancel();
    const cancelFocus = () => {
      document.removeEventListener("keydown", cancelFocus, true);
      document.removeEventListener("pointerdown", cancelFocus, true);
      focusRequest.current = null;
    };
    if (trigger) {
      focusRequest.current = { trigger, cancel: cancelFocus };
      document.addEventListener("keydown", cancelFocus, true);
      document.addEventListener("pointerdown", cancelFocus, true);
    }
    setPending(true);
    return onCommand(action).finally(() => {
      commandPending.current = false;
      setPending(false);
    });
  };
  const command = (action: (playbackId: string) => Action) => {
    if (player.playbackId) void run(action(player.playbackId));
  };
  const saveDefault = (setting: PlaybackDefaultSetting, label: string) => {
    const patch = playbackDefault(player, setting);
    const own: Record<string, unknown> = preferences.profile;
    const saved =
      patch &&
      Object.entries(patch).every(([key, value]) => own[key] === value);
    return (
      patch &&
      !saved && (
        <Button
          variant="ghost"
          tone="muted"
          className="-mx-2.5 justify-start"
          disabled={disabled}
          onClick={() => {
            if (player.playbackId)
              void run({
                type: "savePlaybackDefault",
                profileId: profile.id,
                playbackId: player.playbackId,
                setting,
              });
          }}
        >
          Save {label} as default
        </Button>
      )
    );
  };
  const messages = (pending || player.subtitleError) && (
    <div className="grid gap-2 pt-2">
      {pending && (
        <output className="text-muted-foreground block text-sm">
          Applying…
        </output>
      )}
      <Problem error={player.subtitleError} />
    </div>
  );
  return {
    disabled,
    idle: disabled || !player.playbackId,
    command,
    saveDefault,
    messages,
  };
}

export type PlaybackView =
  | "subtitles"
  | "audio"
  | "speed"
  | "quality"
  | "chapters"
  | "audioDelay";
type Now = PlaybackSettingsProps & {
  can: PlaybackControls;
  commands: ReturnType<typeof usePlaybackCommands>;
};
type Option = { view: PlaybackView; value: string; list: ReactNode };

const byTenth = (value: number, direction: number) =>
  Math.round((value + direction * 0.1) * 10) / 10;

const truncated = (options: readonly { value: string; label: string }[]) =>
  options.map(({ value, label }) => ({
    value,
    label: <span className="truncate">{label}</span>,
  }));

export function subtitlesOption(
  { player, credentials, connected, can, commands }: Now,
  captions: ReturnType<typeof useCaptionsOptions>
): Option | undefined {
  if (!can.programme) return undefined;
  const { disabled, idle, command, saveDefault } = commands;
  const hasSubtitles = player.tracks?.some(({ kind }) => kind === "subtitle");
  const delay = player.subtitleDelay ?? 0;
  return {
    view: "subtitles",
    value: captions?.selectedLabel ?? "Off",
    list: (
      <>
        {captions?.state.availability === "available" ? (
          <ChoiceGroup
            label="Subtitles"
            orientation="vertical"
            disabled={captions.disabled}
            value={captions.value}
            onValueChange={captions.setValue}
            options={truncated(captions.options)}
          />
        ) : (
          <p className="text-muted-foreground py-2">None in this video</p>
        )}
        {hasSubtitles && saveDefault("subtitles", "subtitles")}
        <div className="grid gap-2 border-t pt-2">
          <SubtitleUpload
            playbackId={player.playbackId}
            credentials={credentials}
            connected={connected}
            disabled={disabled}
          />
          {can.subtitleDelay && (
            <Stepper
              label="Subtitle delay"
              value={seconds(delay)}
              disabled={idle}
              onStep={(direction) =>
                command((playbackId) => ({
                  type: "subtitleDelay",
                  playbackId,
                  delay: byTenth(delay, direction),
                }))
              }
            />
          )}
        </div>
      </>
    ),
  };
}

export function audioOption(
  { can, commands }: Now,
  sound: ReturnType<typeof useAudioTrackOptions>
): Option | undefined {
  if (!can.programme || sound?.state.availability !== "available")
    return undefined;
  return {
    view: "audio",
    value: sound.selectedLabel,
    list: (
      <>
        <ChoiceGroup
          label="Audio"
          orientation="vertical"
          disabled={sound.disabled}
          value={sound.value}
          onValueChange={sound.setValue}
          options={truncated(sound.options)}
        />
        {commands.saveDefault("audio", "audio language")}
      </>
    ),
  };
}

export function speedOption(
  { entry, player, can, commands }: Now,
  rate: ReturnType<typeof usePlaybackRateOptions>
): Option | undefined {
  if (!can.speed || !player.seekable || entry?.endless) return undefined;
  return {
    view: "speed",
    value: rate?.selectedLabel ?? speedLabel(player.speed ?? 1),
    list: (
      <>
        {rate && (
          <ChoiceGroup
            label="Speed"
            orientation="vertical"
            disabled={rate.disabled}
            value={rate.value}
            onValueChange={rate.setValue}
            options={rate.options.map(({ value, label }) => ({ value, label }))}
          />
        )}
        {commands.saveDefault("speed", "speed")}
      </>
    ),
  };
}

export function qualityOption({
  entry,
  player,
  videoQualities,
  can,
  commands: { idle, command },
}: Now): Option | undefined {
  if (!can.programme || !videoQualities) return undefined;
  if (!supportsCurrentVideoQuality(entry, player)) return undefined;
  const quality = videoQualityOffers(videoQualities, entry?.quality);
  return {
    view: "quality",
    value: quality.label,
    list: (
      <ChoiceGroup
        label="Quality"
        orientation="vertical"
        disabled={idle}
        value={quality.value}
        onValueChange={(choice) =>
          command((playbackId) => ({
            type: "videoQuality",
            playbackId,
            quality: choice,
          }))
        }
        options={quality.options}
      />
    ),
  };
}

export function chaptersOption(
  { player, can, commands: { idle, command } }: Now,
  position: number
): Option | undefined {
  const { chapters, seekable } = player;
  if (!can.seek || !seekable || !chapters?.length) return undefined;
  const current = chapterAt(chapters, position);
  return {
    view: "chapters",
    value: current.name ?? "",
    list: (
      <ChoiceGroup
        label="Chapters"
        orientation="vertical"
        disabled={idle}
        value={String(current.index)}
        onValueChange={(value) => {
          const chosen = chapters[Number(value)];
          if (chosen)
            command((playbackId) => ({
              type: "seek",
              playbackId,
              position: chosen.startSec,
            }));
        }}
        options={chapters.map((listed, index) => ({
          value: String(index),
          label: (
            <span className="truncate">{chapterName(chapters, index)}</span>
          ),
          count: clock(listed.startSec),
        }))}
      />
    ),
  };
}

export function audioDelayOption({
  player: { audioDelay },
  can,
  commands: { idle, command },
}: Now): Option | undefined {
  if (!can.audioDelay || audioDelay === undefined) return undefined;
  return {
    view: "audioDelay",
    value: seconds(audioDelay),
    list: (
      <Stepper
        label="Audio delay"
        value={seconds(audioDelay)}
        disabled={idle}
        onStep={(direction) =>
          command((playbackId) => ({
            type: "audioDelay",
            playbackId,
            delay: byTenth(audioDelay, direction),
          }))
        }
      />
    ),
  };
}
