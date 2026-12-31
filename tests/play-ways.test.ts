import { expect, test } from "bun:test";
import type { ClientSessionState } from "../src/client/session/session";
import {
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

test("Play starts on every Device that plays along where it goes, that one first", () => {
  expect(playPlace(state({ playsOn: { deviceId: "phone" } }), "phone")).toEqual(["phone"]);
  const onTv = state({ playsOn: { deviceId: "tv" } });
  expect(playPlace(onTv, "phone")).toEqual(["tv", "kitchen"]);
  // One that closed its page keeps its place there, but nothing starts on it.
  const gone = onTv.devices!.map((item) => ({ ...item, online: item.id !== "kitchen" }));
  expect(playPlace({ ...onTv, devices: gone }, "phone")).toEqual(["tv"]);
});

test("a Live source's audience isn't where Play starts", () => {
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
});

test("Several devices names what each plays there, the one with the picture first", () => {
  const devices = playDevices(state(), "phone", "this phone");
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
  // What the TV stops sharing while the list is open goes, and so does a Device left with nothing.
  const changed = devices.map((item) => ({ ...item, picture: item.id === "phone", sound: true }));
  expect(tickedOutputs(ticks, changed, true).map((output) => output.deviceId)).toEqual([
    "phone",
    "kitchen",
  ]);
  // Core decides what an item without a picture plays where.
  expect(tickedOutputs(ticks, devices, false)).toEqual([
    { deviceId: "phone" },
    { deviceId: "tv" },
    { deviceId: "kitchen" },
  ]);
  expect(tickChannel(ticks, "phone", "sound").has("phone")).toBe(false);
});
