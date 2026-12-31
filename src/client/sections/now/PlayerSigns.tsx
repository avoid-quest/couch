import {
  CaptionsIcon,
  CaptionsOffIcon,
  GaugeIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  RotateCwIcon,
  Volume1Icon,
  Volume2Icon,
  VolumeXIcon,
  type LucideIcon,
} from "lucide-react";
import { SeekIndicator, StatusAnnouncer, StatusIndicator, VolumeIndicator } from "@videojs/react";
import { PlayerTime } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { playbackSpeeds } from "../../../shared/playback-default";

const sign =
  "pointer-events-none absolute top-1/2 left-1/2 z-10 grid min-w-28 -translate-1/2 justify-items-center gap-2 rounded-lg bg-(--player-surface) px-5 py-4 text-body font-medium text-white tabular-nums transition-opacity duration-150 data-ending-style:opacity-0 motion-reduce:transition-none";

const statuses: Record<string, { Icon: LucideIcon; words?: string; filled?: boolean }> = {
  play: { Icon: PlayIcon, filled: true },
  pause: { Icon: PauseIcon, filled: true },
  "captions-on": { Icon: CaptionsIcon, words: "Subtitles on" },
  "captions-off": { Icon: CaptionsOffIcon, words: "Subtitles off" },
  speed: { Icon: GaugeIcon },
  muted: { Icon: VolumeXIcon },
  heard: { Icon: Volume2Icon },
};

const faster = (rate: number) => playbackSpeeds.find((speed) => speed > rate) ?? rate;
const slower = (rate: number) => playbackSpeeds.findLast((speed) => speed < rate) ?? rate;

/**
 * What a key or a gesture on the picture just did, for as long as Video.js keeps its indicators (800 ms), and the same
 * for a screen reader once it is so.
 */
export function PlayerSigns() {
  return (
    <>
      <div aria-hidden="true">
        <SeekIndicator.Root
          className={sign}
          render={(props, { direction, value }) => {
            const Icon = direction === "backward" ? RotateCcwIcon : RotateCwIcon;
            return (
              <div {...props}>
                <Icon className="size-9" />
                {/* A digit goes to a place, the other keys go some seconds on. */}
                {value ? (
                  `${direction === "backward" ? "−" : "+"}${value.replace("s", " s")}`
                ) : (
                  <PlayerTime type="current" />
                )}
              </div>
            );
          }}
        />
        <VolumeIndicator.Root
          className={sign}
          render={(props, { level, value }) => {
            const Icon =
              level === "off" ? VolumeXIcon : level === "low" ? Volume1Icon : Volume2Icon;
            return (
              <div {...props}>
                <Icon className="size-9" />
                Volume {parseInt(value ?? "", 10) || 0}
                <VolumeIndicator.Fill className="h-1.5 w-32 overflow-hidden rounded-full bg-white/25">
                  <span className="block h-full w-(--media-volume-fill) rounded-full bg-white" />
                </VolumeIndicator.Fill>
              </div>
            );
          }}
        />
        <StatusIndicator.Root
          className={sign}
          actions={["togglePaused", "toggleSubtitles", "speedUp", "speedDown", "mute"]}
          deriveCustomStatus={({ action }, { playbackRate = 1, muted, volume = 0 }) =>
            action === "mute"
              ? muted
                ? { status: "heard", label: `Volume ${Math.round(volume * 100)}`, value: null }
                : { status: "muted", label: "Muted", value: null }
              : {
                  status: "speed",
                  label: `${action === "speedUp" ? faster(playbackRate) : slower(playbackRate)}×`,
                  value: null,
                }
          }
          render={(props, { status, label }) => {
            const shown = status ? statuses[status] : undefined;
            return (
              <div {...props}>
                {shown && <shown.Icon className={cn("size-9", shown.filled && "fill-current")} />}
                {shown?.words ?? label}
              </div>
            );
          }}
        />
      </div>
      <StatusAnnouncer className="sr-only" />
    </>
  );
}
