import { expect, test } from "bun:test";
import type { ClientSessionState } from "../src/client/session/session";
import {
  missingPlace,
  placeName,
  playDevices,
  playPlace,
  tickChannel,
  tickDevice,
  tickedOutputs,
} from "../src/client/session/play-ways";

const device = (id: string, name: string, audio = true, video = true) => ({
  id,
  name,
  online: true,
  volume: 50,
  muted: false,
  sharing: { audio, video },
});
const state = (changes: Partial<ClientSessionState> = {}) =>
  ({
    devices: [
      device("tv", "Living room TV"),
      device("kitchen", "Kitchen speaker", true, false),
      device("phone", "Mia", false, false),
    ],
    playbacks: [
      {
        id: "jazz",
        title: "Jazz",
        status: "playing",
        outputs: ["kitchen", "tv"].map((deviceId) => ({ deviceId, picture: false, sound: true })),
      },
    ],
    ...changes,
  }) as unknown as ClientSessionState;

test("Play says every Device it starts on, the one it goes to first", () => {
  const name = (now: ClientSessionState) =>
    placeName(now, playPlace(now, "phone"), "phone", "this phone");
  expect(playPlace(state({ playsOn: { deviceId: "phone" } }), "phone")).toEqual(["phone"]);
  expect(name(state({ playsOn: { deviceId: "tv" } }))).toBe("Living room TV + 1");
  expect(name(state({ playsOn: { deviceId: "tv" }, playbacks: [] }))).toBe("Living room TV");
});

test("a Live source's audience isn't where Play starts, and the list says who listens to it", () => {
  const live = state({
    playsOn: { deviceId: "phone" },
    playbacks: [
      {
        id: "concert",
        title: "The gig",
        status: "playing",
        mode: "live",
        outputs: ["tv", "phone"].map((deviceId) => ({ deviceId, picture: false, sound: true })),
      },
    ] as unknown as ClientSessionState["playbacks"],
  });
  expect(playPlace(live, "phone")).toEqual(["phone"]);
  expect(playDevices(live, "phone", "this phone")[1]!.playing).toBe("Listening to The gig");
});

test("Play says why it doesn't go where this Device chose, also once that one is gone", () => {
  const why = (deviceId: string, reason: "offline" | "private" | "removed") =>
    missingPlace(
      state({ playsOn: { deviceId: "phone", missing: { deviceId, reason } } }),
      "phone",
      "this phone",
    );
  expect(why("tv", "offline")).toBe("Living room TV is offline, so Play goes to this phone.");
  expect(why("gone", "removed")).toBe(
    "The device you chose was removed, so Play goes to this phone.",
  );
});

test("Several devices names what each plays, and the one with the picture leads", () => {
  const devices = playDevices(state(), "phone", "this phone");
  expect(devices.map(({ name, playing }) => [name, playing])).toEqual([
    ["This phone", undefined],
    ["Living room TV", "Playing Jazz"],
    ["Kitchen speaker", "Playing Jazz"],
  ]);
  const [phone, tv, kitchen] = devices as [
    (typeof devices)[0],
    (typeof devices)[0],
    (typeof devices)[0],
  ];
  let ticks = tickDevice(tickDevice(tickDevice(new Map(), phone), tv), kitchen);
  ticks = tickChannel(tickChannel(ticks, "phone", "picture"), "tv", "sound");
  expect(tickedOutputs(ticks, devices, true)).toEqual([
    { deviceId: "tv", picture: true, sound: false },
    { deviceId: "phone", picture: false, sound: true },
    { deviceId: "kitchen", picture: false, sound: true },
  ]);
  // Core decides what an item without a picture plays where.
  expect(tickedOutputs(ticks, devices, false)).toEqual([
    { deviceId: "phone" },
    { deviceId: "tv" },
    { deviceId: "kitchen" },
  ]);
  expect(tickChannel(ticks, "phone", "sound").has("phone")).toBe(false);
});
