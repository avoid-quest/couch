import { expect, test } from "bun:test";
import { playOnToo, playsAlong, playsInTheHouse } from "../src/client/session/first-minute";
import type { DeviceSummary, PlaybackSummary } from "../src/shared/protocol";

const here = "here";
const device = (id: string, extra: Partial<DeviceSummary> = {}): DeviceSummary => ({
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
  extra: Partial<PlaybackSummary> = {},
): PlaybackSummary => ({
  id,
  running: true,
  status: "playing",
  outputs: devices.map((deviceId) => ({ deviceId, picture: false, sound: true })),
  mode: "direct",
  plays: "media",
  ...extra,
});

test("a new device is offered what plays on the most devices, of what it may join", () => {
  const offered = (...playbacks: PlaybackSummary[]) => playsInTheHouse({ playbacks }, here)?.id;
  expect(offered(playback("one", ["a"]), playback("two", ["b", "c"]))).toBe("two");
  expect(
    offered(
      playback("private", ["a", "b"], { private: true }),
      playback("channel", ["c", "d"], { hostOnly: true }),
      playback("paused", ["e", "f"], { status: "paused" }),
      playback("own", [here, "g"]),
      playback("left", ["h"]),
    ),
  ).toBe("left");
  expect(offered(playback("waiting", [], { running: undefined }))).toBeUndefined();
  // A device never joins its own share.
  const share = {
    id: "screen",
    deviceId: here,
    name: "Screen",
    kind: "screen",
    audio: true,
    video: true,
  } as const;
  const shared = playback("share", ["a"], { liveSourceId: share.id });
  expect(playsInTheHouse({ playbacks: [shared], liveSources: [share] }, here)).toBeUndefined();
});

test("with nothing playing, a TV plays along, else the first device that shares and is free", () => {
  const devices = [
    device(here),
    device("off", { online: false }),
    device("private", { sharing: { audio: false, video: true } }),
    device("speaker"),
    device("tv", { tv: true }),
  ];
  expect(playsAlong({ devices }, here)?.id).toBe("tv");
  const busy = playback("private", ["tv"], { private: true });
  expect(playsAlong({ devices, playbacks: [busy] }, here)?.id).toBe("speaker");
  expect(playsAlong({ devices: devices.slice(0, 3) }, here)).toBeUndefined();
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
    playOnToo(device(here), playback("live", ["a"], { mode: "live", liveSourceId: "input" })),
  ).toEqual({ type: "playLive", sourceId: "input", deviceId: here });
});
