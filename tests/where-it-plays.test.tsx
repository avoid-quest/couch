import { expect, mock, test } from "bun:test";

import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ClientSessionState } from "../src/client/session/session";
import type { SessionGateValue } from "../src/client/session/session-context";
import { present, standIn } from "./values.fixture";

const real = { ...(await import("@avoid.quest/ui")) };
type SheetProps = ComponentProps<typeof real.Sheet>;
const sheets: SheetProps[] = [];
const pressed = standIn<Parameters<NonNullable<SheetProps["onOpenChange"]>>[1]>(
  { reason: "close-press" }
);
void mock.module("@avoid.quest/ui", () => ({
  ...real,
  Sheet: (props: SheetProps) => {
    sheets.push(props);
    return real.Sheet(props);
  },
}));
const { DevicesButton } =
  await import("../src/client/sections/mixer/DevicesButton");
const { SessionGateContext } =
  await import("../src/client/session/gate-context");
const { choosesHere } = await import("../src/client/session/where-it-plays");
const { loadDeviceId } = await import("../src/client/session/device-id");
await loadDeviceId();

const devices = [
  { id: "mac", name: "Mac", online: true, volume: 50, muted: false },
  {
    id: "tv",
    name: "TV",
    online: true,
    volume: 50,
    muted: false,
    sharing: { audio: true, video: true },
  },
];
const waiting = (choosing: number, sharing = devices) =>
  ({
    playback: "p",
    player: { playbackId: null },
    outputs: [],
    queue: [
      { id: "e", title: "Mac · Screen", source: "live:s", liveSourceId: "s" },
    ],
    currentEntryId: "e",
    devices: sharing,
    playbacks: [
      {
        id: "p",
        title: "Mac · Screen",
        status: "paused",
        outputs: [],
        liveSourceId: "s",
        choosing,
      },
    ],
    liveSources: [
      {
        id: "s",
        deviceId: "mac",
        name: "Mac · Screen",
        audio: true,
        video: true,
      },
    ],
  }) as unknown as ClientSessionState;

test("a closed mixer stays closed when Now Playing replaces the mini player, and a new request opens it once", () => {
  let gate = {
    dismissedChooser: null as string | null,
    dismissChooser: (request: string) => {
      gate = { ...gate, dismissedChooser: request };
    },
  };
  const mount = (state: ClientSessionState, className?: string) => {
    sheets.length = 0;
    renderToStaticMarkup(
      <SessionGateContext.Provider value={gate as unknown as SessionGateValue}>
        <DevicesButton
          state={state}
          connected
          run={() => Promise.resolve(true)}
          className={className}
        />
      </SessionGateContext.Provider>
    );
    expect(sheets.length).toBe(1);
    return present(sheets[0]);
  };
  const mini = mount(waiting(1));
  expect(mini.open).toBe(true);
  present(mini.onOpenChange)(false, pressed);
  expect(mount(waiting(1), "size-11").open).toBe(false);
  expect(
    mount(
      waiting(
        1,
        devices.map((device) => ({ ...device, volume: 70 }))
      ),
      "size-11"
    ).open
  ).toBe(false);
  expect(mount(waiting(1)).open).toBe(false);
  const again = mount(waiting(2), "size-11");
  expect(again.open).toBe(true);
  present(again.onOpenChange)(false, pressed);
  expect(mount(waiting(2)).open).toBe(false);
});

test("only a successful Play whose destination is the playing source's publisher asks this window to choose", () => {
  const playing = {
    playback: "p",
    controlling: "tv",
    playbacks: [
      {
        id: "p",
        status: "playing",
        outputs: [{ deviceId: "tv", picture: true, sound: true }],
        liveSourceId: "s",
      },
    ],
    liveSources: waiting(0).liveSources,
  } as unknown as ClientSessionState;
  const before = {
    ...playing,
    playsOn: { deviceId: "mac" },
  } as ClientSessionState;
  const play = { type: "playLive", sourceId: "s" } as const;
  expect(choosesHere({ ...play, deviceId: "mac" }, playing, playing)).toBe(
    true
  );
  expect(choosesHere(play, before, playing)).toBe(true);
  expect(choosesHere(play, playing, playing)).toBe(false);
  expect(choosesHere({ ...play, deviceId: "tv" }, before, playing)).toBe(false);
  expect(
    choosesHere({ ...play, deviceId: "mac", playNow: false }, before, playing)
  ).toBe(false);
  expect(choosesHere({ ...play, deviceId: "mac" }, before, waiting(4))).toBe(
    false
  );
  expect(
    choosesHere({ ...play, deviceId: "mac" }, before, {
      ...playing,
      playback: "q",
    } as ClientSessionState)
  ).toBe(false);
  expect(choosesHere({ ...play, deviceId: "mac" }, before, null)).toBe(false);
});

test("with shared requests off, a waiting source opens only in the window that pressed Play, including Up next", () => {
  const state = waiting(0);
  expect(
    choosesHere(
      { type: "playLive", sourceId: "s" },
      { ...state, playsOn: { deviceId: "mac" } },
      state
    )
  ).toBe(true);
  expect(choosesHere({ type: "play", entryId: "e" }, state, state)).toBe(true);
  expect(
    choosesHere({ type: "play", entryId: "different" }, state, state)
  ).toBe(false);
  const mount = (
    requestedChooser: string | null,
    dismissedChooser: string | null = null
  ) => {
    sheets.length = 0;
    const gate = {
      requestedChooser,
      dismissedChooser,
      dismissChooser: () => {},
    } as unknown as SessionGateValue;
    renderToStaticMarkup(
      <SessionGateContext.Provider value={gate}>
        <DevicesButton
          state={state}
          connected
          run={() => Promise.resolve(true)}
        />
      </SessionGateContext.Provider>
    );
    return present(sheets[0]).open;
  };
  expect(mount(null)).toBe(false);
  expect(mount("p:here:1")).toBe(true);
  expect(mount("p:here:1", "p:here:1")).toBe(false);
  expect(mount("p:here:2", "p:here:1")).toBe(true);
});
