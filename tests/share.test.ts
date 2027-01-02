import { describe, expect, test } from "bun:test";

import {
  firstTargets,
  shareKinds,
  shareRows,
  shareTargets,
  shareTitle,
  switchActions,
  viewersOf,
} from "../src/client/sections/share/share";
import { routeOf } from "../src/client/session/live-route";
import type { ClientSessionState } from "../src/client/session/session";
import type { LiveSource } from "../src/shared/live-input";
import type {
  Action,
  DeviceSummary,
  PlaybackSummary,
} from "../src/shared/protocol";
import { present, standIn, playing } from "./values.fixture";

const device = (
  id: string,
  extra: Partial<DeviceSummary> = {}
): DeviceSummary => ({
  id,
  name: id,
  online: true,
  volume: 40,
  muted: false,
  sharing: { audio: true, video: true },
  ...extra,
});

describe("Play on", () => {
  test("offers every other online device that lets others use its screen or speakers", () => {
    const state = standIn<ClientSessionState>({
      devices: [
        device("here"),
        device("tv"),
        device("away", { online: false }),
        device("phone", { sharing: { audio: false, video: false } }),
        device("speaker", { sharing: { audio: true, video: false } }),
      ],
    });
    expect(shareTargets(state, "here").map((item) => item.id)).toEqual([
      "tv",
      "speaker",
    ]);
  });
});

const plays = (running?: true) =>
  standIn<Partial<ClientSessionState>>({
    playbacks: [
      {
        id: "film",
        running,
        outputs: [{ deviceId: "tv", picture: true, sound: true }],
      },
    ],
  });
describe("Play on, before anybody chooses", () => {
  const [screen, , sound] = shareKinds;
  const tv = device("tv", { tv: true });
  const home = (extra: Partial<ClientSessionState>) => ({
    ...standIn<ClientSessionState>({
      devices: [device("here"), device("kitchen"), tv],
    }),
    ...extra,
  });
  const kitchen: Partial<ClientSessionState> = {
    playsOn: { deviceId: "kitchen" },
  };

  test("is where Play goes", () => {
    expect(firstTargets(home(kitchen), present(screen), "here")).toEqual([
      "kitchen",
    ]);
    expect(firstTargets(home(kitchen), present(sound), "here")).toEqual([
      "kitchen",
    ]);
  });

  test("is else the TV for a picture, but never one that plays something", () => {
    expect(firstTargets(home({}), present(screen), "here")).toEqual(["tv"]);
    expect(firstTargets(home({}), present(sound), "here")).toEqual([]);
    expect(firstTargets(home(plays()), present(screen), "here")).toEqual([
      "tv",
    ]);
    expect(firstTargets(home(plays(true)), present(screen), "here")).toEqual(
      []
    );
    const busy: Partial<ClientSessionState> = {
      ...plays(true),
      playsOn: { deviceId: "tv" },
    };
    expect(firstTargets(home(busy), present(screen), "here")).toEqual([]);
  });
});

describe("who's watching", () => {
  const state = standIn<ClientSessionState>({
    devices: [
      device("here"),
      device("tv"),
      device("kitchen"),
      device("bedroom"),
    ],
    playbacks: [
      {
        id: "a",
        title: null,
        status: "playing",
        liveSourceId: "s",
        outputs: [
          { deviceId: "tv", picture: true, sound: true },
          { deviceId: "kitchen", picture: false, sound: true },
        ],
      },
      {
        id: "b",
        title: null,
        status: "playing",
        liveSourceId: "s",
        outputs: [
          {
            deviceId: "bedroom",
            picture: true,
            sound: false,
            state: "relayed",
          },
        ],
      },
      {
        id: "c",
        title: null,
        status: "playing",
        outputs: [{ deviceId: "here", picture: true, sound: true }],
      },
    ],
  });

  test("lists every device the share plays on, across playbacks", () => {
    expect(viewersOf(state, "s").map((viewer) => viewer.device.id)).toEqual([
      "tv",
      "kitchen",
      "bedroom",
    ]);
  });

  test("leaves out an offline device whose output stays in the playback", () => {
    const away: ClientSessionState = {
      ...state,
      devices: state.devices?.map((item) =>
        item.id === "tv" ? { ...item, online: false } : item
      ),
    };
    expect(viewersOf(away, "s").map((viewer) => viewer.device.id)).toEqual([
      "kitchen",
      "bedroom",
    ]);
  });

  test("counts only the channels the capture carries", () => {
    const silent = standIn<ClientSessionState>({
      ...state,
      liveSources: [
        {
          id: "s",
          deviceId: "here",
          name: "Screen",
          kind: "screen",
          audio: false,
          video: true,
        },
      ],
    });
    expect(
      viewersOf(silent, "s").map((viewer) => [
        viewer.device.id,
        viewer.picture,
        viewer.sound,
      ])
    ).toEqual([
      ["tv", true, false],
      ["bedroom", true, false],
    ]);
  });
});

