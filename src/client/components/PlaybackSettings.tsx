import { livePlayback, playbackControls } from "@/session/playback-controls";
import type { PlaybackControls } from "../../shared/protocol";
import { usePlaybackClock } from "@/session/playback-clock";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Minus, Plus, Settings } from "lucide-react";
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useCaptionsOptions, usePlaybackRateOptions } from "@videojs/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Button,
  ButtonGroup,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@avoid.quest/ui";
import { ButtonLink } from "@/components/ButtonLink";
import { playbackCapabilities, toolPanel } from "@/components/PlaybackTransport";
import { detailHref, queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { isAudioOnly } from "@/sections/now/player-presentation";
import { useShell } from "@/sections/shell/shell-context";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import type { WatchingProfile } from "../../shared/viewing";
import type {
  Action,
  PlaybackPreferences as Preferences,
  QueueEntry,
  VideoQualityLabels,
} from "../../shared/protocol";
import type { ClientPlayerState, ClientSessionState, Credentials } from "@/session/session";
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
    setError(previous ? "Playback changed. Choose the file again." : null);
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
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : "Couldn't add subtitles.");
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
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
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
  connected,
  credentials,
  preferences,
  profile,
  onCommand,
}: PlaybackSettingsProps) {
  const [pending, setPending] = useState(false);
  const [defaultError, setDefaultError] = useState<string | null>(null);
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
  useEffect(() => setDefaultError(null), [player.playbackId, profile.id, connected]);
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
          onClick={async () => {
            setDefaultError(null);
            if (
              player.playbackId &&
              !(await run({
                type: "savePlaybackDefault",
                profileId: profile.id,
                playbackId: player.playbackId,
                setting,
              }))
            )
              setDefaultError("Couldn't save default.");
          }}
        >
          Save {label} as default
        </Button>
      )
    );
  };
  const messages = (pending || defaultError || player.subtitleError) && (
    <div className="grid gap-2 pt-2">
      {pending && (
        <p className="text-sm text-muted-foreground" role="status">
          Applying…
        </p>
      )}
      {defaultError && (
        <Alert variant="destructive">
          <AlertDescription>{defaultError}</AlertDescription>
        </Alert>
      )}
      {player.subtitleError && (
        <Alert variant="destructive">
          <AlertDescription>{player.subtitleError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
  return { disabled, idle: disabled || !player.playbackId, command, saveDefault, messages };
}

type View = "subtitles" | "audio" | "speed" | "quality" | "chapters" | "audioDelay";
const viewTitles: Record<View, string> = {
  subtitles: "Subtitles",
  audio: "Audio",
  speed: "Speed",
  quality: "Quality",
  chapters: "Chapters",
  audioDelay: "Audio delay",
};
const playbackMenuRow = "h-11 w-full justify-start gap-3 rounded-none px-3 font-normal";

/**
 * The gear's menu, as YouTube's: a small menu above the gear over the picture, each row its setting and current value,
 * and a submenu that replaces it in place under a Back row. Subtitles and Audio lead it, as YouTube's Subtitles/CC and
 * Audio track rows; Details ends it. It is the Popover's content; PlaybackGear owns the Popover and its trigger.
 * `tracks` is false where there is no picture (audio), so Subtitles and Audio stay out.
 */
function PlaybackMenu({
  details,
  tracks: showTracks = true,
  trigger,
  ...props
}: PlaybackSettingsProps & { details?: ReactNode; tracks?: boolean; trigger: HTMLElement | null }) {
  const { entry, player, credentials, connected } = props;
  const controls = playbackControls({ controls: props.controls });
  const playbackClock = usePlaybackClock();
  const { disabled, idle, command, saveDefault, messages } = usePlaybackCommands(props);
  const [view, setView] = useState<View | null>(null);
  // Subtitles and Speed are Video.js's own choices on CouchPlayer's media, which sends them to Core.
  const captions = useCaptionsOptions({ disabled });
  const rate = usePlaybackRateOptions({ disabled: idle, formatRate: speedLabel });
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<View | null>(null);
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
    (chapter) => chapter.position <= playbackClock.position,
  );
  // A source that names no sizes (a fixed file) has no quality to choose.
  const qualityAvailable = supportsCurrentVideoQuality(entry, player) && !!props.videoQualities;
  const quality = videoQualityOffers(props.videoQualities ?? {}, entry?.quality);
  // Audio is a choice only with more than one track, as YouTube's Audio track row.
  const rows: { view: View; value: string }[] = [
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
        <div className="-mx-3 grid gap-2 border-t px-3 pt-2">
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
            command((playbackId) => ({ type: "seek", playbackId, position: chapter.position }));
        }}
        options={chapters.map((chapter, index) => ({
          value: String(index),
          label: <span className="truncate">{chapter.title || `Chapter ${index + 1}`}</span>,
          count: clock(chapter.position),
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
  // The Back row stays while a long list (subtitle languages, chapters) scrolls under it.
  return (
    <PopoverContent
      ref={content}
      data-player-menu
      {...toolPanel(trigger)}
      collisionPadding={16}
      aria-label={view ? viewTitles[view] : "Playback"}
      flush
      // A phone on its side has no room for it below the title, so there it may cover the title.
      className="max-h-[calc(var(--available-height)/var(--interface-scale)-var(--player-top,0px)-1rem)] overflow-hidden [@media(max-height:500px)]:max-h-[calc(var(--available-height)/var(--interface-scale))]"
      // Back in a submenu returns to the menu, as on YouTube and a TV's own menus; Back on the menu closes it.
      onKeyDown={(event) => {
        if (event.key === "Escape" && view) {
          event.preventBaseUIHandler();
          event.stopPropagation();
          setView(null);
        }
      }}
    >
      {permittedView ? (
        <>
          <div className="flex shrink-0 items-center gap-1 border-b px-1 py-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Back to Playback"
              title="Back to Playback"
              onClick={() => setView(null)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <h2 className="text-sm font-medium">{viewTitles[permittedView]}</h2>
          </div>
          <div
            data-view-body
            className="grid min-h-0 gap-2 overflow-y-auto overscroll-contain px-3 py-2"
          >
            {body}
            {messages}
          </div>
        </>
      ) : (
        <div className="min-h-0 overflow-y-auto py-1">
          {rows.map((item) => (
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
              {viewTitles[item.view]}
              <span className="ml-auto min-w-0 truncate text-muted-foreground">{item.value}</span>
              <ChevronRight aria-hidden="true" className="-mr-1" />
            </Button>
          ))}
          {details}
        </div>
      )}
    </PopoverContent>
  );
}

/**
 * The gear and its menu, for whatever plays, here or on another device. A capture has nothing in it. `detailsFocus` is
 * the control that Back from Details returns to; without one the page chooses.
 */
export function PlaybackGear({
  state,
  connected,
  run,
  open,
  onOpenChange,
  detailsFocus,
  className,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detailsFocus: (event: MouseEvent) => string | undefined;
  className?: string;
}) {
  const { credentials, current } = useShell();
  const detailNavigation = useDetailNavigation();
  const gear = useRef<HTMLButtonElement>(null);
  if (!current || current.liveSourceId || livePlayback(state)) return null;
  const { player, preferences } = state;
  const permitted = !!preferences && playbackControls(state).programme;
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const details = queueItemLocation(current);
  const openDetails = (event: MouseEvent<HTMLAnchorElement>) => {
    onOpenChange(false);
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    detailNavigation.open(details, detailsFocus(event));
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        ref={gear}
        render={<Button variant="ghost" size="icon-lg" className={className} />}
        data-panel="settings"
        aria-label="Playback"
        title="Playback"
        disabled={!permitted}
      >
        <Settings aria-hidden="true" />
      </PopoverTrigger>
      {open && permitted && (
        <PlaybackMenu
          entry={current}
          player={player}
          ready={playbackCapabilities(state, connected).transportReady}
          connected={connected}
          credentials={credentials}
          preferences={preferences}
          profile={state.activeProfile}
          videoQualities={state.videoQualities}
          onCommand={run}
          controls={state.controls}
          tracks={!isAudioOnly(playback, current, player.tracks)}
          trigger={gear.current}
          details={
            <ButtonLink
              variant="ghost"
              className={playbackMenuRow}
              render={<Link to={detailHref(details)} />}
              aria-label="Details"
              onClick={openDetails}
            >
              Details
              <ChevronRight aria-hidden="true" className="-mr-1 ml-auto" />
            </ButtonLink>
          }
        />
      )}
    </Popover>
  );
}
