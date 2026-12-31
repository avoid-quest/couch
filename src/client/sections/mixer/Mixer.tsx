import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { deviceId } from "@/session/device-id";
import { picker } from "@/session/where-it-plays";
import type { Action } from "../../../shared/protocol";
import { DeviceList } from "./DeviceList";
import { Device, Here, InSync } from "./DeviceRow";
import { PlaceList } from "./PlaceList";
import { DevicePage, SoundPage } from "./SoundPage";
import { pageLine, rowName, type MixerProps } from "./parts";

/** The list of devices, the Sound page, or the page of one device. */
export type View = "devices" | "sound" | { device: string };
export const parentOf = (view: View): View => (typeof view === "object" ? "sound" : "devices");

/**
 * Which devices play, what each plays of it and how loud, for one playback. What is rare is a press further, under
 * Sound. The rules are the session's (where-it-plays.ts).
 */
export function Mixer({
  state,
  connected,
  run: send,
  view,
  onView,
  volume,
  choosesPlace,
  onClose,
}: MixerProps & {
  view: View;
  onView: (view: View) => void;
  volume: boolean;
  choosesPlace: boolean;
  onClose: () => void;
}) {
  // Another window may take this one elsewhere meanwhile, so what the mixer changes names its playback.
  const run = (action: Action) =>
    send(
      state.playback &&
        (action.type === "output" || action.type === "solo" || action.type === "inSync")
        ? { ...action, playbackId: state.playback }
        : action,
    );
  const props = { state, connected, run };
  // Back from Sound, the focus is on it again.
  const sound = useRef<HTMLButtonElement>(null);
  const wasInside = useRef(false);
  useEffect(() => {
    if (view === "devices" && wasInside.current) sound.current?.focus({ preventScroll: true });
    wasInside.current = view !== "devices";
  }, [view]);
  const { choose, inSync, rows } = picker(state, { here: deviceId() });
  if (choosesPlace) return <PlaceList {...props} rows={rows} onChosen={onClose} />;
  const row =
    typeof view === "object" ? rows.find((item) => item.device.id === view.device) : undefined;
  if (row)
    return (
      <Page key={row.device.id} title={rowName(row)} onBack={() => onView("sound")}>
        <DevicePage row={row} connected={connected} run={run} />
      </Page>
    );
  if (view !== "devices")
    return (
      <Page key="sound" title="Sound" onBack={() => onView("devices")}>
        <SoundPage {...props} rows={rows} onDevice={(device) => onView({ device })} />
      </Page>
    );
  const sounding = rows.filter((item) => item.output && item.level.sound);
  return (
    <>
      {choose && <p className="px-1 py-2 text-body [overflow-wrap:anywhere]">{choose}</p>}
      {/* Where the bar has no volume of its own. With one device its own is the same. */}
      {volume && sounding.length > 1 && (
        <div data-nav-row>
          <PlaybackVolume {...props} showValue={false} className="-ml-1.5 pr-1" />
        </div>
      )}
      <Here {...props} rows={rows} />
      <DeviceList rows={rows}>{(item) => <Device {...props} row={item} />}</DeviceList>
      <div className="mt-2 grid border-t pt-2">
        {inSync !== undefined && <InSync {...props} inSync={inSync} />}
        <Button ref={sound} variant="ghost" className={pageLine} onClick={() => onView("sound")}>
          <SlidersHorizontal aria-hidden="true" className="size-5 text-muted-foreground" />
          <span className="flex-1">Sound</span>
          <ChevronRight aria-hidden="true" className="size-4.5 text-muted-foreground" />
        </Button>
      </div>
    </>
  );
}

function Page({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: ReactNode;
}) {
  // What was pressed is gone, so the focus goes to what leads back.
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus({ preventScroll: true }), []);
  return (
    <section aria-label={title} className="grid gap-1">
      <div data-nav-row>
        <button
          ref={back}
          type="button"
          aria-label={`Back from ${title}`}
          className="flex min-h-11 items-center gap-1 rounded-full pr-4 text-body font-semibold"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" className="size-5" />
          {title}
        </button>
      </div>
      {children}
    </section>
  );
}
