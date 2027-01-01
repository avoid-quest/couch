import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import {
  close,
  currentLine,
  dismiss,
  dismissAll,
  endUndo,
  failed,
  hold,
  loading,
  undoable,
  waitingForTap,
} from "../src/client/toasts";
import type { SessionState } from "../src/shared/protocol";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  dismissAll();
  jest.useRealTimers();
});
const nothing = () => {};

test("a new line replaces the last, and a list that loads is back once it is gone", () => {
  const isOver = loading("A list");
  undoable("Queued", nothing);
  undoable("Removed", nothing);
  expect(currentLine()?.text).toBe("Removed");
  jest.advanceTimersByTime(6_000);
  expect(currentLine()?.kind).toBe("loading");
  jest.advanceTimersByTime(60_000);
  expect(currentLine()?.kind).toBe("loading");
  isOver();
  expect(currentLine()).toBeUndefined();
});

test("two lists that load say so until both are done", () => {
  const slowIsOver = loading("A long list");
  loading("A short list")();
  expect(currentLine()?.kind).toBe("loading");
  slowIsOver();
  expect(currentLine()).toBeUndefined();
});

test("nothing covers, replaces or closes Tap to hear: without the tap this device stays silent", () => {
  waitingForTap(nothing);
  failed("The sound didn't start.", new Error("audio context closed"));
  const isOver = loading("A list");
  expect(currentLine()?.kind).toBe("tap-to-hear");
  isOver();
  close();
  jest.advanceTimersByTime(60_000);
  expect(currentLine()?.kind).toBe("tap-to-hear");
  // What it hid has its whole time once somebody tapped, in Couch's words.
  waitingForTap(nothing);
  undoable("Hidden", nothing);
  jest.advanceTimersByTime(60_000);
  dismiss("tap-to-hear");
  expect(currentLine()?.text).toBe("Hidden");
  jest.advanceTimersByTime(6_000);
  expect(currentLine()).toBeUndefined();
  failed("The sound didn't start.", new Error("audio context closed"));
  expect(currentLine()?.detail).toBeUndefined();
});

test("what failed stays longer: with Try again, or with why, which helps only who can't", () => {
  let tries = 0;
  failed("Couldn't save.", new TypeError("Failed to fetch"), { retry: () => tries++ });
  expect(currentLine()).toMatchObject({ text: "Couldn't save", detail: undefined });
  jest.advanceTimersByTime(9_000);
  currentLine()?.action?.run();
  expect(tries).toBe(1);
  jest.advanceTimersByTime(1_000);
  expect(currentLine()).toBeUndefined();
  failed("Couldn't save.", new TypeError("Failed to fetch"));
  expect(currentLine()?.detail).toBe("Couch didn't answer.");
});

test("a line stays while somebody points at it, for the rest of its time", () => {
  undoable("Hidden", nothing);
  jest.advanceTimersByTime(5_000);
  hold("pointer", true);
  jest.advanceTimersByTime(60_000);
  expect(currentLine()?.text).toBe("Hidden");
  hold("pointer", false);
  jest.advanceTimersByTime(900);
  expect(currentLine()?.text).toBe("Hidden");
  jest.advanceTimersByTime(200);
  expect(currentLine()).toBeUndefined();
});

test("an Undo ends when it can't be done any more, not because the page looks at another device", () => {
  const state = (running?: true) =>
    ({ playbacks: [{ id: "film", running, outputs: [] }] }) as unknown as SessionState;
  undoable("Stopped here", nothing, {
    stands: ({ playbacks }) => !playbacks?.[0]?.running,
  });
  endUndo(state());
  expect(currentLine()?.text).toBe("Stopped here");
  endUndo(state(true));
  expect(currentLine()).toBeUndefined();
  // A pointer holds it, but not past what Couch still remembers.
  undoable("Removed from Up next", nothing, { until: Date.now() + 10_000 });
  hold("pointer", true);
  jest.advanceTimersByTime(9_000);
  expect(currentLine()?.text).toBe("Removed from Up next");
  jest.advanceTimersByTime(1_100);
  expect(currentLine()).toBeUndefined();
  hold("pointer", false);
});
