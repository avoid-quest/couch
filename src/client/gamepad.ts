import type { NavigationKey } from "../shared/protocol";
import { startHold } from "./hold";
import { claimKeyPresses } from "./key-presses";
import { wakeTvRest } from "./tv-rest";

type Direction = "up" | "down" | "left" | "right";
type Control = Direction | "ok" | "back";

const buttons: [Control, number][] = [
  ["ok", 0],
  ["back", 1],
  ["up", 12],
  ["down", 13],
  ["left", 14],
  ["right", 15],
];
const echoes: Record<string, Control> = {
  Enter: "ok",
  Escape: "back",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};
const echoWindow = 100;
const deadzone = 0.5;
const repeatDelay = 400;
const repeatInterval = 100;

function heldControls(pads: readonly (Gamepad | null)[]) {
  const held = new Set<Control>();
  for (const pad of pads) {
    if (pad?.mapping !== "standard") continue;
    for (const [control, index] of buttons)
      if (pad.buttons[index]?.pressed) held.add(control);
    const [x = 0, y = 0] = pad.axes;
    if (Math.max(Math.abs(x), Math.abs(y)) < deadzone) continue;
    if (Math.abs(x) > Math.abs(y)) held.add(x < 0 ? "left" : "right");
    else held.add(y < 0 ? "up" : "down");
  }
  return held;
}

export function gamepadReader(
  navigate: (key: NavigationKey) => void,
  focused: () => boolean,
  wake: () => boolean
) {
  let previous = new Set<Control>();
  let hadFocus = true;
  let ok: ReturnType<typeof startHold> | null = null;
  const repeats = new Map<Direction, number>();
  const spent = new Set<Control>();
  const pressedAt = new Map<Control, number>();
  const keyedAt = new Map<Control, number>();
  const together = (
    times: Map<Control, number>,
    control: Control,
    at: number
  ) => Math.abs(at - (times.get(control) ?? -Infinity)) < echoWindow;
  const stop = () => {
    ok?.release();
    ok = null;
    repeats.clear();
  };
  const steer = (
    direction: Direction,
    isHeld: boolean,
    isPressed: boolean,
    now: number
  ) => {
    const next = repeats.get(direction);
    if (!isHeld) repeats.delete(direction);
    else if (isPressed) {
      navigate(direction);
      repeats.set(direction, now + repeatDelay);
    } else if (next !== undefined && now >= next) {
      navigate(direction);
      repeats.set(direction, now + repeatInterval);
    }
  };
  const read = (pads: readonly (Gamepad | null)[], now: number) => {
    const held = heldControls(pads);
    const before = previous;
    const focus = focused();
    const arriving = !hadFocus;
    previous = held;
    hadFocus = focus;
    for (const control of spent) if (!held.has(control)) spent.delete(control);
    if (!focus) stop();
    if (!focus || arriving) return;
    const pressed = (control: Control) =>
      held.has(control) && !before.has(control);
    const presses = [...held].filter(pressed);
    const woke = presses.length > 0 && wake();
    for (const control of presses) {
      const echoed = together(keyedAt, control, now);
      if (echoed) keyedAt.delete(control);
      else pressedAt.set(control, now);
      if (woke || echoed) spent.add(control);
    }
    const acts = (control: Control) => pressed(control) && !spent.has(control);
    if (acts("back")) navigate("back");
    if (acts("ok")) ok = startHold(() => focused() && navigate("menu"));
    if (ok && !held.has("ok")) {
      if (ok.release()) navigate("select");
      ok = null;
    }
    for (const direction of ["up", "down", "left", "right"] as const) {
      const isHeld = held.has(direction) && !spent.has(direction);
      steer(direction, isHeld, pressed(direction), now);
    }
  };
  const key = (name: string, at: number) => {
    const control = echoes[name];
    if (!control) return false;
    const echo = previous.has(control) && together(pressedAt, control, at);
    if (echo) pressedAt.delete(control);
    else keyedAt.set(control, at);
    return echo;
  };
  return { read, key, stop };
}

export function readGamepads(navigate: (key: NavigationKey) => void) {
  let reader: ReturnType<typeof gamepadReader> | null = null;
  let frame = 0;
  const end = () => {
    cancelAnimationFrame(frame);
    reader?.stop();
    reader = null;
  };
  const poll = (now: number) => {
    const pads = navigator.getGamepads();
    if (!reader || !pads.some(Boolean)) {
      end();
      return;
    }
    reader.read(pads, now);
    frame = requestAnimationFrame(poll);
  };
  const connected = () => {
    if (reader || !navigator.getGamepads().some(Boolean)) return;
    reader = gamepadReader(navigate, () => document.hasFocus(), wakeTvRest);
    frame = requestAnimationFrame(poll);
  };
  connected();
  const unclaim = claimKeyPresses(
    (event) => reader?.key(event.key, event.timeStamp) ?? false
  );
  window.addEventListener("gamepadconnected", connected);
  return () => {
    window.removeEventListener("gamepadconnected", connected);
    unclaim();
    end();
  };
}