const on = (deviceId: string) => ({ deviceId, picture: true, sound: true });
const sharedTo = (
  id: string,
  outputs: PlaybackSummary["outputs"],
  extra = {}
): PlaybackSummary => ({
  id,
  status: "playing",
  mode: "direct",
  plays: "screen",
  liveSourceId: "s",
  outputs,
  ...extra,
});
describe("the devices of a running share", () => {
  const source: LiveSource = {
    id: "s",
    deviceId: "here",
    name: "here · Screen",
    kind: "screen",
    audio: true,
    video: true,
  };
  const film = {
    ...sharedTo("film", [on("kitchen")]),
    liveSourceId: undefined,
  };
  const house = (playbacks: PlaybackSummary[], devices: DeviceSummary[] = []) =>
    standIn<ClientSessionState>({
      devices: [
        device("here"),
        device("tv"),
        device("kitchen"),
        device("phone"),
      ].map((item) => devices.find(({ id }) => id === item.id) ?? item),
      playback: "film",
      outputs: film.outputs,
      queue: [],
      liveSources: [source],
      playbacks: [film, ...playbacks],
    });
  const switches = (state: ClientSessionState) =>
    shareRows(state, source, "here").rows.map((row) => [
      row.device.id,
      row.plays.on,
    ]);
  const press = (state: ClientSessionState, id: string) => {
    const { rows, playbacks } = shareRows(state, source, "here");
    return switchActions(
      present(rows.find((row) => row.device.id === id)),
      playbacks.get(id),
      source
    );
  };

  test("are those of its own playback, whatever the window looks at, without the one that shares", () => {
    expect(switches(house([sharedTo("share", [on("tv")])]))).toEqual([
      ["tv", true],
      ["kitchen", false],
      ["phone", false],
    ]);
    expect(press(house([]), "tv")).toEqual([
      { type: "playLive", sourceId: "s", deviceId: "tv" },
    ]);
  });

  test("are on in every playback that plays it, and leave the one they are in", () => {
    const state = house([
      sharedTo("one", [on("tv")]),
      sharedTo("two", [on("phone")]),
    ]);
    expect(Object.fromEntries(switches(state))).toEqual({
      tv: true,
      kitchen: false,
      phone: true,
    });
    expect(press(state, "phone")).toEqual([
      {
        type: "output",
        deviceId: "phone",
        playbackId: "two",
        picture: false,
        level: 0,
      },
    ]);
    expect(press(state, "kitchen")).toMatchObject([{ playbackId: "one" }]);
  });

  test("play on once one is back after the last one left, since Core paused it", () => {
    expect(
      press(house([sharedTo("share", [], { status: "paused" })]), "tv").at(-1)
    ).toEqual({
      type: "pause",
      playbackId: "share",
      paused: false,
    });
    const paused = house([sharedTo("share", [on("tv")], { status: "paused" })]);
    expect(press(paused, "phone").map((action) => action.type)).toEqual([
      "output",
    ]);
  });

  test("are heard when they join muted", () => {
    const muted = device("tv", { muted: true });
    const unmute: Action = { type: "mute", deviceId: "tv", muted: false };
    expect(press(house([], [muted]), "tv")).toContainEqual(unmute);
    expect(
      press(house([sharedTo("share", [on("phone")])], [muted]), "tv")
    ).toContainEqual(unmute);
  });

  test("can't join one that somebody plays privately", () => {
    const closed = device("tv", { sharing: { audio: false, video: false } });
    const { rows } = shareRows(
      house([sharedTo("share", [on("tv")], { private: true })], [closed]),
      source,
      "here"
    );
    expect(
      rows.map((row) => [row.device.id, row.plays.enabled, row.status])
    ).toEqual([
      ["tv", false, "Private"],
      ["kitchen", false, "Private"],
      ["phone", false, "Private"],
    ]);
  });
});

