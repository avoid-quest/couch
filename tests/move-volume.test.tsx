import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import type { Action } from "../src/shared/protocol";
import { moveVolume } from "../src/client/session/move-volume";

// The volume's own handlers, without a page: as much of React's hooks as they use.
type Hook = { current: unknown; deps?: unknown[]; leave?: void | (() => void) };
let hooks: Hook[] = [],
  at = 0,
  view = { playback: "film", player: { volume: 40 } };
const hook = (first: () => unknown) => (hooks[at++] ??= { current: first() });
const react = await import("react");
mock.module("react", () => ({
  ...react,
  useContext: () => ({ readObservation: () => view }),
  useRef: (first: unknown) => hook(() => ({ current: first })).current,
  useState: (first: unknown) => {
    const cell = hook(() => first);
    return [cell.current, (next: unknown) => (cell.current = next)];
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const cell = hook(() => undefined);
    if (cell.deps && deps.every((dep, index) => dep === cell.deps![index])) return;
    cell.leave?.();
    cell.deps = deps;
    cell.leave = effect();
  },
}));
const page = new EventTarget();
Object.assign(globalThis, { window: page });
const { useVolume } = await import("../src/client/components/RangeControl");

let sent: Action[] = [],
  answers: ((ok: boolean) => void)[] = [];
/** Core, which answers when `answer` says so. */
const run = (action: Action) => {
  sent.push(action);
  return new Promise<boolean>((resolve) => answers.push(resolve));
};
const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};
const answer = async (ok = true) => {
  answers.shift()!(ok);
  await settle();
};
const pass = async (ms: number) => {
  jest.advanceTimersByTime(ms);
  await settle();
};
const step = (volume: number): Action => ({ type: "volume", volume, moving: true });
const last = (volume: number): Action => ({ type: "volume", volume });

beforeEach(() => {
  jest.useFakeTimers();
  [sent, answers, hooks] = [[], [], []];
  view = { playback: "film", player: { volume: 40 } };
});
afterEach(() => void jest.useRealTimers());

const moving = (isMuted = false) => moveVolume(run, { isMuted, last });

test("a volume that moves goes one step at a time, about ten a second, always the newest", async () => {
  const move = moving();
  move.to(41);
  move.to(42);
  move.to(43);
  expect(sent).toEqual([step(41)]);
  // Not before the last was answered, however long that takes.
  await pass(500);
  expect(sent).toHaveLength(1);
  await answer();
  expect(sent).toEqual([step(41), step(43)]);
  // Nor sooner than a tenth of a second after it.
  await answer();
  move.to(44);
  move.to(45);
  await pass(90);
  expect(sent).toHaveLength(2);
  await pass(10);
  expect(sent).toEqual([step(41), step(43), step(45)]);
});

test("the last one goes at once and without `moving`, and nothing after it", async () => {
  const move = moving();
  move.to(41);
  move.to(50);
  const ended = move.end(52);
  expect(sent).toEqual([step(41), last(52)]);
  await answer();
  await pass(1_000);
  expect(sent).toHaveLength(2);
  await answer();
  expect(await ended).toBe(true);
});

test("a step that is refused doesn't stop the next, and only the last one's answer counts", async () => {
  const move = moving();
  move.to(41);
  move.to(42);
  await answer(false);
  await pass(100);
  await answer(false);
  const ended = move.end(43);
  await answer(false);
  expect(sent).toEqual([step(41), step(42), last(43)]);
  expect(await ended).toBe(false);
});

test("raised while it is muted it is heard from its first step on, once, and muted again if it is taken back", async () => {
  const unmute: Action = { type: "mute", muted: false };
  const move = moving(true);
  move.to(0);
  await answer();
  move.to(10);
  await pass(100);
  expect(sent).toEqual([step(0), step(10)]);
  await answer();
  expect(sent.at(-1)).toEqual(unmute);
  await answer();
  void move.end(20);
  await answer();
  expect(sent).toEqual([step(0), step(10), unmute, last(20)]);

  sent = [];
  const back = moving(true);
  back.to(10);
  await answer();
  await answer();
  back.cancel(5);
  expect(sent).toEqual([step(10), unmute, { type: "mute", muted: true }, last(5)]);

  // Let go before its first step was answered, the last one brings it.
  [sent, answers] = [[], []];
  const quick = moving(true);
  quick.to(10);
  void quick.end(12);
  await answer();
  await answer();
  expect(sent).toEqual([step(10), last(12), unmute]);
});

