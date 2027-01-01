import { expect, test } from "bun:test";

import { useFirstStations } from "../src/client/sections/home/on-air";
import { firstChoice } from "../src/client/session/first-choice";
import {
  liveInTheHouse,
  playOnToo,
  playsAlong,
  playsInTheHouse,
  playStation,
} from "../src/client/session/first-minute";
import { linkedCodeAfter } from "../src/client/session/pairing-link";
import type { AppMode } from "../src/shared/app-bridge";
import type { DeviceSummary, PlaybackSummary } from "../src/shared/protocol";
import type { RadioStation } from "../src/shared/radio";
import { renderHook } from "./hook.fixture";

const here = "here";
const device = (
  id: string,
  extra: Partial<DeviceSummary> = {}
): DeviceSummary => ({
  id,
  name: id,
  online: true,
  volume: 50,
  muted: false,
  sharing: { audio: true, video: true },
  ...extra,
});
const playback = (
  id: string,
  devices: string[],
  extra: Partial<PlaybackSummary> = {}
): PlaybackSummary => ({
  id,
  running: true,
  status: "playing",
  outputs: devices.map((deviceId) => ({
    deviceId,
    picture: false,
    sound: true,
  })),
  mode: "direct",
  plays: "media",
  ...extra,
});

test("a new device is offered what plays on the most devices, of what it may join", () => {
  const offered = (...playbacks: PlaybackSummary[]) =>
    playsInTheHouse({ playbacks }, here)?.id;
  expect(offered(playback("one", ["a"]), playback("two", ["b", "c"]))).toBe(
    "two"
  );
  expect(
    offered(
      playback("private", ["a", "b"], { private: true }),
      playback("channel", ["c", "d"], { hostOnly: true }),
      playback("paused", ["e", "f"], { status: "paused" }),
      playback("own", [here, "g"]),
      playback("left", ["h"])
    )
  ).toBe("left");
  expect(
    offered(playback("waiting", [], { running: undefined }))
  ).toBeUndefined();
  const share = {
    id: "screen",
    deviceId: here,
    name: "Screen",
    kind: "screen",
    audio: true,
    video: true,
  } as const;
  const shared = playback("share", ["a"], { liveSourceId: share.id });
  expect(
    playsInTheHouse({ playbacks: [shared], liveSources: [share] }, here)
  ).toBeUndefined();
});

test("a new device is offered a Live it can hear, not what its own sound sends", () => {
  const live = {
    id: "gig",
    deviceId: "computer",
    name: "Audio input",
    kind: "microphone",
    audio: true,
    video: false,
    intent: "live",
  } as const;
  expect(
    liveInTheHouse(
      { liveSources: [{ ...live, intent: "relaxed" }, live] },
      here
    )?.id
  ).toBe("gig");
  expect(
    liveInTheHouse({ liveSources: [{ ...live, intent: "relaxed" }] }, here)
  ).toBeUndefined();
  const own = { ...live, deviceId: here, kind: "system-audio" } as const;
  expect(liveInTheHouse({ liveSources: [own] }, here)).toBeUndefined();
});

test("with nothing playing, a TV plays along, else the Couch computer, never somebody else's phone", () => {
  const devices = [
    device(here),
    device("off", { online: false }),
    device("private", { sharing: { audio: false, video: true } }),
    device("phone"),
    device("computer", { host: true }),
    device("tv", { tv: true }),
  ];
  expect(playsAlong({ devices }, here)?.id).toBe("tv");
  const busy = playback("private", ["tv"], { private: true });
  expect(playsAlong({ devices, playbacks: [busy] }, here)?.id).toBe("computer");
  expect(playsAlong({ devices: devices.slice(0, 4) }, here)).toBeUndefined();
});

test("joining names its Playback, and is heard even from a device turned down to nothing", () => {
  expect(playOnToo(device(here, { volume: 0 }), playback("p", ["a"]))).toEqual({
    type: "output",
    playbackId: "p",
    deviceId: here,
    picture: true,
    level: 50,
  });
  expect(
    playOnToo(
      device(here),
      playback("live", ["a"], { mode: "live", liveSourceId: "input" })
    )
  ).toEqual({ type: "playLive", sourceId: "input", deviceId: here });
});

test("a link's code is gone once a saved pairing connects, and stays for one that is refused", () => {
  const during = (...statuses: Parameters<typeof linkedCodeAfter>[1][]) =>
    statuses.reduce(linkedCodeAfter, "123456");
  expect(during("connecting", "syncing", "connected", "pairing-required")).toBe(
    ""
  );
  expect(during("connecting", "reconnecting", "pairing-required")).toBe(
    "123456"
  );
});

const computer = (saved: Partial<AppMode>) => {
  const asked: string[] = [];
  const mode: AppMode = {
    mode: null,
    address: null,
    targets: [],
    localSetupComplete: false,
    ...saved,
  };
  return {
    asked,
    choice: firstChoice({
      mode: async () => mode,
      choose: async (next) => {
        asked.push(next);
        return { ...mode, mode: next };
      },
    }),
  };
};

test("a computer that never chose hosts its own Couch by itself", async () => {
  const { asked, choice } = computer({});
  expect(await choice).toMatchObject({
    choice: { mode: "local" },
    isNew: true,
  });
  expect(asked).toEqual(["local"]);
});

for (const [name, saved] of [
  ["forgot the Couch it had joined, or lost its choice", { pins: {} }],
  [
    "left another Couch with Use this computer",
    { mode: "local", pins: { couch: "key" } },
  ],
  ["stopped at the old question whether to share", { mode: "local" }],
] satisfies [string, Partial<AppMode>][])
  test(`a computer that ${name} isn't new, so nothing goes on the network by itself`, async () => {
    const { asked, choice } = computer(saved);
    expect(await choice).toMatchObject({
      choice: { mode: saved.mode ?? null },
      isNew: false,
    });
    expect(asked).toEqual([]);
  });

test("the first station is an ordinary Play, so it chooses no place, and the other device joins it", async () => {
  const sent: unknown[] = [];
  const keep = async (...args: unknown[]) => sent.push(args) > 0;
  const station = { id: "station" } as RadioStation;
  await playStation(station, device("tv"), { enqueueRadio: keep, run: keep });
  expect(sent).toEqual([
    [station, true],
    [{ type: "output", deviceId: "tv", picture: true, level: 50 }],
  ]);
});

test("the first stations come after a failed first try too, and then stand still", () => {
  let offered: string[] | undefined;
  const radio = (names: string[], pending = false, live?: string) => ({
    pending,
    stations: names.map((name) => ({ id: name, name, url: "" })),
    show: (id: string) =>
      id === live ? { title: "", start: 0, end: 1 } : null,
  });
  const page = renderHook(
    (onAir: ReturnType<typeof radio>) => {
      offered = useFirstStations(onAir)?.map(({ id }) => id);
    },
    radio([], true)
  );
  expect(offered).toBeUndefined();
  page.render(radio([]));
  expect(offered).toEqual([]);
  page.render(radio([], true));
  page.render(radio(["a", "b", "c", "d"], false, "c"));
  expect(offered).toEqual(["c", "a", "b"]);
  page.render(radio(["a", "b", "c", "d"], false, "d"));
  expect(offered).toEqual(["c", "a", "b"]);
  page.end();
});
