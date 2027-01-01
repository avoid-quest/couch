import { describe, expect, test } from "bun:test";

import type { ClientSessionState } from "../src/client/session/session";
import {
  arrange,
  cantMix,
  chooserFor,
  chooserRequest,
  choosesPlace,
  counts,
  hereToo,
  noTone,
  picker,
  playOnTargets,
  reopens,
  soundActions,
  stopsHere,
  volumeAction,
} from "../src/client/session/where-it-plays";
import type { LiveSource } from "../src/shared/live-input";
import type {
  Action,
  DeviceSummary,
  Output,
  PlaybackSummary,
} from "../src/shared/protocol";
import { present } from "./values.fixture";

const here = "here";
const shared = { audio: true, video: true };
const device = (
  id: string,
  extra: Partial<DeviceSummary> = {}
): DeviceSummary => ({
  id,
  name: present(id[0]).toUpperCase() + id.slice(1),
  online: true,
  volume: 50,
  muted: false,
  sharing: shared,
  ...extra,
});
const both = (deviceId: string, extra: Partial<Output> = {}): Output => ({
  deviceId,
  picture: true,
  sound: true,
  ...extra,
});
const sound = (deviceId: string, extra: Partial<Output> = {}): Output => ({
  deviceId,
  picture: false,
  sound: true,
  ...extra,
});
const picture = (deviceId: string, extra: Partial<Output> = {}): Output => ({
  deviceId,
  picture: true,
  sound: false,
  ...extra,
});
function session({
  outputs = [],
  devices = [
    device(here, { sharing: { audio: false, video: false } }),
    device("tv"),
    device("kitchen"),
  ],
  film = {},
  others = [],
  ...rest
}: {
  outputs?: Output[];
  devices?: DeviceSummary[];
  film?: Partial<PlaybackSummary>;
  others?: PlaybackSummary[];
} & Partial<ClientSessionState> = {}) {
  const playback: PlaybackSummary = {
    id: "film",
    title: "Montalbano",
    status: "playing",
    mode: "direct",
    plays: "media",
    outputs,
    ...film,
  };
  return {
    queue: [{ id: "e", title: "Montalbano", source: "x" }],
    currentEntryId: "e",
    playback: "film",
    outputs,
    devices,
    playbacks: [playback, ...others],
    player: {
      playbackId: "p",
      status: "playing",
      position: 0,
      duration: null,
      volume: 50,
      seekable: false,
      error: null,
    },
    ...rest,
  } as unknown as ClientSessionState;
}
const rows = (state: ClientSessionState) => picker(state, { here }).rows;
const row = (state: ClientSessionState, id: string) =>
  present(rows(state).find((item) => item.device.id === id));
const other = (
  summary: Omit<PlaybackSummary, "mode" | "plays"> & Partial<PlaybackSummary>
): PlaybackSummary => ({ mode: "direct", plays: "media", ...summary });
const radio = (outputs: Output[]) =>
  other({
    id: "radio",
    title: "avoid radio",
    status: "paused",
    outputs,
    audioOnly: true,
  });
const screen = {
  id: "s",
  deviceId: "mac",
  name: "Mac · Screen",
  kind: "screen",
  audio: true,
  video: true,
} as const;

test("Can't play counts and shows an output when its Playback fails", () => {
  const state = session({
    film: { status: "error" },
    outputs: [both("tv", { error: "Couldn't start media" })],
  });
  const devices = rows(state);
  const count =
    counts(devices).find((item) => item.filter === "error")?.count ?? 0;
  const visible = arrange(devices, undefined, "error").playing.map(
    (item) => item.device.id
  );
  expect({ count, visible }).toEqual({ count: 1, visible: ["tv"] });
});

