import type { ReactNode } from "react";
import { AudioLines, CircleAlert, Monitor, ScreenShare, Volume1 } from "lucide-react";
import { MediaArtwork } from "@/components/MediaArtwork";
import { useArtworkPicture } from "@/components/AmbientLight";
import type { Control } from "@/session/where-it-plays";
import { cn } from "@/lib/utils";
import type { DeviceSummary, PlaybackSummary } from "../../shared/protocol";

// The parts Where it plays, Choose where it plays and a group's editor share: a device's name with what matters about
// it, and its round Sound and Picture keys.

export type Channel = "picture" | "sound";

/** The running programme a device plays now, other than `except`, whose artwork its status shows. */
export const busyWith = (
  playbacks: PlaybackSummary[] | undefined,
  deviceId: string,
  except?: string | null,
) =>
  playbacks?.find(
    (playback) =>
      playback.id !== except &&
      playback.status !== "idle" &&
      playback.outputs.some((output) => output.deviceId === deviceId),
  );

/**
 * A programme's artwork where it stands for that programme (a busy device's status, the Playback pictures, Play on's
 * places): through Core, so a picture its host refuses a browser (RaiPlay's) still shows. A shared screen or sound
 * without one shows its mark, as the Playback pictures do, not its title's first letter.
 */
export function ProgrammeArt({
  thumbnail,
  title,
  plays,
  className,
}: {
  thumbnail?: string;
  title: string;
  plays?: PlaybackSummary["plays"];
  className?: string;
}) {
  const shown = useArtworkPicture(thumbnail, true);
  if (!thumbnail && (plays === "screen" || plays === "sound")) {
    const Mark = plays === "screen" ? ScreenShare : AudioLines;
    return (
      <span aria-hidden="true" className={cn("grid place-items-center bg-muted", className)}>
        <Mark className="size-3/4" />
      </span>
    );
  }
  return (
    <MediaArtwork
      bare={!!thumbnail && shown === undefined}
      thumbnail={shown ?? undefined}
      title={title}
      className={className}
    />
  );
}

/**
 * A device's name, up to two lines, at full ink while it plays (`active`), with what follows it (its level); under it
 * what matters about it, a busy device's status after that programme's artwork.
 */
export function DeviceCell({
  device,
  status,
  failed = false,
  busy,
  active = false,
  after,
  statusId,
}: {
  device: DeviceSummary;
  status?: string;
  failed?: boolean;
  /** The programme it plays instead, whose artwork stands before "Playing …". */
  busy?: PlaybackSummary;
  active?: boolean;
  after?: ReactNode;
  statusId?: string;
}) {
  return (
    <span data-device-cell className="grid min-w-0 gap-px">
      <span
        data-output-name
        className={cn(
          "line-clamp-2 min-w-0 text-body [overflow-wrap:anywhere]",
          active ? "font-medium text-foreground" : "font-medium text-muted-foreground",
          !device.online && "text-subtle-foreground",
        )}
      >
        {device.name}
        {/* What follows the name stands at the end of its last line, so the name keeps the row's width. */}
        {after && (
          <span className="ml-2 inline-flex items-center gap-2 align-[-0.0625em] whitespace-nowrap">
            {after}
          </span>
        )}
      </span>
      {status && (
        <span
          id={statusId}
          data-output-status
          title={status}
          className={cn(
            "flex min-w-0 items-center gap-1.5 text-meta",
            failed ? "text-foreground" : "text-subtle-foreground",
          )}
        >
          {failed && (
            <CircleAlert aria-hidden="true" className="size-[1.1em] shrink-0 text-destructive" />
          )}
          {busy && (
            <ProgrammeArt
              thumbnail={busy.thumbnail}
              title={busy.title ?? ""}
              plays={busy.plays}
              className="size-[1.125rem] shrink-0 rounded-sm object-cover"
            />
          )}
          {/* A failure takes two lines at most, the rest one; each is whole on hover and to a screen reader. */}
          <span className={failed ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}>
            {status}
          </span>
        </span>
      )}
      {/* Mounted before it fails, so a failure that arrives is announced. */}
      <span aria-live="polite" className="sr-only">
        {failed ? status : ""}
      </span>
    </span>
  );
}

const words = { picture: "Picture", sound: "Sound" } as const;

/**
 * A round Sound or Picture key: its icon in ink on a soft disc while on, the bare quiet icon while off, half ink while on but not to be
 * changed (offline). A channel nobody here can turn on isn't offered: its place stays empty, and the row's details say
 * why. Disabled while Couch is unreachable.
 */
export function MixerKey({
  device,
  channel,
  on,
  control,
  disabled = false,
  onPress,
}: {
  device: DeviceSummary;
  channel: Channel;
  on: boolean;
  control: Control;
  disabled?: boolean;
  onPress: () => void;
}) {
  if (!control.enabled && !on) return <span aria-hidden="true" className="mixer-key" />;
  // The Sound key's speaker has one wave, Volume's two, so the desk never shows the same icon twice.
  const Icon = channel === "picture" ? Monitor : Volume1;
  return (
    <button
      type="button"
      data-mixer-key={channel}
      aria-pressed={on}
      aria-label={`${words[channel]} on ${device.name}`}
      aria-disabled={!control.enabled || undefined}
      title={
        control.enabled ? words[channel] : `${words[channel]}, ${control.reason?.toLowerCase()}`
      }
      disabled={disabled}
      onClick={() => control.enabled && onPress()}
      className="mixer-key"
    >
      <Icon aria-hidden="true" />
    </button>
  );
}
