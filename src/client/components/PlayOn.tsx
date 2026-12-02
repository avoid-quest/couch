import { useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { ChevronDown, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PlaceRows } from "./PlayOnPlaces";
import { isDesktop, subscribeDesktop } from "@/sections/shell/Outputs";
import { announcePlay, deviceId } from "@/session/device-id";
import { useOptionalSessionGate } from "@/session/session-context";
import { playOnTargets } from "@/session/where-it-plays";
import { playbackControls } from "@/session/playback-controls";
import { isTvPresentation } from "@/session/presentation";
import type { PlayOn, QueueEntry } from "../../shared/protocol";

/** Where an item can play: the online Devices, this window's first, and where Play goes. */
export function usePlayOn() {
  const session = useOptionalSessionGate();
  const state = session?.state;
  const here = deviceId();
  const target =
    state?.controlling && state.controlling !== here
      ? state.devices?.find((device) => device.id === state.controlling)
      : undefined;
  return {
    devices: playOnTargets(state, here),
    queueAllowed: playbackControls(state).queue,
    /** A Play label that names the controlled Device when Play goes elsewhere: "Play on Studio". */
    on: (label: string) => (target ? `${label} on ${target.name}` : label),
    /**
     * Plays, with Play on's choice passed to `work` for its request, then says where it plays; a place from Play on's
     * list (which names its channels) says it itself, with its Undo.
     */
    play: async <T,>(work: (on?: PlayOn) => Promise<T>, on?: PlayOn) => {
      const result = await work(on);
      if (result !== false && !on?.outputs) announcePlay(state, on?.deviceId);
      return result;
    },
  };
}

/**
 * Where a plain Play or Resume goes, as the destination beside it says it: this device, or the place this window picked
 * in Play on or Where it plays (Core's `controlling`), with the rest of the Playback it plays in, its picture's first
 * ("on Living room TV +1"); and what plays there now, which makes way. The Playback this window looks at doesn't
 * change it.
 */
export function usePlayDestination() {
  const state = useOptionalSessionGate()?.state;
  const here = deviceId();
  const controlling = state?.controlling ?? here;
  const playback = state?.playbacks?.find((item) =>
    item.outputs.some((output) => output.deviceId === controlling),
  );
  const outputs = playback?.outputs ?? [];
  const first = outputs.find((output) => output.picture) ?? outputs[0];
  const id = first?.deviceId ?? controlling;
  const name =
    id === here
      ? isTvPresentation()
        ? "this TV"
        : "this device"
      : (state?.devices?.find((device) => device.id === id)?.name ?? "another device");
  const current =
    playback && playback.id === state?.playback
      ? state.queue.find((entry) => entry.id === state.currentEntryId)
      : undefined;
  const playing: Pick<QueueEntry, "title" | "collection"> | undefined =
    playback && ["loading", "playing", "paused"].includes(playback.status)
      ? (current ?? (playback.title ? { title: playback.title } : undefined))
      : undefined;
  return {
    label: `on ${name}${outputs.length > 1 ? ` +${outputs.length - 1}` : ""}`,
    playing,
  };
}

/** Play on for a REST play request: Core isolates that Device, or starts where it was chosen, as it reserves the play. */
export const playOnQuery = (on?: PlayOn) => {
  if (!on?.deviceId) return "";
  const query = new URLSearchParams({ on: on.deviceId });
  for (const output of on.outputs ?? []) {
    if (output.picture) query.append("picture", output.deviceId);
    if (output.sound) query.append("sound", output.deviceId);
  }
  return `?${query}`;
};

/**
 * A Stage's main verb with where it plays (docs/design.md "Stage"): Play or Resume, then its destination in words ("on
 * this device"), which opens Play on's list of places from it. Without another device that can play it, the verb stands
 * alone.
 */
export function PlayPill({
  label,
  title,
  detail,
  thumbnail,
  verb,
  audioOnly,
  disabled,
  onClick,
  playOn,
  playOnDisabled,
  size,
  ...props
}: {
  label: string;
  /** What plays, for Play on's list and Choose where it plays. */
  title: string;
  detail?: string;
  thumbnail?: string;
  verb?: string;
  audioOnly?: boolean;
  disabled?: boolean;
  onClick: () => void;
  playOn?: (on: PlayOn) => unknown;
  playOnDisabled?: boolean;
  size?: "default" | "lg";
} & Omit<ComponentProps<typeof Button>, "onClick" | "size">) {
  const [open, setOpen] = useState(false);
  const { devices } = usePlayOn();
  const destination = usePlayDestination();
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Choose where it plays takes the focus as the list hands off to it, so the list doesn't return it to its control.
  const handedOff = useRef(false);
  const button = (
    <Button
      ref={trigger}
      variant="ghost"
      size={size}
      disabled={disabled || playOnDisabled}
      aria-haspopup="menu"
      aria-label={`${verb === "Resume" ? "Resume on" : "Play on"}. Now: ${destination.label}`}
      title={verb === "Resume" ? "Resume on" : "Play on"}
      className="min-w-0 shrink px-3 text-foreground"
    >
      <span className="truncate">{destination.label}</span>
      <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
    </Button>
  );
  const item = playOn && { title, detail, thumbnail, verb, audioOnly, onPlay: playOn };
  const done = (handOff?: boolean) => {
    handedOff.current = !!handOff;
    setOpen(false);
  };
  const returned = (event: Event) => {
    if (handedOff.current) event.preventDefault();
    handedOff.current = false;
  };
  const heading = verb === "Resume" ? "Resume on" : "Play on";
  return (
    <span data-play-pill className="inline-flex max-w-full min-w-0 items-center gap-1.5">
      <Button size={size} disabled={disabled} onClick={onClick} {...props}>
        <Play aria-hidden="true" className="fill-current" />
        {label}
      </Button>
      {item &&
        devices.length > 0 &&
        (desktop || isTvPresentation() ? (
          // A menu, so a keyboard or a remote walks its places as it walks an item's menu.
          <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
            {open && (
              <DropdownMenuContent
                align="start"
                side="bottom"
                collisionPadding={12}
                aria-label={heading}
                onCloseAutoFocus={returned}
                className="w-[19rem] p-1.5"
              >
                <PlaceRows
                  item={item}
                  from={() => trigger.current}
                  onDone={done}
                  heading={(text) => <DropdownMenuLabel key="heading">{text}</DropdownMenuLabel>}
                  separator={(key) => (
                    <DropdownMenuSeparator
                      key={`separator:${key}`}
                      className="my-1.5 bg-transparent"
                    />
                  )}
                  row={(key, onSelect, children) => (
                    <DropdownMenuItem key={key} onSelect={onSelect}>
                      {children}
                    </DropdownMenuItem>
                  )}
                />
              </DropdownMenuContent>
            )}
          </DropdownMenu>
        ) : (
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>{button}</SheetTrigger>
            <SheetContent
              side="bottom"
              aria-describedby={undefined}
              onCloseAutoFocus={returned}
              className={sheetList}
            >
              <SheetTitle className={sheetHeading}>{heading}</SheetTitle>
              <PlaceRows
                item={item}
                from={() => trigger.current}
                onDone={done}
                heading={() => null}
                separator={(key) => (
                  <Separator key={`separator:${key}`} className="my-1.5 bg-transparent" />
                )}
                row={(key, onSelect, children) => (
                  <Button key={key} variant="ghost" onClick={onSelect} className={sheetRow}>
                    {children}
                  </Button>
                )}
              />
            </SheetContent>
          </Sheet>
        ))}
    </span>
  );
}

/**
 * A phone's menu Sheet (here and RowMenu.tsx): its heading, rows and their notes keep to the page's gutter, each row's
 * fill reaching a little past it.
 */
export const sheetList =
  "max-h-[85dvh] gap-0 overflow-y-auto px-[calc(var(--gutter)-0.5rem)] pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]";
export const sheetHeading = "mb-2 px-2 pr-11 break-words";
export const sheetRow =
  "h-auto min-h-11 w-full min-w-0 justify-start rounded-md px-2 py-2.5 text-left font-normal whitespace-normal";