describe("Picture and Sound", () => {
  test("a station's Sound brings a lent screen along, so a video played next shows there", () => {
    const state = session({
      film: { audioOnly: true },
      devices: [
        device(here),
        device("tv", { volume: 40 }),
        device("kitchen", { sharing: { audio: true, video: false } }),
      ],
    });
    expect([
      row(state, "tv").sound.action,
      row(state, "kitchen").sound.action,
    ]).toEqual([
      { type: "output", deviceId: "tv", picture: true, level: 40 },
      { type: "output", deviceId: "kitchen", level: 50 },
    ]);
  });

  test("each adds its own channel, sound at the device's own level", () => {
    const tv = row(session({ devices: [device("tv", { volume: 40 })] }), "tv");
    expect([tv.picture.action, tv.sound.action]).toEqual([
      { type: "output", deviceId: "tv", picture: true },
      { type: "output", deviceId: "tv", level: 40 },
    ]);
  });

  test("Sound adds at 50 when the device's level is 0, since 0 would leave it out", () => {
    expect(
      row(session({ devices: [device("tv", { volume: 0 })] }), "tv").sound
        .action
    ).toMatchObject({ level: 50 });
  });

  test("offer only what the device shares and the media has", () => {
    const devices = [
      device("speaker", { sharing: { audio: true, video: false } }),
      device("screen", { sharing: { audio: false, video: true } }),
      device("tv"),
    ];
    expect(row(session({ devices }), "speaker")).toMatchObject({
      picture: { enabled: false, reason: "Private" },
      sound: { enabled: true },
    });
    expect(row(session({ devices }), "screen")).toMatchObject({
      picture: { enabled: true },
      sound: { enabled: false, reason: "Private" },
    });
    expect(
      row(session({ devices, film: { audioOnly: true } }), "tv")
    ).toMatchObject({
      picture: { enabled: false, reason: "No picture" },
      sound: { enabled: true },
    });
    const silent = session({
      devices: [device("mac"), ...devices],
      film: { liveSourceId: "s" },
      liveSources: [{ ...screen, audio: false }],
    });
    expect(row(silent, "tv")).toMatchObject({
      picture: { enabled: true },
      sound: { enabled: false, reason: "No sound" },
    });
  });

  test("this device adds itself without sharing anything", () => {
    expect(row(session(), here)).toMatchObject({
      picture: { enabled: true },
      sound: { enabled: true },
    });
  });

  test("turn off their own channel, and the last one takes the device out", () => {
    const tv = row(session({ outputs: [both("tv")] }), "tv");
    expect([tv.picture.action, tv.sound.action]).toEqual([
      { type: "output", deviceId: "tv", picture: false },
      { type: "output", deviceId: "tv", level: 0 },
    ]);
    expect(row(session({ outputs: [sound("tv")] }), "tv").sound.action).toEqual(
      {
        type: "output",
        deviceId: "tv",
        level: 0,
      }
    );
    expect(
      row(session({ outputs: [picture("tv")] }), "tv").picture.action
    ).toEqual({
      type: "output",
      deviceId: "tv",
      picture: false,
    });
    expect(
      row(session({ outputs: [both("tv")], film: { audioOnly: true } }), "tv")
        .sound.action
    ).toEqual({ type: "output", deviceId: "tv", picture: false, level: 0 });
  });

  test("can't take out another device's private channel, but its owner can", () => {
    const devices = [
      device(here, { sharing: { audio: false, video: false } }),
      device("phone", { sharing: { audio: true, video: false } }),
    ];
    expect(
      row(
        session({ devices, outputs: [both("phone", { local: true })] }),
        "phone"
      )
    ).toMatchObject({
      picture: { enabled: false, reason: "Private" },
      sound: { enabled: true },
    });
    expect(
      row(
        session({ devices, outputs: [sound("phone", { local: true })] }),
        "phone"
      ).sound.enabled
    ).toBe(true);
    expect(
      row(session({ devices, outputs: [both(here, { local: true })] }), here)
    ).toMatchObject({
      picture: { enabled: true },
      sound: { enabled: true },
    });
  });

  test("a device busy elsewhere moves here, unless its output there is private", () => {
    expect(
      row(session({ others: [radio([sound("kitchen")])] }), "kitchen").sound
        .enabled
    ).toBe(true);
    const state = session({
      devices: [device("phone", { sharing: { audio: true, video: false } })],
      others: [
        other({
          id: "own",
          title: "Own",
          status: "playing",
          outputs: [both("phone", { local: true })],
        }),
      ],
    });
    expect(row(state, "phone")).toMatchObject({
      status: "Private",
      sound: { enabled: false, reason: "Private" },
    });
  });

  test("a device that waits paused elsewhere isn't playing", () => {
    const status = (status: PlaybackSummary["status"]) =>
      row(
        session({
          others: [
            other({ id: "x", title: "Song", status, outputs: [both("tv")] }),
          ],
        }),
        "tv"
      ).status;
    expect(status("playing")).toBe("Playing Song");
    expect(status("paused")).toBe("Paused");
  });

  test("a held publisher's private output counts as its place in that playback", () => {
    const state = session({
      devices: [device("phone", { sharing: { audio: true, video: false } })],
      others: [
        other({
          id: "src",
          title: "Screen",
          status: "playing",
          outputs: [],
          held: both("phone", { local: true }),
        }),
      ],
    });
    expect(row(state, "phone")).toMatchObject({
      status: "Private",
      sound: { enabled: false, reason: "Private" },
    });
  });

  test("a shared source's publisher never plays it, so it isn't listed", () => {
    const state = session({
      devices: [device("mac"), device("tv")],
      outputs: [both("tv")],
      film: { liveSourceId: "s" },
      liveSources: [screen],
    });
    expect(rows(state).map((item) => item.device.id)).toEqual(["tv"]);
  });

  test("a channel only the host can play locks every device that isn't its output", () => {
    const state = session({ outputs: [both("tv")], film: { hostOnly: true } });
    expect(row(state, "kitchen")).toMatchObject({
      picture: { enabled: false },
      sound: { enabled: false },
      move: { enabled: false },
    });
    expect(row(state, "tv")).toMatchObject({
      sound: { enabled: true },
      level: { enabled: true },
    });
  });

  test("turning on a muted device's Sound or raising its fader unmutes it; anything else leaves Mute as it is", () => {
    const muted = row(
      session({
        devices: [device("tv", { muted: true })],
        outputs: [picture("tv")],
      }),
      "tv"
    );
    const unmute: Action = { type: "mute", deviceId: "tv", muted: false };
    expect(soundActions(muted, muted.sound.action)).toEqual([
      muted.sound.action,
      unmute,
    ]);
    expect(
      soundActions(muted, { type: "output", deviceId: "tv", level: 30 })
    ).toEqual([{ type: "output", deviceId: "tv", level: 30 }, unmute]);
    expect(
      soundActions(muted, { type: "output", deviceId: "tv", level: 0 })
    ).toEqual([{ type: "output", deviceId: "tv", level: 0 }]);
    expect(soundActions(muted, muted.picture.action)).toEqual([
      muted.picture.action,
    ]);
    const heard = row(session({ outputs: [picture("tv")] }), "tv");
    expect(soundActions(heard, heard.sound.action)).toEqual([
      heard.sound.action,
    ]);
  });

  test("a source without sound plays none on a device that chose sound, and its Picture, the last channel it plays, still takes the sound out", () => {
    const live = (outputs: Output[], source: LiveSource) =>
      session({
        devices: [device("mac"), device("tv"), device("kitchen")],
        outputs,
        film: { liveSourceId: "s" },
        liveSources: [source],
      });
    const silent = live([both("tv"), sound("kitchen")], {
      ...screen,
      audio: false,
    });
    expect(row(silent, "tv")).toMatchObject({
      level: { value: 0, sound: false, enabled: false, reason: "No sound" },
      picture: {
        on: true,
        action: { type: "output", deviceId: "tv", picture: false, level: 0 },
      },
    });
    expect(row(silent, "kitchen")).toMatchObject({
      picture: { on: false },
      sound: { on: false },
    });
  });
});

