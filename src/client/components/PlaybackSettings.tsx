import { Problem } from "@/components/Problem";
import { errorText } from "@/error-text";
import { playbackControls } from "@/session/playback-controls";
import type { PlaybackControls } from "../../shared/protocol";
import { usePlaybackClock } from "@/session/playback-clock";
import {
  AudioLines,
  Captions,
  ChevronLeft,
  ChevronRight,
  Gauge,
  ListVideo,
  Minus,
  Plus,
  SlidersHorizontal,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useCaptionsOptions, usePlaybackRateOptions } from "@videojs/react";
import { Button, ButtonGroup, Input } from "@avoid.quest/ui";
import { playbackMenuRow } from "@/components/PlaybackGear";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import type { WatchingProfile } from "../../shared/viewing";
import type {
  Action,
  PlaybackPreferences as Preferences,
  QueueEntry,
  VideoQualityLabels,
} from "../../shared/protocol";
import type { ClientPlayerState, Credentials } from "@/session/session";
import { apiJson } from "@/api/client";
import { playbackDefault, type PlaybackDefaultSetting } from "../../shared/playback-default";
import { supportsCurrentVideoQuality } from "../../shared/video-quality";
import { videoQualityOffers } from "@/video-quality";

type PlaybackSettingsProps = {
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

function SubtitleUpload({
  playbackId,
  credentials,
  connected,
  disabled,
}: {
  playbackId: string | null;
  credentials: Credentials;
  connected: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const previous = request.current;
    previous?.abort();
    request.current = null;
    setPending(false);
    setError(previous ? "What plays changed. Choose the file again." : null);
    setNotice(null);
  }, [playbackId, credentials.origin, credentials.token, connected]);
  useEffect(() => () => request.current?.abort(), []);

  const upload = async (file: File) => {
    if (!playbackId || disabled || request.current) return;
    setError(null);
    setNotice(null);
    if (!/\.(srt|vtt)$/i.test(file.name)) {
      setError("Choose an SRT or VTT subtitle file.");
      return;
    }
    if (!file.size || file.size > 2 * 1024 * 1024) {
      setError("Subtitle file is empty or over 2 MB.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const query = new URLSearchParams({ playbackId, name: file.name });
      const result = await apiJson<{ ok?: boolean }>(credentials, `/api/subtitles?${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
        signal: controller.signal,
      });
      if (result.ok !== true) throw new Error("Couldn't add subtitles.");
      if (!controller.signal.aborted) setNotice("Subtitles added.");
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorText(reason));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  };

  return (
    <div className="grid gap-2">
      <Button
        variant="ghost"
        className="-mx-2.5 justify-start font-normal"
        disabled={disabled || pending || !playbackId}
        onClick={() => fileInput.current?.click()}
      >
        <Plus aria-hidden="true" />
        Add subtitles
      </Button>
      <Input
        ref={fileInput}
        id={id}
        type="file"
        tabIndex={-1}
        className="hidden"
        accept=".srt,.vtt"
        disabled={disabled || pending || !playbackId}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }}
      />
      {pending && (
        <p className="text-sm text-muted-foreground" role="status">
          Adding…
        </p>
      )}
      {notice && (
        <p className="text-sm" role="status">
          {notice}
        </p>
      )}
      <Problem error={error} />
    </div>
  );
}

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
        <span className="w-16 self-center text-center tabular-nums">{value}</span>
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

const trackLabel = (
  track: { label?: string | null; language?: string | null; index: number },
  kind: string,
) => track.label || track.language || `${kind} ${track.index + 1}`;
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const seconds = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)} s`;
const speedLabel = (speed: number) => `${speed}×`;

/** What both player menus share: one command at a time, focus kept on the control that sent it, and Save as default. */
function usePlaybackCommands({
  entry,
  player,
  ready,
  credentials,
  preferences,
  profile,
  onCommand,
}: PlaybackSettingsProps) {
  const [pending, setPending] = useState(false);
  const commandPending = useRef(false);
  const focusRequest = useRef<{ trigger: HTMLButtonElement; cancel: () => void } | null>(null);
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
  }, [ready, pending, player.playbackId, player.seekable, player.tracks]);
  useEffect(
    () => () => focusRequest.current?.cancel(),
    [entry?.id, profile.id, credentials.origin, credentials.token],
  );
  const disabled = !ready || pending;
  const run = async (action: Action) => {
    if (commandPending.current) return false;
    commandPending.current = true;
    // A pressed choice is disabled while its command runs; focus returns to it rather than dropping out (#644 ticket 12).
    const trigger =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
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
    try {
      return await onCommand(action);
    } finally {
      commandPending.current = false;
      setPending(false);
      // Native reload can outlast the command acknowledgement. Restore once the control is ready.
    }
  };
  const command = (action: (playbackId: string) => Action) => {
    if (player.playbackId) void run(action(player.playbackId));
  };
  const saveDefault = (setting: PlaybackDefaultSetting, label: string) => {
    const patch = playbackDefault(player, setting);
    const saved =
      patch &&
      Object.entries(patch).every(
        ([key, value]) => preferences.profile[key as keyof typeof preferences.profile] === value,
      );
    return (
      patch &&
      !saved && (
        <Button
          variant="ghost"
          className="-mx-2.5 justify-start text-muted-foreground"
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
        <p className="text-sm text-muted-foreground" role="status">
          Applying…
        </p>
      )}
      <Problem error={player.subtitleError} />
    </div>
  );
  return { disabled, idle: disabled || !player.playbackId, command, saveDefault, messages };
}

export type PlaybackView = "subtitles" | "audio" | "speed" | "quality" | "chapters" | "audioDelay";
const viewTitles: Record<PlaybackView, string> = {
  subtitles: "Subtitles",
  audio: "Audio",
  speed: "Speed",
  quality: "Quality",
  chapters: "Chapters",
  audioDelay: "Audio delay",
};

const viewSigns: Record<PlaybackView, LucideIcon> = {
  subtitles: Captions,
  audio: AudioLines,
  speed: Gauge,
  quality: SlidersHorizontal,
  chapters: ListVideo,
  audioDelay: Timer,
};

/**
 * What Options opens: each row its setting and current value, and a page of choices that replaces the rows in place under
 * a Back row. Subtitles and Audio lead it, as YouTube's Subtitles/CC and Audio track rows. PlaybackGear owns the panel.
 * `tracks` is false where there is no picture (audio), so Subtitles and Audio stay out.
 */
export function PlaybackMenu({
  details,
  tracks: showTracks = true,
  view,
  setView,
  ...props
}: PlaybackSettingsProps & {
  details?: ReactNode;
  tracks?: boolean;
  /** The setting whose choices show in place of the rows. */
  view: PlaybackView | null;
  setView: (view: PlaybackView | null) => void;
}) {
  const { entry, player, credentials, connected } = props;
  const controls = playbackControls({ controls: props.controls });
  const playbackClock = usePlaybackClock();
  const { disabled, idle, command, saveDefault, messages } = usePlaybackCommands(props);
  // Subtitles and Speed are Video.js's own choices on CouchPlayer's media, which sends them to Core.
  const captions = useCaptionsOptions({ disabled });
  const rate = usePlaybackRateOptions({ disabled: idle, formatRate: speedLabel });
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<PlaybackView | null>(null);
  // A submenu lands on its chosen value, as a menu's open state does; Back lands on the row that opened it.
  useEffect(() => {
    const menu = content.current;
    if (!menu || !opener.current) return;
    (view
      ? (menu.querySelector<HTMLElement>('[data-view-body] [aria-pressed="true"]') ??
        menu.querySelector<HTMLElement>("[data-view-body] button:not(:disabled)"))
      : menu.querySelector<HTMLElement>(`[data-view="${opener.current}"]`)
    )?.focus({ preventScroll: true });
  }, [view]);
  const tracks = player.tracks ?? [];
  const audio = tracks.filter((track) => track.kind === "audio");
  const subtitles = tracks.filter((track) => track.kind === "subtitle");
  const audioTrack = audio.find((track) => track.selected);
  const selectAudio = (index: number) =>
    command((playbackId) => ({ type: "track", playbackId, kind: "audio", index }));
  const chapters = player.chapters ?? [];
  const chapterIndex = chapters.findLastIndex(
    (chapter) => chapter.startSec <= playbackClock.position,
  );
  // A source that names no sizes (a fixed file) has no quality to choose.
  const qualityAvailable = supportsCurrentVideoQuality(entry, player) && !!props.videoQualities;
  const quality = videoQualityOffers(props.videoQualities ?? {}, entry?.quality);
  // Audio is a choice only with more than one track, as YouTube's Audio track row.
  const rows: { view: PlaybackView; value: string }[] = [
    ...(controls.programme && showTracks
      ? [{ view: "subtitles" as const, value: captions?.selectedLabel ?? "Off" }]
      : []),
    ...(controls.programme && showTracks && audio.length > 1
      ? [{ view: "audio" as const, value: audioTrack ? trackLabel(audioTrack, "Audio") : "" }]
      : []),
    ...(controls.speed && player.seekable && !entry?.endless
      ? [{ view: "speed" as const, value: rate?.selectedLabel ?? speedLabel(player.speed ?? 1) }]
      : []),
    ...(controls.programme && qualityAvailable
      ? [{ view: "quality" as const, value: quality.label }]
      : []),
    ...(controls.seek && chapters.length > 0 && player.seekable
      ? [
          {
            view: "chapters" as const,
            value:
              chapters[chapterIndex]?.title ||
              (chapterIndex >= 0 ? `Chapter ${chapterIndex + 1}` : ""),
          },
        ]
      : []),
    ...(controls.audioDelay && player.audioDelay !== undefined
      ? [{ view: "audioDelay" as const, value: seconds(player.audioDelay ?? 0) }]
      : []),
  ];
  const permittedView = view && rows.some((row) => row.view === view) ? view : null;
  const body =
    permittedView === "subtitles" ? (
      <>
        {captions?.state.availability === "available" ? (
          <ChoiceGroup
            label="Subtitles"
            orientation="vertical"
            disabled={captions.disabled}
            value={captions.value}
            onValueChange={captions.setValue}
            options={captions.options.map((option) => ({
              value: option.value,
              label: <span className="truncate">{option.label}</span>,
            }))}
          />
        ) : (
          <p className="py-2 text-muted-foreground">None in this video</p>
        )}
        {subtitles.length > 0 && saveDefault("subtitles", "subtitles")}
        <div className="grid gap-2 border-t pt-2">
          <SubtitleUpload
            playbackId={player.playbackId}
            credentials={credentials}
            connected={connected}
            disabled={disabled}
          />
          {controls.subtitleDelay && (
            <Stepper
              label="Subtitle delay"
              value={seconds(player.subtitleDelay ?? 0)}
              disabled={idle}
              onStep={(direction) =>
                command((playbackId) => ({
                  type: "subtitleDelay",
                  playbackId,
                  delay: Math.round(((player.subtitleDelay ?? 0) + direction * 0.1) * 10) / 10,
                }))
              }
            />
          )}
        </div>
      </>
    ) : permittedView === "audio" ? (
      <>
        <ChoiceGroup
          label="Audio"
          orientation="vertical"
          disabled={disabled}
          value={String(audioTrack?.index ?? "")}
          onValueChange={(value) => selectAudio(Number(value))}
          options={audio.map((track) => ({
            value: String(track.index),
            label: <span className="truncate">{trackLabel(track, "Audio")}</span>,
          }))}
        />
        {saveDefault("audio", "audio language")}
      </>
    ) : permittedView === "speed" ? (
      <>
        {rate && (
          <ChoiceGroup
            label="Speed"
            orientation="vertical"
            disabled={rate.disabled}
            value={rate.value}
            onValueChange={rate.setValue}
            options={rate.options.map((option) => ({ value: option.value, label: option.label }))}
          />
        )}
        {saveDefault("speed", "speed")}
      </>
    ) : permittedView === "quality" ? (
      <ChoiceGroup
        label="Quality"
        orientation="vertical"
        disabled={idle || !qualityAvailable}
        value={quality.value}
        onValueChange={(choice) =>
          command((playbackId) => ({ type: "videoQuality", playbackId, quality: choice }))
        }
        options={quality.options}
      />
    ) : permittedView === "chapters" ? (
      <ChoiceGroup
        label="Chapters"
        orientation="vertical"
        disabled={idle}
        value={String(chapterIndex)}
        onValueChange={(value) => {
          const chapter = chapters[Number(value)];
          if (chapter)
            command((playbackId) => ({ type: "seek", playbackId, position: chapter.startSec }));
        }}
        options={chapters.map((chapter, index) => ({
          value: String(index),
          label: <span className="truncate">{chapter.title || `Chapter ${index + 1}`}</span>,
          count: clock(chapter.startSec),
        }))}
      />
    ) : permittedView === "audioDelay" ? (
      <Stepper
        label="Audio delay"
        value={seconds(player.audioDelay ?? 0)}
        disabled={idle}
        onStep={(direction) =>
          command((playbackId) => ({
            type: "audioDelay",
            playbackId,
            delay: Math.round(((player.audioDelay ?? 0) + direction * 0.1) * 10) / 10,
          }))
        }
      />
    ) : null;
  return (
    <div ref={content} data-player-menu className="grid min-w-0">
      {permittedView ? (
        <>
          <div className="mb-1 flex items-center gap-1 border-b pb-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Back to Options"
              title="Back to Options"
              onClick={() => setView(null)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <h2 className="text-sm font-medium">{viewTitles[permittedView]}</h2>
          </div>
          <div data-view-body className="grid gap-2 py-1">
            {body}
            {messages}
          </div>
        </>
      ) : (
        <div className="grid">
          {rows.map((item) => {
            const Sign = viewSigns[item.view];
            return (
              <Button
                key={item.view}
                data-view={item.view}
                variant="ghost"
                className={playbackMenuRow}
                onClick={() => {
                  opener.current = item.view;
                  setView(item.view);
                }}
              >
                <Sign aria-hidden="true" className="mr-1" />
                {viewTitles[item.view]}
                <span className="ml-auto min-w-0 truncate text-muted-foreground">{item.value}</span>
                <ChevronRight aria-hidden="true" className="-mr-1" />
              </Button>
            );
          })}
          {details}
        </div>
      )}
    </div>
  );
}
