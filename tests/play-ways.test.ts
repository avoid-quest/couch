import { expect, test } from "bun:test";
import type { ClientSessionState } from "../src/client/session/session";
import {
  groupAmong,
  groupOutputs,
  isNewGroup,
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

const room = {
  id: "room",
  name: "Living room",
  outputs: [{ deviceId: "tv" }, { deviceId: "kitchen" }],
};
const floor = {
  id: "floor",
  name: "Downstairs",
  outputs: [...room.outputs, { deviceId: "phone" }],
};

test("a group gives its name to where it plays, also with a device that joined later", () => {
  const name = (ids: string[], groups = [room]) =>
    placeName(state({ groups }), ids, "phone", "this phone");
  expect(name(["kitchen", "tv"])).toBe("Living room");
  expect(name(["phone", "tv", "kitchen"])).toBe("Living room + 1");
  // Half of it isn't the group, and of two that fit the larger one says more.
  expect(name(["tv"])).toBe("Living room TV");
  expect(name(["phone", "tv", "kitchen"], [room, floor])).toBe("Downstairs");
  expect(groupAmong(state({ groups: [room] }), ["tv", "phone"])).toBeUndefined();
});

test("a group plays on its devices that are on, each as the group has it", () => {
  const seen = { ...room, outputs: [{ deviceId: "tv", sound: false }, { deviceId: "kitchen" }] };
  expect(groupOutputs(seen, [{ id: "phone" }, { id: "tv" }])).toEqual([
    { deviceId: "tv", sound: false },
  ]);
  expect(groupOutputs(room, [{ id: "phone" }])).toEqual([]);
});

test("a group with a device that is off is still that group, on the others", () => {
  const off = state({ groups: [floor] });
  const devices = off.devices!.map((item) => ({ ...item, online: item.id !== "tv" }));
  const now = { ...off, devices };
  expect(placeName(now, ["phone", "kitchen"], "phone", "this phone")).toBe("Downstairs");
  expect(isNewGroup(now, ["phone", "kitchen"])).toBe(false);
  // On, it is missing there.
  expect(placeName(off, ["phone", "kitchen"], "phone", "this phone")).toBe("this phone + 1");
  expect(isNewGroup(off, ["phone", "kitchen"])).toBe(true);
});

test("one device alone is never a group, neither by name nor to save", () => {
  const known = state({ groups: [room] });
  const devices = known.devices!.map((item) => ({ ...item, online: item.id === "tv" }));
  expect(placeName({ ...known, devices }, ["tv"], "phone", "this phone")).toBe("Living room TV");
  expect(isNewGroup(known, ["phone"])).toBe(false);
  expect(isNewGroup(known, ["phone", "tv", "kitchen"])).toBe(true);
});