describe("consent", () => {
  const foreign = (sharing: DeviceSummary["sharing"]) => [
    device(here, { sharing: { audio: false, video: false } }),
    device("phone", { sharing }),
  ];

  test("a device turned down to 0 is only silent: its sound and its slider stay", () => {
    const state = session({ outputs: [both("tv")] });
    expect(volumeAction(row(state, "tv"), 0)).toEqual({
      type: "volume",
      deviceId: "tv",
      volume: 0,
    });
    const silent = row(
      { ...state, devices: [device(here), device("tv", { volume: 0 })] },
      "tv"
    );
    expect(silent.level).toMatchObject({
      enabled: true,
      sound: true,
      value: 0,
    });
    expect(volumeAction(silent, 30)).toEqual({
      type: "output",
      deviceId: "tv",
      level: 30,
    });
    const own = row(state, "tv").level.value;
    expect(volumeAction(row(state, "tv"), own)).toEqual({
      type: "volume",
      deviceId: "tv",
      volume: own,
    });
    expect(silent.sound.action).toEqual({
      type: "output",
      deviceId: "tv",
      level: 0,
    });
  });

  test("a private sound disables Sound and the fader for others", () => {
    const state = session({
      devices: foreign({ audio: false, video: true }),
      outputs: [both("phone", { local: true })],
    });
    expect(row(state, "phone")).toMatchObject({
      picture: { enabled: true },
      sound: { enabled: false },
      level: { enabled: false, reason: "Private" },
    });
  });

  test("a device playing privately in another playback can't be moved here", () => {
    const state = session({
      devices: foreign({ audio: true, video: false }),
      others: [
        other({
          id: "own",
          title: "Own",
          status: "playing",
          outputs: [both("phone", { local: true })],
        }),
      ],
    });
    expect(row(state, "phone")).toMatchObject({
      picture: { enabled: false },
      sound: { enabled: false },
      level: { enabled: false, reason: "Private" },
      move: { enabled: false },
    });
  });

  test("this device keeps its own controls while viewing another playback, its private output included", () => {
    const own = session({
      devices: [
        device(here, { sharing: { audio: false, video: false } }),
        device("tv"),
      ],
      outputs: [both("tv")],
      others: [
        other({
          id: "mine",
          title: "Mine",
          status: "playing",
          outputs: [both(here, { local: true })],
        }),
      ],
    });
    expect(row(own, here)).toMatchObject({
      mine: true,
      picture: { enabled: true },
      sound: { enabled: true },
      move: { enabled: true },
    });
  });

  test("Move here is unavailable everywhere while another device's private output plays in it", () => {
    const state = session({
      devices: [
        device(here),
        device("tv"),
        device("phone", { sharing: { audio: false, video: false } }),
      ],
      outputs: [both("tv"), both("phone", { local: true })],
    });
    expect(
      rows(state).map((item) => [
        item.device.id,
        item.move?.enabled,
        item.move?.reason,
      ])
    ).toEqual([
      ["tv", false, "Private"],
      ["phone", false, "Private"],
      [here, false, "Private"],
    ]);
  });

  test("Move here is unavailable while a publisher's private output waits to return after its source", () => {
    const state = session({
      devices: [
        device(here),
        device("tv"),
        device("mac", { sharing: { audio: false, video: false } }),
      ],
      outputs: [both("tv")],
      film: { liveSourceId: "s", held: both("mac", { local: true }) },
      liveSources: [screen],
    });
    expect(row(state, "tv").move?.enabled).toBe(false);
  });

  test("this device's own private output blocks nobody, since it may leave", () => {
    const state = session({
      devices: [
        device(here, { sharing: { audio: false, video: false } }),
        device("tv"),
      ],
      outputs: [both("tv"), both(here, { local: true })],
    });
    expect(row(state, "tv").move?.enabled).toBe(true);
    expect(row(state, here).move?.enabled).toBe(true);
  });

  test("Play on offers this device first, then the other online devices that share, and nothing while this is the only one", () => {
    const state = session({
      devices: [
        device("tv"),
        device("phone", { sharing: { audio: false, video: false } }),
        device("kitchen", { online: false }),
        device(here, { sharing: { audio: false, video: false } }),
      ],
    });
    expect(playOnTargets(state, here).map((item) => item.id)).toEqual([
      here,
      "tv",
    ]);
    expect(playOnTargets(session({ devices: [device(here)] }), here)).toEqual(
      []
    );
  });
});

