import { Button, SheetClose, lazyPart, useIsDesktop } from "@avoid.quest/ui";
import { SlidersVertical, X } from "lucide-react";
import { useContext, useRef, useState } from "react";

import { DeviceIcon } from "@/components/DeviceIcon";
import { LoadBoundary } from "@/components/LoadBoundary";
import { MediaArtwork } from "@/components/MediaArtwork";
import { Pane } from "@/components/Pane";
import { shownPlace } from "@/components/place";
import { PlaybackTransport } from "@/components/PlaybackTransport";
import { cn } from "@/lib/utils";
import { adjust, sliders } from "@/navigation";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { NoticePlace } from "@/sections/shell/NoticeLine";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import { SessionGateContext } from "@/session/gate-context";
import { isTvPresentation } from "@/session/presentation";
import type { ClientSessionState } from "@/session/session";
import {
  chooserFor,
  chooserRequest,
  choosesPlace,
  reopens,
} from "@/session/where-it-plays";
import { useWideDesktop } from "@/useRoom";

import type { Action } from "../../../shared/protocol";
import { parentOf, type View } from "./parts";

const Mixer = lazyPart(() =>
  import("./Mixer").then((loaded) => ({ default: loaded.Mixer }))
);

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  className?: string;
  label?: string;
  isRemote?: boolean;
  named?: boolean;
  elsewhere?: boolean;
};

function Playing({
  state,
  connected,
  run,
  place,
  asksHere,
}: Pick<Props, "state" | "connected" | "run"> & {
  place: string;
  asksHere: boolean;
}) {
  const { title, artwork } = useWhatPlays();
  return (
    <div data-nav-row className="flex min-h-14 items-center gap-3 pt-3 pb-1">
      <MediaArtwork
        {...artwork}
        whole
        corners="sm"
        className="aspect-square w-11"
      />
      <span className="grid min-w-0 flex-1">
        <span className="text-body truncate font-medium">{title}</span>
        <span className="text-meta text-muted-foreground truncate">
          {place}
        </span>
      </span>
      <PlaybackTransport
        state={state}
        connected={connected}
        run={run}
        asksHere={asksHere}
      />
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

function DevicesTriggerContent({
  state,
  id,
  place,
  label,
  isSign,
}: {
  state: ClientSessionState;
  id?: string;
  place: string;
  label?: string;
  isSign: boolean;
}) {
  return (
    <>
      {isSign ? (
        <SlidersVertical aria-hidden="true" />
      ) : (
        <DeviceIcon
          device={state.devices?.find((device) => device.id === id)}
        />
      )}
      {!isSign && <span className="truncate">{label ?? place}</span>}
    </>
  );
}

const devicesPanelLayout = (
  label: string | undefined,
  isPlaying: boolean,
  named: boolean,
  tv: boolean,
  isDesktop: boolean,
  isWide: boolean,
  view: View,
  isRemote: boolean,
  elsewhere: boolean
) => {
  const isSign = !label && (isPlaying || named);
  const isOver = tv || isDesktop;
  const showVolume = !isOver || tv || !isWide;
  const showOthers = view === "devices" && !isRemote && (!isOver || elsewhere);
  return { isSign, isOver, showVolume, showOthers };
};

function PaneHead({
  isPlaying,
  state,
  connected,
  run,
  place,
  isRemote,
}: {
  isPlaying: boolean;
  state: ClientSessionState;
  connected: boolean;
  run: Props["run"];
  place: string;
  isRemote: boolean;
}) {
  if (!isPlaying) return null;
  return (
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
  );
}

const focusPanelControl = (
  container: HTMLDivElement | null,
  tv: boolean
): HTMLElement | true => {
  const slider = container?.querySelector<HTMLElement>(sliders);
  if (tv && slider?.closest("[data-volume]")) adjust(slider);
  return (
    slider ?? container?.querySelector<HTMLElement>("[data-chosen]") ?? true
  );
};

function useDevicesPanelState(state: ClientSessionState, tv: boolean) {
  const gate = useContext(SessionGateContext);
  const [opened, setOpened] = useState(false);
  const requested = chooserFor(
    chooserRequest(state),
    state.playback ?? null,
    gate?.requestedChooser
  );
  const open = opened || reopens(gate?.dismissedChooser ?? null, requested);
  const [view, setView] = useState<View>("devices");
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
  const onOpenChange = (
    next: boolean,
    details: { reason: string; cancel: () => void }
  ) => {
    if (!next && view !== "devices" && details.reason === "escape-key") {
      details.cancel();
      setView(parentOf(view));
    } else change(next);
  };
  return {
    open,
    view,
    setView,
    choosingPlace: openedToChoose && chooses,
    change,
    onOpenChange,
  };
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
  const { open, view, setView, choosingPlace, change, onOpenChange } =
    useDevicesPanelState(state, tv);
  const { id, name: place } = shownPlace(state);
  const isPlaying = state.queue.some(
    (entry) => entry.id === state.currentEntryId
  );
  const { isSign, isOver, showVolume, showOthers } = devicesPanelLayout(
    label,
    isPlaying,
    named,
    tv,
    isDesktop,
    isWide,
    view,
    isRemote,
    elsewhere
  );
  return (
    <Pane
      ref={panel}
      trigger={
        <Button
          ref={button}
          variant={label ? "secondary" : "ghost"}
          size={isSign ? "icon" : "default"}
          className={cn(
            "min-w-0",
            // oxlint-disable-next-line shadcn/no-restyle -- Its name lines up with the signs beside it.
            !label && !isSign && "max-w-52 px-2.5",
            className
          )}
          aria-label={`Devices: ${place}`}
          title={`Devices: ${place}`}
          onPointerEnter={Mixer.preload}
          onFocus={Mixer.preload}
        >
          <DevicesTriggerContent
            state={state}
            id={id}
            place={place}
            label={label}
            isSign={isSign}
          />
        </Button>
      }
      anchor={button}
      open={open}
      onOpenChange={onOpenChange}
      title="Devices"
      initialFocus={() => focusPanelControl(panel.current, tv)}
      head={
        isPlaying ? (
          <PaneHead
            isPlaying={isPlaying}
            state={state}
            connected={connected}
            run={run}
            place={place}
            isRemote={isRemote}
          />
        ) : (
          "own"
        )
      }
    >
      {!isOver && !isPlaying && <NoticePlace />}
      {open && (
        <LoadBoundary title="Devices didn't load">
          <Mixer
            state={state}
            connected={connected}
            run={run}
            view={view}
            onView={setView}
            volume={showVolume}
            choosesPlace={choosingPlace}
            onClose={() => change(false)}
          />
        </LoadBoundary>
      )}
      {showOthers && (
        <div className="mt-2 border-t pt-2 empty:hidden">
          <PlayingNow titled={false} />
        </div>
      )}
    </Pane>
  );
}

export function DevicesButton(props: Props) {
  return <Panel key={props.state.playback} {...props} />;
}