const sharedScreen = (
  id: string,
  extra: Partial<PlaybackSummary>
): PlaybackSummary => ({
  id,
  status: "playing",
  mode: "direct",
  plays: "screen",
  liveSourceId: "s",
  outputs: [],
  ...extra,
});
test("a private viewer locks only its own switch, also after the last other one left", () => {
  const source: LiveSource = {
    id: "s",
    deviceId: "here",
    name: "here · Screen",
    kind: "screen",
    audio: true,
    video: true,
  };
  const state = standIn<ClientSessionState>({
    devices: [
      device("here"),
      device("phone", { sharing: { audio: false, video: false } }),
      device("tv"),
    ],
    queue: [],
    liveSources: [source],
    playbacks: [
      sharedScreen("closed", {
        private: true,
        outputs: [{ deviceId: "phone", picture: true, sound: true }],
      }),
      sharedScreen("left", { status: "paused" }),
    ],
  });
  const { rows, playbacks } = shareRows(state, source, "here");
  expect(
    Object.fromEntries(rows.map((row) => [row.device.id, row.plays.enabled]))
  ).toEqual({
    phone: false,
    tv: true,
  });
  expect(playbacks.get("tv")?.id).toBe("left");
});

test("before anybody plays a share, only a device that can take it is offered it", () => {
  const speaker = device("speaker", { sharing: { audio: true, video: false } });
  const screen = device("screen", { sharing: { audio: false, video: true } });
  const offered = (audio: boolean, video: boolean) => {
    const source: LiveSource = {
      id: "s",
      deviceId: "here",
      name: "here · Screen",
      kind: video ? "screen" : "microphone",
      audio,
      video,
    };
    const state = standIn<ClientSessionState>({
      devices: [device("here"), speaker, screen],
      queue: [],
      liveSources: [source],
      playbacks: [],
    });
    return Object.fromEntries(
      shareRows(state, source, "here").rows.map((row) => [
        row.device.id,
        row.plays.enabled || row.status,
      ])
    );
  };
  expect(offered(false, true)).toEqual({ speaker: "Private", screen: true });
  expect(offered(true, false)).toEqual({ speaker: true, screen: "Private" });
  expect(offered(true, true)).toEqual({ speaker: true, screen: true });
});

const picked = (displaySurface?: string) =>
  shareTitle({
    source: standIn<LiveSource>({ kind: "screen", name: "Laptop · Screen" }),
    surface: "window",
    stream: playing<MediaStream>({
      getVideoTracks: () => [{ getSettings: () => ({ displaySurface }) }],
    }),
  });
test("a share is named by what was picked, not by what was asked for", () => {
  expect(picked("monitor")).toBe("Screen");
  expect(picked("window")).toBe("Window");
  expect(picked()).toBe("Window");
});

const report = (entries: Record<string, object>) =>
  playing<RTCStatsReport>(
    new Map(
      Object.entries(entries).map(([id, value]) => [id, { id, ...value }])
    )
  );
describe("routes", () => {
  test("read the selected candidate pair: relayed when either end's candidate is the relay's", () => {
    expect(
      routeOf(
        report({
          t: { type: "transport", selectedCandidatePairId: "p" },
          p: {
            type: "candidate-pair",
            localCandidateId: "l",
            remoteCandidateId: "r",
          },
          l: { candidateType: "host" },
          r: { candidateType: "srflx" },
        })
      )
    ).toBe("direct");
    expect(
      routeOf(
        report({
          t: { type: "transport", selectedCandidatePairId: "p" },
          p: {
            type: "candidate-pair",
            localCandidateId: "l",
            remoteCandidateId: "r",
          },
          l: { candidateType: "host" },
          r: { candidateType: "relay" },
        })
      )
    ).toBe("relay");
    expect(
      routeOf(
        report({
          p: {
            type: "candidate-pair",
            nominated: true,
            state: "succeeded",
            localCandidateId: "l",
            remoteCandidateId: "r",
          },
          l: { candidateType: "relay" },
          r: { candidateType: "host" },
        })
      )
    ).toBe("relay");
    expect(
      routeOf(
        report({
          p: {
            type: "candidate-pair",
            state: "in-progress",
            localCandidateId: "l",
          },
        })
      )
    ).toBeUndefined();
  });
});