describe("the chooser", () => {
  const waiting = (choosing?: number) =>
    session({ film: { liveSourceId: "s", choosing } });

  test("a waiting source's request names its playback and Core's count", () => {
    expect(chooserRequest(waiting(3))).toBe("film:3");
    expect(chooserRequest(waiting())).toBeNull();
  });

  test("opens for each new request and stays as the user left it", () => {
    expect(reopens(null, "film:3")).toBe(true);
    expect(reopens("film:3", "film:3")).toBe(false);
    expect(reopens("film:3", "film:4")).toBe(true);
    expect(reopens("film:3", null)).toBe(false);
  });

  test("Core's request decides; otherwise this window's own request opens it only for the playback it views", () => {
    expect(chooserFor("film:3", "film", "film:here:1")).toBe("film:3");
    expect(chooserFor(null, "film", "film:here:1")).toBe("film:here:1");
    expect(chooserFor(null, "other", "film:here:1")).toBeNull();
    expect(chooserFor(null, null, "film:here:1")).toBeNull();
  });
});

describe("whether a device plays it", () => {
  test("its switch brings all it may use, and takes all of it out", () => {
    const state = session({
      devices: [
        device("tv", { volume: 40 }),
        device("speaker", { sharing: { audio: true, video: false } }),
        device("screen", { sharing: { audio: false, video: true } }),
        device("phone", { sharing: { audio: false, video: false } }),
      ],
    });
    const joins = (id: string) => row(state, id).plays;
    expect(joins("tv").action).toEqual({
      type: "output",
      deviceId: "tv",
      picture: true,
      level: 40,
    });
    expect(joins("speaker").action).toEqual({
      type: "output",
      deviceId: "speaker",
      level: 50,
    });
    expect(joins("screen").action).toEqual({
      type: "output",
      deviceId: "screen",
      picture: true,
    });
    expect(joins("phone")).toMatchObject({
      on: false,
      enabled: false,
      reason: "Private",
    });
    expect(row(session({ outputs: [both("tv")] }), "tv").plays).toMatchObject({
      on: true,
      enabled: true,
      action: { type: "output", deviceId: "tv", picture: false, level: 0 },
    });
    const own = session({
      devices: [device("phone", { sharing: { audio: true, video: false } })],
      outputs: [both("phone", { local: true })],
    });
    expect(row(own, "phone").plays).toMatchObject({
      on: true,
      enabled: false,
      reason: "Private",
    });
  });

  test("only the Couch computer takes a device out of a Live, and its row says that somebody listens", () => {
    const listening = (host?: true) =>
      row(
        session({
          devices: [device(here, { host }), device("phone")],
          others: [
            other({
              id: "gig",
              title: "Evening at the Loft",
              mode: "live",
              plays: "sound",
              status: "playing",
              outputs: [sound("phone")],
            }),
          ],
        }),
        "phone"
      );
    expect(listening()).toMatchObject({
      status: "Listening to Evening at the Loft",
      plays: { enabled: false },
      move: { enabled: false },
    });
    expect(listening(true)).toMatchObject({
      status: "Listening to Evening at the Loft",
      plays: { enabled: true },
    });
  });

  test("the ones that play come first, and this device leads its part", () => {
    const order = (outputs: Output[]) =>
      rows(
        session({
          devices: [device("tv"), device("kitchen"), device(here)],
          outputs,
        })
      ).map((item) => item.device.id);
    expect(order([both("kitchen"), both(here)])).toEqual([
      here,
      "kitchen",
      "tv",
    ]);
    expect(order([both("kitchen")])).toEqual(["kitchen", here, "tv"]);
    expect(order([both("kitchen"), sound("tv")])).toEqual([
      "kitchen",
      "tv",
      here,
    ]);
  });
});

