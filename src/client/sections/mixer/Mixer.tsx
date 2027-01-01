import { Button, lazyPart } from "@avoid.quest/ui";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { LoadBoundary } from "@/components/LoadBoundary";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { adjust, sliders } from "@/navigation";
import { deviceId } from "@/session/device-id";
import { groupAmong } from "@/session/play-ways";
import { isTvPresentation } from "@/session/presentation";
import { picker } from "@/session/where-it-plays";

import type { Action } from "../../../shared/protocol";
import { DeviceList } from "./DeviceList";
import { Device, Here, InSync } from "./DeviceRow";
import { Groups } from "./Groups";
import {
  pageLine,
  parentOf,
  rowName,
  type MixerProps,
  type View,
} from "./parts";
import { PlaceList } from "./PlaceList";

const SoundPage = lazyPart(() =>
  import("./SoundPage").then((loaded) => ({ default: loaded.SoundPage }))
);
const DevicePage = lazyPart(() =>
  import("./SoundPage").then((loaded) => ({ default: loaded.DevicePage }))
);

const depthOf = (view: View): number =>
  view === "devices" ? 0 : 1 + depthOf(parentOf(view));

function usePages(view: View) {
  const mixer = useRef<HTMLDivElement>(null);
  const last = useRef(view);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes with the page of the mixer that is shown.
  useEffect(() => {
    const before = last.current;
    last.current = view;
    if (before === view) return;
    if (depthOf(view) > depthOf(before)) {
      mixer.current
        ?.closest('[data-slot="popover-content"], [data-slot="sheet-content"]')
        ?.scrollTo(0, 0);
      mixer.current
        ?.querySelector<HTMLElement>("[data-page-back]")
        ?.focus({ preventScroll: true });
      return;
    }
    const opened = typeof before === "object" ? before.device : before;
    mixer.current
      ?.querySelector<HTMLElement>(
        `[data-page-at]:not([hidden]) [data-opens="${opened}"]`
      )
      ?.focus();
  }, [view]);
  return mixer;
}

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
  const run = (action: Action) =>
    send(
      state.playback &&
        (action.type === "output" ||
          action.type === "solo" ||
          action.type === "arrange" ||
          action.type === "inSync")
        ? { ...action, playbackId: state.playback }
        : action
    );
  const props = { state, connected, run };
  const pages = usePages(view);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The panel opens around this, and the first fader takes the focus from it.
  useEffect(() => {
    const panel = pages.current?.closest<HTMLElement>(
      '[data-slot="popover-content"], [data-slot="sheet-content"]'
    );
    if (!panel || document.activeElement !== panel) return;
    const frame = requestAnimationFrame(() => {
      const slider = panel.querySelector<HTMLElement>(sliders);
      if (isTvPresentation() && slider?.closest("[data-volume]"))
        adjust(slider);
      const target =
        slider ?? panel.querySelector<HTMLElement>("[data-chosen]");
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [pages]);
  const { choose, inSync, rows } = picker(
    choosesPlace ? { ...state, playback: null, outputs: [] } : state,
    { here: deviceId() }
  );
  if (choosesPlace)
    return (
      <div ref={pages}>
        <PlaceList {...props} rows={rows} onChosen={onClose} />
      </div>
    );
  const row =
    typeof view === "object"
      ? rows.find((item) => item.device.id === view.device)
      : undefined;
  const sounding = rows.filter((item) => item.output && item.level.sound);
  const ids = (state.outputs ?? []).map((output) => output.deviceId);
  const playsInGroup = !!groupAmong(state, ids);
  const isList = view === "devices" || (typeof view === "object" && !row);
  return (
    <div ref={pages} className="grid">
      <div data-page-at hidden={!isList} onPointerEnter={DevicePage.preload}>
        {choose && (
          <p className="text-body px-1 py-2 [overflow-wrap:anywhere]">
            {choose}
          </p>
        )}
        {volume && sounding.length > 1 && !playsInGroup && (
          <div data-nav-row>
            <PlaybackVolume
              {...props}
              showValue={false}
              className="-ml-1.5 pr-1"
            />
          </div>
        )}
        <Groups {...props} />
        <Here {...props} rows={rows} />
        <DeviceList rows={rows}>
          {(item) => (
            <Device
              {...props}
              row={item}
              onOpen={() => onView({ device: item.device.id, from: "devices" })}
            />
          )}
        </DeviceList>
        <div className="mt-2 grid border-t pt-2">
          {inSync !== undefined && <InSync {...props} inSync={inSync} />}
          <Button
            variant="ghost"
            data-opens="sound"
            className={pageLine}
            onPointerEnter={SoundPage.preload}
            onFocus={SoundPage.preload}
            onClick={() => onView("sound")}
          >
            <SlidersHorizontal
              aria-hidden="true"
              className="text-muted-foreground size-5"
            />
            <span className="flex-1">Sound</span>
            <ChevronRight
              aria-hidden="true"
              className="text-muted-foreground size-4.5"
            />
          </Button>
        </div>
      </div>
      {view === "sound" && (
        <Page title="Sound" onBack={() => onView("devices")}>
          <LoadBoundary title="Sound didn't load">
            <SoundPage
              {...props}
              rows={rows}
              onDevice={(device) => onView({ device, from: "sound" })}
            />
          </LoadBoundary>
        </Page>
      )}
      {row && (
        <Page title={rowName(row)} onBack={() => onView(parentOf(view))}>
          <LoadBoundary title="Device settings didn't load">
            <DevicePage {...props} row={row} />
          </LoadBoundary>
        </Page>
      )}
    </div>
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
  return (
    <section data-page-at aria-label={title} className="grid gap-1">
      <div data-nav-row>
        <button
          data-page-back
          type="button"
          aria-label={`Back from ${title}`}
          className="text-body flex min-h-11 items-center gap-1 rounded-md pr-4 text-left font-semibold"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" className="size-5 shrink-0" />
          {title}
        </button>
      </div>
      {children}
    </section>
  );
}
