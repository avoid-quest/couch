import { Button } from "@avoid.quest/ui";
import {
  useAudioTrackOptions,
  useCaptionsOptions,
  usePlaybackRateOptions,
} from "@videojs/react";
import {
  AudioLines,
  Captions,
  ChevronLeft,
  ChevronRight,
  Gauge,
  ListVideo,
  SlidersHorizontal,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { usePlaybackClock } from "@/session/playback-clock";
import { playbackControls } from "@/session/playback-controls";

import {
  audioDelayOption,
  audioOption,
  chaptersOption,
  qualityOption,
  speedLabel,
  speedOption,
  subtitlesOption,
  usePlaybackCommands,
  type PlaybackSettingsProps,
  type PlaybackView,
} from "./PlaybackSettings";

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

export function PlaybackMenu({
  details,
  tracks: showTracks = true,
  view,
  setView,
  ...props
}: PlaybackSettingsProps & {
  details?: ReactNode;
  tracks?: boolean;
  view: PlaybackView | null;
  setView: (view: PlaybackView | null) => void;
}) {
  const { position } = usePlaybackClock();
  const commands = usePlaybackCommands(props);
  const { disabled, idle, messages } = commands;
  const sound = useAudioTrackOptions({ disabled });
  const captions = useCaptionsOptions({ disabled });
  const rate = usePlaybackRateOptions({
    disabled: idle,
    formatRate: speedLabel,
  });
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<PlaybackView | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes with the list that is shown.
  useEffect(() => {
    const menu = content.current;
    if (!menu || !opener.current) return;
    (view
      ? (menu.querySelector<HTMLElement>(
          '[data-view-body] [aria-pressed="true"]'
        ) ??
        menu.querySelector<HTMLElement>(
          "[data-view-body] button:not(:disabled)"
        ))
      : menu.querySelector<HTMLElement>(`[data-view="${opener.current}"]`)
    )?.focus({ preventScroll: true });
  }, [view]);
  const now = { ...props, can: playbackControls(props), commands };
  const options = [
    showTracks && subtitlesOption(now, captions),
    showTracks && audioOption(now, sound),
    speedOption(now, rate),
    qualityOption(now),
    chaptersOption(now, position),
    audioDelayOption(now),
  ].filter((option) => !!option);
  const shown = options.find((option) => option.view === view);
  return (
    <div ref={content} data-player-menu className="grid min-w-0">
      {shown ? (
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
            <h2 className="text-sm font-medium">{viewTitles[shown.view]}</h2>
          </div>
          <div data-view-body className="grid gap-2 py-1">
            {shown.list}
            {messages}
          </div>
        </>
      ) : (
        <div className="grid">
          {options.map((item) => {
            const Sign = viewSigns[item.view];
            return (
              <Button
                key={item.view}
                data-view={item.view}
                variant="ghost"
                ends="tight"
                className="h-11 w-full justify-start"
                onClick={() => {
                  opener.current = item.view;
                  setView(item.view);
                }}
              >
                <Sign aria-hidden="true" className="mr-1" />
                {viewTitles[item.view]}
                <span className="text-muted-foreground ml-auto min-w-0 truncate">
                  {item.value}
                </span>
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