describe("this device while it isn't in it", () => {
  const soundHere = { deviceId: here, picture: false, sound: true };

  test("Sound here is one arrangement: the others keep their pictures and lose the sound", () => {
    const state = session({
      devices: [device(here), device("tv"), device("kitchen"), device("wall")],
      outputs: [both("tv"), sound("kitchen"), picture("wall")],
    });
    expect(hereToo(rows(state))?.sound).toMatchObject({
      enabled: true,
      actions: [
        {
          type: "arrange",
          outputs: [
            soundHere,
            { deviceId: "tv", sound: false },
            { deviceId: "wall" },
            { deviceId: "kitchen", sound: false },
          ],
        },
      ],
    });
  });

  test("Sound here takes a speaker that's off out too, unless it is its owner's own", () => {
    const arranged = (sharing: DeviceSummary["sharing"]) => {
      const state = session({
        devices: [
          device(here),
          device("tv"),
          device("kitchen", { online: false, sharing }),
        ],
        outputs: [both("tv"), sound("kitchen")],
      });
      const offered = hereToo(rows(state))?.sound;
      return offered && offered.enabled && offered.actions.at(-1);
    };
    expect(arranged(shared)).toEqual({
      type: "arrange",
      outputs: [soundHere, { deviceId: "tv", sound: false }],
    });
    expect(arranged({ audio: false, video: true })).toEqual({
      type: "arrange",
      outputs: [
        soundHere,
        { deviceId: "tv", sound: false },
        { deviceId: "kitchen" },
      ],
    });
  });

  test("Sound here is heard on a device that was muted or turned down", () => {
    const state = session({
      devices: [device(here, { muted: true, volume: 0 }), device("tv")],
      outputs: [both("tv")],
    });
    const offered = hereToo(rows(state))?.sound;
    expect(offered && offered.actions.map((action) => action.type)).toEqual([
      "mute",
      "volume",
      "arrange",
    ]);
  });

  test("is offered no Sound here for a station, nor where another's sound is private, and nothing once it's in", () => {
    const station = session({
      outputs: [sound("tv")],
      film: { audioOnly: true },
    });
    expect(hereToo(rows(station))?.sound).toBe(false);
    const own = session({
      devices: [
        device(here),
        device("phone", { sharing: { audio: false, video: true } }),
      ],
      outputs: [both("phone", { local: true })],
    });
    expect(hereToo(rows(own))?.sound).toMatchObject({
      enabled: false,
      reason: "Private",
    });
    expect(
      hereToo(rows(session({ outputs: [both("tv"), sound(here)] })))
    ).toBeNull();
  });
});

