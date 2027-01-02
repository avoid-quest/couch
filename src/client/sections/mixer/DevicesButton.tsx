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
  const { id, name: place } = shownPlace(state);
  const isPlaying = state.queue.some(
    (entry) => entry.id === state.currentEntryId
  );
  const isSign = !label && (isPlaying || named);
  const trigger = (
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
      {isSign ? (
        <SlidersVertical aria-hidden="true" />
      ) : (
        <DeviceIcon
          device={state.devices?.find((device) => device.id === id)}
        />
      )}
      {!isSign && <span className="truncate">{label ?? place}</span>}
    </Button>
  );
  const onOpenChange = (
    next: boolean,
    details: { reason: string; cancel: () => void }
  ) => {
    if (!next && view !== "devices" && details.reason === "escape-key") {
      details.cancel();
      setView(parentOf(view));
    } else change(next);
  };
  const initialFocus = () => {
    const slider = panel.current?.querySelector<HTMLElement>(sliders);
    if (tv && slider?.closest("[data-volume]")) adjust(slider);
    return (
      slider ??
      panel.current?.querySelector<HTMLElement>("[data-chosen]") ??
      true
    );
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

export function DevicesButton(props: Props) {
  return <Panel key={props.state.playback} {...props} />;
}
