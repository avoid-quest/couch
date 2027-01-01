import { useId } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Monitor, MonitorOff, Volume2, VolumeX } from "lucide-react";
import { moveVolume } from "@avoid.quest/media/video";
import { Button, ButtonLink, Label, Switch, Toggle } from "@avoid.quest/ui";
import { DeviceName } from "@/components/DeviceName";
import { RangeControl } from "@/components/RangeControl";
import { cn } from "@/lib/utils";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { hereToo, soundActions, volumeAction, type Row } from "@/session/where-it-plays";
import type { Action } from "../../../shared/protocol";
import { nameOf, rowName, type MixerProps } from "./parts";

type Change = Pick<MixerProps, "connected" | "run">;

/** This device while it isn't in it, in the words of what happens. */
export function Here({ rows, connected, run }: Change & { rows: Row[] }) {
  const here = hereToo(rows);
  if (!here) return null;
  const { mine, sound } = here;
  const change = async (actions: Action[]) => {
    for (const action of actions) if (!(await run(action))) return;
  };
  return (
    <div data-nav-row className="flex gap-1.5 pb-2 *:min-w-0 *:flex-1 *:px-2">
      <Button
        disabled={!connected || !mine.plays.enabled}
        title={mine.plays.reason}
        onClick={() => void change(soundActions(mine, mine.plays.action))}
      >
        Play here too
      </Button>
      {sound && (
        <Button
          variant="secondary"
          disabled={!connected || !sound.enabled}
          title={sound.reason}
          onClick={() => void change(sound.actions)}
        >
          Sound here
        </Button>
      )}
      {mine.move && (
        <Button
          variant="secondary"
          disabled={!connected || !mine.move.enabled}
          title={mine.move.reason}
          onClick={() => void change([{ type: "solo", deviceId: mine.device.id }])}
        >
          Move here
        </Button>
      )}
    </div>
  );
}

/** On a phone, a TV's direction pad, also while nothing plays there. */
export function RemoteLink({ device }: { device: Row["device"] }) {
  if (!isTouch() || isTvPresentation() || !device.tv || !device.online) return null;
  if (!device.sharing?.audio && !device.sharing?.video) return null;
  return (
    <ButtonLink
      variant="ghost"
      className="shrink-0 px-2 font-normal text-muted-foreground touch:min-h-11"
      aria-label={`Remote for ${device.name}`}
      render={<Link to="/remote" search={{ tv: device.id }} />}
    >
      Remote
    </ButtonLink>
  );
}

/** One line for the device and whether it plays this, and one for what it plays of it: its picture, its sound, how loud. */
export function Device({ row, connected, run, onOpen }: Change & { row: Row; onOpen: () => void }) {
  const id = useId();
  const { device, output, plays, status } = row;
  const name = rowName(row);
  const change = async (action: Action) => {
    for (const next of soundActions(row, action)) if (!(await run(next))) return;
  };
  return (
    <>
      <div data-nav-row className="flex min-h-11 items-center gap-3 pr-1">
        {/* Its name opens its own page, what the switch beside it doesn't say. */}
        <button
          type="button"
          data-opens={device.id}
          aria-describedby={status ? `${id}-status` : undefined}
          className={cn(
            "group/name flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-1 text-left text-body hover:text-foreground",
            !output && "text-muted-foreground",
          )}
          onClick={onOpen}
        >
          <DeviceName {...nameOf(row)} statusId={`${id}-status`} />
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100 touch:opacity-60"
          />
        </button>
        <RemoteLink device={device} />
        <Switch
          aria-label={`Play on ${name}`}
          aria-describedby={status ? `${id}-status` : undefined}
          checked={plays.on}
          disabled={!connected || !plays.enabled}
          onCheckedChange={() => void change(plays.action)}
        />
      </div>
      {output && <Parts row={row} name={name} connected={connected} run={run} change={change} />}
    </>
  );
}

const part =
  "size-11 shrink-0 text-foreground aria-pressed:bg-transparent data-pressed:bg-transparent";

/** What a device plays of it. Without a picture there is only sound, which its button mutes instead of taking it out. */
function Parts({
  row,
  name,
  connected,
  run,
  change,
}: Change & {
  row: Row;
  name: string;
  change: (action: Action) => Promise<void>;
}) {
  const { device, showsPictures, picture, sound, level } = row;
  const isHeard = sound.on && !device.muted;
  return (
    // A remote's Left and Right change the level at once; Down from the name reaches the signs before it.
    <div data-nav-row className="flex min-h-11 items-center pl-6">
      {showsPictures && (
        <Toggle
          aria-label={`Picture on ${name}`}
          title={
            picture.reason ?? (picture.on ? "Turn the picture off here" : "Show the picture here")
          }
          pressed={picture.on}
          disabled={!connected || !picture.enabled}
          onPressedChange={() => void change(picture.action)}
          className={cn(part, !picture.on && "text-muted-foreground")}
        >
          {picture.on ? <Monitor aria-hidden="true" /> : <MonitorOff aria-hidden="true" />}
        </Toggle>
      )}
      <Toggle
        aria-label={`Sound on ${name}`}
        title={sound.reason ?? (isHeard ? "Turn the sound off here" : "Play the sound here")}
        pressed={isHeard}
        disabled={!connected || !sound.enabled}
        onPressedChange={() =>
          void change(
            sound.on && (device.muted || !showsPictures)
              ? { type: "mute", deviceId: device.id, muted: !device.muted }
              : sound.action,
          )
        }
        className={cn(part, !isHeard && "text-muted-foreground")}
      >
        {isHeard ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
      </Toggle>
      {level.sound ? (
        <div className={cn("mx-2 min-w-0 flex-1", device.muted && "opacity-50")}>
          <RangeControl
            label={`Volume of ${name}`}
            value={level.value}
            disabled={!connected || !level.enabled}
            begin={() =>
              moveVolume({
                isMuted: device.muted,
                setMuted: (muted) => run({ type: "mute", muted, deviceId: device.id }),
                setVolume: (volume, place) =>
                  run(
                    place === "last"
                      ? volumeAction(row, volume)
                      : {
                          type: "volume",
                          volume,
                          deviceId: device.id,
                          ...(place === "step" && { moving: true }),
                        },
                  ),
              })
            }
          />
        </div>
      ) : (
        <span className="px-2 text-meta text-muted-foreground">
          {picture.on ? "Picture only" : "No sound"}
        </span>
      )}
    </div>
  );
}

/** A shared picture on several devices: each as soon as it can, or all at once. */
export function InSync({ inSync, connected, run }: Change & { inSync: boolean }) {
  const id = useId();
  return (
    <div data-nav-row className="flex min-h-11 items-center gap-3 px-1 py-1">
      <Label htmlFor={id} className="grid flex-1 cursor-pointer gap-0 text-sm font-normal">
        In sync
        <span id={`${id}-help`} className="text-meta text-muted-foreground">
          Everybody a few seconds behind
        </span>
      </Label>
      <Switch
        id={id}
        aria-label="In sync"
        aria-describedby={`${id}-help`}
        checked={inSync}
        disabled={!connected}
        onCheckedChange={(on) => void run({ type: "inSync", inSync: on })}
      />
    </div>
  );
}