test("Stop asks where only while this device plays along with another that's on, and here leaves the rest in view", () => {
  const plays = (
    outputs: Output[],
    tv: Partial<DeviceSummary> = {},
    volume = 30
  ) =>
    stopsHere(
      session({
        outputs,
        devices: [device(here, { volume }), device("tv", tv)],
      }),
      here
    );
  const output = {
    type: "output",
    playbackId: "film",
    deviceId: here,
  } as const;
  expect(plays([both(here), sound("tv")])).toEqual({
    stop: { ...output, picture: false, level: 0 },
    undo: [{ ...output, picture: true, level: 30 }],
  });
  expect(plays([sound(here), both("tv")])).toEqual({
    stop: { ...output, level: 0 },
    undo: [{ ...output, level: 30 }],
  });
  expect(plays([both(here)])).toBeNull();
  expect(plays([both("tv"), sound("kitchen")])).toBeNull();
  expect(plays([both(here), sound("tv")], { online: false })).toBeNull();
  expect(plays([both(here), sound("tv")], {}, 0)?.undo).toEqual([
    { ...output, picture: true, level: 1 },
    { type: "volume", volume: 0, deviceId: here },
  ]);
  const lendsScreen = { sharing: { audio: false, video: true } };
  expect(plays([both(here), sound("tv")], lendsScreen)).toMatchObject({
    undo: undefined,
  });
  expect(plays([both(here), both("tv")], lendsScreen)).toMatchObject({
    undo: undefined,
  });
  expect(plays([both(here), picture("tv")], lendsScreen)?.undo).toHaveLength(1);
});

test("the mixer chooses where Play goes while nothing plays, or while what waits has no device", () => {
  const nothing = session({ queue: [], currentEntryId: null, playback: null });
  expect(choosesPlace(nothing, false)).toBe(true);
  expect(choosesPlace(nothing, true)).toBe(true);
  expect(choosesPlace({ ...nothing, outputs: [both("tv")] }, true)).toBe(true);
  expect(choosesPlace(session(), false)).toBe(true);
  expect(choosesPlace(session(), true)).toBe(false);
  expect(choosesPlace(session({ outputs: [both("tv")] }), false)).toBe(false);
  const share = session({
    queue: [
      { id: "e", title: "Mac · Screen", source: "live:s", liveSourceId: "s" },
    ],
  });
  expect(choosesPlace(share, false)).toBe(false);
});

test("Bass and Treble say where they do nothing: in a Live, a share straight from its sender, and a browser that can't", () => {
  const why = (
    playback: Partial<PlaybackSummary>,
    player = {},
    view = "film"
  ) => {
    const outputs = [both("tv")];
    const state = session({ outputs, playback: view });
    return noTone(
      {
        ...state,
        player: { ...state.player, ...player },
        playbacks: [
          {
            ...present(present(state.playbacks)[0]),
            id: "film",
            outputs,
            ...playback,
          },
        ],
      },
      "tv"
    );
  };
  expect(why({ mode: "live", delivery: "scheduled" })).toMatch(
    /don't work in a Live\. What you set/
  );
  expect(why({ delivery: "webrtc" })).toMatch(/with a shared screen or sound/);
  expect(why({ liveSourceId: "share", delivery: "scheduled" })).toBeUndefined();
  expect(why({ delivery: "direct" })).toBeUndefined();
  const blocked = { cantMix: true };
  expect(why({ delivery: "direct" }, blocked)).toMatch(
    /in this device's browser/
  );
  expect(why({ delivery: "scheduled" }, blocked)).toBeUndefined();
  expect(why({ delivery: "direct" }, blocked, "radio")).toBeUndefined();
  expect(noTone(session({ outputs: [], playbacks: [] }), "tv")).toBeUndefined();
});

test("a browser that can't mix keeps the compressor off only while one device plays alone", () => {
  const state = (delivery: PlaybackSummary["delivery"]) => {
    const now = session({ outputs: [both("tv")] });
    return {
      ...now,
      player: { ...now.player, cantMix: true },
      playbacks: [{ ...present(present(now.playbacks)[0]), delivery }],
    };
  };
  expect(cantMix(state("direct"))).toBe(true);
  expect(cantMix(state("scheduled"))).toBe(false);
});
