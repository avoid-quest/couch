import { useContext, useRef, useState } from "react";
import { SlidersVertical, X } from "lucide-react";
import { Button, SheetClose, lazyPart, useIsDesktop } from "@avoid.quest/ui";
import { DeviceIcon } from "@/components/DeviceIcon";
import { LoadBoundary } from "@/components/LoadBoundary";
import { MediaArtwork } from "@/components/MediaArtwork";
import { NoticePlace } from "@/sections/shell/NoticeLine";
import { Pane } from "@/components/Pane";
import { PlaybackTransport } from "@/components/PlaybackTransport";
import { shownPlace } from "@/components/place";
import { cn } from "@/lib/utils";
import { adjust, sliders } from "@/navigation";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import { SessionGateContext } from "@/session/gate-context";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import { chooserFor, chooserRequest, choosesPlace, reopens } from "@/session/where-it-plays";
import { useWideDesktop } from "@/useRoom";
import type { Action } from "../../../shared/protocol";
import { parentOf, type View } from "./parts";

const Mixer = lazyPart(() => import("./Mixer").then((loaded) => ({ default: loaded.Mixer })));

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
  const isDesktop = useIsDesktop(),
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
  // Beside what plays it is a sign: where that is stands in the bar's line, and here as its name. Alone it says the place.
  const isSign = !label && (isPlaying || named);
  const trigger = (
    <Button
      ref={button}
      variant={label ? "secondary" : "ghost"}
      size={isSign ? "icon" : "default"}
      className={cn("min-w-0", !label && !isSign && "max-w-52 px-2.5", className)}
      aria-label={`Devices: ${place}`}
      title={`Devices: ${place}`}
      onPointerEnter={Mixer.preload}
      onFocus={Mixer.preload}
    >
      {isSign ? (
        <SlidersVertical aria-hidden="true" />
      ) : (
        <DeviceIcon device={state.devices?.find((device) => device.id === id)} />
      )}
      {!isSign && <span className="truncate">{label ?? place}</span>}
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
  const isOver = tv || isDesktop;
  return (
    <Pane
      ref={panel}
      trigger={trigger}
      anchor={button}
      open={open}
      onOpenChange={onOpenChange}
      title="Devices"
      initialFocus={initialFocus}
      // It covers a phone's bar, so it has the bar's rows: Couch's line and what plays stay while the devices scroll.
      head={
        isPlaying ? (
          <>
            <NoticePlace />
            <Playing
              state={state}
              connected={connected}
              run={run}
              place={place}
              asksHere={!isRemote}
            />
          </>
        ) : (
          "own"
        )
      }
    >
      {!isOver && !isPlaying && <NoticePlace />}
      {open && mixer(!isOver || tv || !isWide)}
      {(!isOver || elsewhere) && others}
    </Pane>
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
      <MediaArtwork {...artwork} whole className="aspect-square w-11 rounded-sm" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-body font-medium">{title}</span>
        <span className="truncate text-meta text-muted-foreground">{place}</span>
      </span>
      <PlaybackTransport state={state} connected={connected} run={run} asksHere={asksHere} />
      <SheetClose
        render={<Button variant="ghost" size="icon" className="-mr-2.5" />}
        aria-label="Close"
        title="Close"
      >
        <X aria-hidden="true" />
      </SheetClose>
    </div>
  );
}
