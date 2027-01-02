import "./dom.fixture";
import { expect, test } from "bun:test";

import { CouchPlayer } from "../src/client/components/CouchPlayer";
import { DevicesButton } from "../src/client/sections/mixer/DevicesButton";
import { loadDeviceId } from "../src/client/session/device-id";
import type { ClientSessionState } from "../src/client/session/session";
import { choosesHere } from "../src/client/session/where-it-plays";
import {
  draw,
  find,
  network,
  pageWidth,
  press,
  shown,
  until,
} from "./drawn.fixture";
import { standIn } from "./values.fixture";

await loadDeviceId();
pageWidth(390);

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
  standIn<ClientSessionState>({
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
  });

type Chooser = { dismissed: string | null; requested?: string | null };
const run = () => Promise.resolve(true);
const mixer = (
  state: ClientSessionState,
  chooser: Chooser,
  isPlayer = false
) => {
  return draw(
    <CouchPlayer state={state} run={run}>
      <DevicesButton
        state={state}
        connected
        run={run}
        className={isPlayer ? "size-11" : undefined}
      />
    </CouchPlayer>,
    {
      gate: {
        state,
        dismissedChooser: chooser.dismissed,
        requestedChooser: chooser.requested ?? null,
        dismissChooser: (request) => {
          chooser.dismissed = request;
        },
      },
    }
  );
};
const isOpen = () => !!shown("dialog", "Devices");

test("a closed mixer stays closed when Now Playing replaces the mini player, and a new request opens it once", async () => {
  using _web = network();
  const chooser: Chooser = { dismissed: null };
  const opens = async (state: ClientSessionState, isPlayer?: boolean) => {
    await using _page = await mixer(state, chooser, isPlayer);
    return isOpen();
  };
  const opensAndCloses = async (state: ClientSessionState) => {
    const before = chooser.dismissed;
    await using _page = await mixer(state, chooser);
    expect(isOpen()).toBe(true);
    await press(await find("button", "Close"));
    await until(() => chooser.dismissed !== before, "dismissed request");
  };
  await opensAndCloses(waiting(1));
  expect(await opens(waiting(1), true)).toBe(false);
  const louder = devices.map((device) => ({ ...device, volume: 70 }));
  expect(await opens(waiting(1, louder), true)).toBe(false);
  expect(await opens(waiting(1))).toBe(false);
  expect(await opens(waiting(2), true)).toBe(true);
  await opensAndCloses(waiting(2));
  expect(await opens(waiting(2))).toBe(false);
});

test("only a successful Play whose destination is the playing source's publisher asks this window to choose", () => {
  const playing = standIn<ClientSessionState>({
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
  });
  const before: ClientSessionState = {
    ...playing,
    playsOn: { deviceId: "mac" },
  };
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
    })
  ).toBe(false);
  expect(choosesHere({ ...play, deviceId: "mac" }, before, null)).toBe(false);
});

test("with shared requests off, a waiting source opens only in the window that pressed Play, including Up next", async () => {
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
  using _web = network();
  const opens = async (
    requested: string | null,
    dismissed: string | null = null
  ) => {
    await using _page = await mixer(state, { requested, dismissed });
    return isOpen();
  };
  expect(await opens(null)).toBe(false);
  expect(await opens("p:here:1")).toBe(true);
  expect(await opens("p:here:1", "p:here:1")).toBe(false);
  expect(await opens("p:here:2", "p:here:1")).toBe(true);
});
