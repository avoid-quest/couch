import { expect, test, jest } from "bun:test";

import { gamepadReader } from "../src/client/gamepad";
import { keyPresses } from "../src/client/key-presses";
import type { NavigationKey } from "../src/shared/protocol";
import { standIn } from "./values.fixture";

const pad = (
  pressed: number[] = [],
  axes = [0, 0],
  mapping: GamepadMappingType = "standard"
) =>
  standIn<Gamepad>({
    mapping,
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => ({
      pressed: pressed.includes(index),
    })),
  });

function controller(wake = () => false) {
  const keys: NavigationKey[] = [];
  let focused = true;
  const reader = gamepadReader(
    (key) => keys.push(key),
    () => focused,
    wake
  );
  const read = (pads: Gamepad[], focus: boolean, now: number) => {
    focused = focus;
    reader.read(pads, now);
  };
  const blur = () => {
    focused = false;
  };
  return { keys, read, key: reader.key, blur };
}

test("a controller moves Couch only while it has focus, and a press that gave it focus is not OK", () => {
  const { keys, read } = controller();
  read([pad([13])], false, 0);
  read([pad()], false, 16);
  read([pad([0])], false, 32);
  read([pad([0])], true, 48);
  read([pad()], true, 64);
  expect(keys).toEqual([]);
  read([pad([], [0.1, 0.9])], true, 80);
  read([pad([1])], true, 96);
  read([pad([0])], true, 112);
  read([pad()], true, 128);
  read([pad([0, 12], [0, 0], "")], true, 144);
  read([pad()], true, 160);
  expect(keys).toEqual(["down", "back", "select"]);
});

test("a held direction repeats until Couch loses focus", () => {
  const { keys, read } = controller();
  read([pad([15])], true, 0);
  read([pad([15])], true, 300);
  read([pad([15])], true, 450);
  read([pad([15])], true, 560);
  read([pad([15])], false, 700);
  read([pad([15])], true, 1000);
  read([pad([15])], true, 2000);
  expect(keys).toEqual(["right", "right", "right"]);
});

test("a controller press that wakes the resting TV does nothing else until it is released", () => {
  let resting = true;
  const { keys, read } = controller(() => {
    const woke = resting;
    resting = false;
    return woke;
  });
  read([pad([15])], true, 0);
  read([pad([15])], true, 500);
  read([pad([15])], true, 700);
  read([pad()], true, 800);
  resting = true;
  read([pad([0])], true, 900);
  read([pad([0])], true, 1500);
  read([pad()], true, 1600);
  expect(keys).toEqual([]);
  read([pad([15])], true, 1700);
  expect(keys).toEqual(["right"]);
});

test("a key press that wakes the resting TV is taken whole: keydown, repeats and keyup", () => {
  const presses = keyPresses();
  let resting = true;
  presses.claim(() => {
    const woke = resting;
    resting = false;
    return woke;
  });
  const key = (type: string, name: string, repeat = false) =>
    presses.takes({ type, key: name, repeat, timeStamp: 0 });
  expect(key("keydown", "Enter")).toBe(true);
  expect(key("keydown", "Enter", true)).toBe(true);
  expect(key("keyup", "Enter")).toBe(true);
  expect(key("keydown", "Enter")).toBe(false);
  expect(key("keyup", "Enter")).toBe(false);
  resting = true;
  expect(key("keydown", "ArrowRight")).toBe(true);
  expect(key("keydown", "ArrowRight", true)).toBe(true);
  expect(key("keydown", "ArrowDown")).toBe(false);
  expect(key("keyup", "ArrowRight")).toBe(true);
});

test("a controller press that also arrives as its key acts once, whichever comes first", () => {
  const { keys, read, key } = controller();
  expect(key("ArrowDown", 0)).toBe(false);
  read([pad([13])], true, 16);
  read([pad([13])], true, 600);
  read([pad()], true, 700);
  expect(keys).toEqual([]);
  read([pad([0])], true, 1000);
  expect(key("Enter", 1020)).toBe(true);
  read([pad()], true, 1050);
  expect(keys).toEqual(["select"]);
  read([pad([1])], true, 2000);
  read([pad()], true, 2100);
  expect(key("Escape", 3000)).toBe(false);
  read([pad([1])], true, 4000);
  expect(keys).toEqual(["select", "back", "back"]);
});

test("a quick second tap with its echo acts again, and a keyboard's key counts when the control is up", () => {
  const { keys, read, key } = controller();
  read([pad([13])], true, 0);
  expect(key("ArrowDown", 16)).toBe(true);
  read([pad()], true, 32);
  read([pad([13])], true, 64);
  expect(key("ArrowDown", 80)).toBe(true);
  read([pad()], true, 96);
  expect(key("ArrowUp", 1000)).toBe(false);
  read([pad([12])], true, 1016);
  read([pad()], true, 1032);
  expect(key("ArrowUp", 1064)).toBe(false);
  read([pad([12])], true, 1080);
  read([pad()], true, 1096);
  expect(keys).toEqual(["down", "down"]);
  read([pad([0])], true, 2000);
  read([pad()], true, 2016);
  expect(key("Enter", 2040)).toBe(false);
});

test("a held A whose menu comes due after Couch lost focus opens nothing", () => {
  jest.useFakeTimers();
  try {
    const { keys, read, blur } = controller();
    read([pad([0])], true, 0);
    blur();
    jest.runAllTimers();
    expect(keys).toEqual([]);
  } finally {
    jest.useRealTimers();
  }
});
