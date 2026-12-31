import { useContext, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@avoid.quest/ui";
import { DeviceIcon } from "@/components/DeviceIcon";
import { lazyNamed, LoadBoundary } from "@/components/LazyPart";
import { MediaArtwork } from "@/components/MediaArtwork";
import { NoticePlace } from "@/sections/shell/NoticeLine";
import { PlaybackTransport, toolPanel } from "@/components/PlaybackTransport";
import { shownPlace } from "@/components/place";
import { cn } from "@/lib/utils";
import { adjust, sliders } from "@/navigation";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import { SessionGateContext } from "@/session/gate-context";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { chooserFor, chooserRequest, choosesPlace, reopens } from "@/session/where-it-plays";
import { useDesktop, useWideDesktop } from "@/useDesktop";
import type { Action } from "../../../shared/protocol";
import { parentOf, type View } from "./parts";

const Mixer = lazyNamed(
  () => import("./Mixer"),
  (loaded) => loaded.Mixer,
);

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  className?: string;
  /** In place of where it plays. */
  label?: string;
  /** In the player that a Remote opened: Stop there is the TV's, and what else plays isn't its matter. */
  isRemote?: boolean;
  /** By its name on a phone too, where a row has the room. */
  named?: boolean;
  /** What else plays stands under the devices too: the player has no header for it. */
  elsewhere?: boolean;
};

/** Where it plays, by name; on a phone only a sign of it. A press opens the mixer: over the button, or from below there. */
export function DevicesButton(props: Props) {
  // Another playback starts closed, with its own order.
  return <Panel key={props.state.playback} {...props} />;
}

function Panel({
  state,
  connected,
  run,
  className,
  label,
  isRemote = false,
  elsewhere = false,
  named = false,
}: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const tv = isTvPresentation();
  const isDesktop = useDesktop(),
    isWide = useWideDesktop();
  // The session remembers the request that was closed, so the now-playing bar and the player each open for it at most
  // once. Core's request opens every window that looks at the playback; this window's own opens only here.
  const gate = useContext(SessionGateContext);
  const [opened, setOpened] = useState(false);
  const requested = chooserFor(
    chooserRequest(state),
    state.playback ?? null,
    gate?.requestedChooser,
  );
  const open = opened || reopens(gate?.dismissedChooser ?? null, requested);
  const [view, setView] = useState<View>("devices");
  // Taken as it opens: whoever switches the last device off there finds the switches still.
  const chooses = choosesPlace(state, tv);
  const [openedToChoose, setOpenedToChoose] = useState(false);
  const change = (next: boolean) => {
    setOpened(next);
    if (next) {
      setOpenedToChoose(chooses);
      return;
    }
    if (requested) gate?.dismissChooser(requested);
    setView("devices");
  };
  const { id, name: place } = shownPlace(state);
  const isPlaying = state.queue.some((entry) => entry.id === state.currentEntryId);
  // A phone's bar says the place itself.
  const isSign = isPlaying && !label && !named;
  const trigger = (
    <Button
      ref={button}
      variant="secondary"
      className={cn(
        "min-w-0",
        !label && "max-w-52",
        isSign &&
          "max-sm:size-(--player-target) max-sm:bg-transparent max-sm:px-0 max-sm:[&_svg]:size-5",
        className,
      )}
      aria-label={`Devices: ${place}`}
      title={`Devices: ${place}`}
      onPointerEnter={Mixer.preload}
      onFocus={Mixer.preload}
    >
      <DeviceIcon device={state.devices?.find((device) => device.id === id)} />
      <span className={cn("truncate", isSign && "max-sm:hidden")}>{label ?? place}</span>
    </Button>
  );
  // Back leaves a page of the mixer first.
  const onOpenChange = (next: boolean, details: { reason: string; cancel: () => void }) => {
    if (!next && view !== "devices" && details.reason === "escape-key") {
      details.cancel();
      setView(parentOf(view));
    } else change(next);
  };
  // It opens on a volume, never on a control that changes where it plays, or on what is chosen. A remote's Left and Right
  // move the volume at once.
  const initialFocus = () => {
    const slider = panel.current?.querySelector<HTMLElement>(sliders);
    // A volume among other tools waits for OK otherwise (navigation.ts); a device's own doesn't.
    if (tv && slider?.closest("[data-volume]")) adjust(slider);
    return slider ?? panel.current?.querySelector<HTMLElement>("[data-chosen]") ?? true;
  };
  const mixer = (volume: boolean) => (
    <LoadBoundary title="Devices didn't load">
      <Mixer
        state={state}
        connected={connected}
        run={run}
        view={view}
        onView={setView}
        volume={volume}
        choosesPlace={openedToChoose && chooses}
        onClose={() => change(false)}
      />
    </LoadBoundary>
  );
  const others = view === "devices" && !isRemote && (
    <div className="mt-2 border-t pt-2 empty:hidden">
      <PlayingNow titled={false} />
    </div>
  );
  if (tv || isDesktop)
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger render={trigger} />
        {open && (
          <PopoverContent
            ref={panel}
            {...toolPanel(button.current)}
            aria-label="Devices"
            initialFocus={initialFocus}
            // As high as the room over the bar, or it would open beside the button instead.
            className="max-h-[min(44rem,calc(100dvh/var(--interface-scale)-var(--bottom-bar,6rem)-var(--player-top,0px)-1.5rem))] w-[min(23rem,calc(100vw-2rem))] gap-0 overflow-y-auto overscroll-contain p-3"
          >
            {mixer(tv || !isWide)}
            {elsewhere && others}
          </PopoverContent>
        )}
      </Popover>
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger render={trigger} />
      <SheetContent
        ref={panel}
        side="bottom"
        initialFocus={initialFocus}
        showCloseButton={!isPlaying}
        className={cn(
          "items-center gap-0 overflow-y-auto rounded-t-lg bg-background px-(--gutter) pb-8",
          !isPlaying && "pt-3",
        )}
      >
        <SheetTitle className="sr-only">Devices</SheetTitle>
        <div className="grid w-full max-w-xl gap-2">
          {/* It covers the bar, so it has the bar's rows: Couch's line and what plays stay while the devices scroll. */}
          <div className="sticky top-0 z-10 -mx-1 min-w-0 bg-background px-1 has-[>:only-child:empty]:hidden">
            <NoticePlace />
            {isPlaying && (
              <Playing
                state={state}
                connected={connected}
                run={run}
                place={place}
                asksHere={!isRemote}
              />
            )}
          </div>
          {open && mixer(true)}
          {others}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** What plays, over the mixer on a phone, which covers the bar. */
function Playing({
  state,
  connected,
  run,
  place,
  asksHere,
}: Pick<Props, "state" | "connected" | "run"> & { place: string; asksHere: boolean }) {
  const { title, artwork } = useWhatPlays();
  return (
    <div data-nav-row className="flex min-h-14 items-center gap-3 pt-3 pb-1">
      <MediaArtwork
        {...artwork}
        className="aspect-square h-11 w-auto max-w-20 shrink-0 rounded-sm object-contain [&:is(img)]:aspect-auto"
      />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-body font-medium">{title}</span>
        <span className="truncate text-meta text-muted-foreground">{place}</span>
      </span>
      <PlaybackTransport
        state={state}
        connected={connected}
        run={run}
        asksHere={asksHere}
        skips={false}
      />
      <SheetClose
        render={<Button variant="ghost" size="icon-lg" className="-mr-2.5" />}
        aria-label="Close"
        title="Close"
      >
        <X aria-hidden="true" />
      </SheetClose>
    </div>
  );
}