// What the shared slider (VolumeControl, AudioSlider) tells, in its order.
class InSlider {
  closest = () => this;
}
Object.assign(globalThis, { Element: InSlider });
const target = new InSlider();
type Keys = ReturnType<typeof useVolume>["keys"];
const event = <Name extends keyof Keys>(more: object) =>
  ({ target, preventDefault() {}, stopPropagation() {}, ...more }) as unknown as Parameters<
    Keys[Name]
  >[0];
/** The slider on a page: `draw` is each time React would. */
function slider(deviceId?: string) {
  const playback = deviceId ? undefined : "film";
  const draw = (changes: { playback?: string; disabled?: boolean; value?: number } = {}) => {
    at = 0;
    return useVolume({
      value: 40,
      disabled: false,
      playback,
      step: 5,
      begin: () => moveVolume(run, { deviceId, isMuted: false, last }),
      ...changes,
    });
  };
  const down = (volume: number) => {
    draw().keys.onPointerDownCapture(event({ button: 0 }));
    draw().change(volume);
  };
  const drag = async (...volumes: number[]) => {
    down(volumes[0]!);
    for (const volume of volumes) {
      draw().keys.onPointerMoveCapture();
      draw().change(volume);
      await settle();
    }
  };
  const press = (key: string) => draw().keys.onKeyDownCapture(event({ key }));
  /** Escape, a pointer that is gone, a slider that goes away or is switched off: the volume from before, then that. */
  const takeBack = () => {
    draw().change(40);
    draw().cancel();
  };
  return { draw, down, drag, press, takeBack };
}

test("a slider plays while it moves, shows the finger, and ends with the last one", async () => {
  const { draw, drag } = slider();
  await drag(50, 60);
  expect(sent).toEqual([step(50)]);
  expect(draw({ value: 41 }).shown).toBe(60);
  draw().commit(60);
  expect(sent).toEqual([step(50), last(60)]);
});

test("a press isn't a step yet: the finger may be about to scroll, and then nothing is sent", async () => {
  const { down, takeBack } = slider();
  down(90);
  await settle();
  takeBack();
  await settle();
  expect(sent).toEqual([]);
});

test("a press that is let go counts, without a step before it", async () => {
  const { draw, down } = slider();
  // A mouse was over it before.
  draw().keys.onPointerMoveCapture();
  down(90);
  await settle();
  draw().commit(90);
  expect(sent).toEqual([last(90)]);
});

test("keys and the wheel stay single steps, none of them moving", async () => {
  const { draw, press } = slider();
  press("ArrowRight");
  press("ArrowRight");
  expect(sent).toEqual([last(45), last(50)]);
  // The slider tells a turn of the wheel and that it counts at once, under a mouse that has just moved.
  draw().keys.onPointerMoveCapture();
  draw().change(51);
  draw().commit(51);
  await settle();
  expect(sent.slice(2)).toEqual([last(51)]);
});

test("a drag that is taken back gives the volume from before, not moving, and nothing after it", async () => {
  const { drag, takeBack } = slider();
  await drag(50);
  // Its finger rested, so the next step would go at once.
  await answer();
  await pass(200);
  takeBack();
  await answer();
  await pass(1_000);
  expect(sent).toEqual([step(50), last(40)]);
});

test("a page that goes away takes the move back, too", async () => {
  await slider().drag(50, 60);
  page.dispatchEvent(new Event("pagehide"));
  expect(sent).toEqual([step(50), last(40)]);
});

test("what this window controls by then keeps its own volume", async () => {
  const goes = slider();
  await goes.drag(90);
  view = { playback: "radio", player: { volume: 15 } };
  goes.takeBack();
  expect(sent).toEqual([step(90), last(15)]);

  // A device's own volume is that device's, whatever plays there.
  [sent, hooks] = [[], []];
  const own = slider("tv");
  await own.drag(90);
  own.takeBack();
  expect(sent).toEqual([
    { type: "volume", volume: 90, deviceId: "tv", moving: true },
    { type: "volume", volume: 40, deviceId: "tv" },
  ]);
});
