import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import {
  close,
  currentLine,
  dismiss,
  dismissAll,
  dismissPlaybackFeedback,
  endUndo,
  failed,
  hold,
  loading,
  queued,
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
  queued({ title: "Film" }, nothing);
  undoable("Removed from Saved", nothing, { title: "Show" });
  expect(currentLine()).toMatchObject({ text: "Removed from Saved", detail: "Show" });
  jest.advanceTimersByTime(6_000);
  expect(currentLine()?.kind).toBe("loading");
  jest.advanceTimersByTime(60_000);
  expect(currentLine()?.kind).toBe("loading");
  isOver();
  expect(currentLine()).toBeUndefined();
});

test("a list that is done takes only its own Loading… away, not a slower one's", () => {
  const slowIsOver = loading("A long list");
  const quickIsOver = loading("A short list");
  expect(currentLine()?.detail).toBe("A short list");
  quickIsOver();
  expect(currentLine()?.detail).toBe("A long list");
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

test("what failed stays longer, says why and offers to try again", () => {
  let tries = 0;
  failed("Couldn't save.", new TypeError("Failed to fetch"), { retry: () => tries++ });
  expect(currentLine()).toMatchObject({ text: "Couldn't save", detail: "Couch didn't answer." });
  jest.advanceTimersByTime(19_000);
  currentLine()?.action?.run();
  expect(tries).toBe(1);
  jest.advanceTimersByTime(1_000);
  expect(currentLine()).toBeUndefined();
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
  undoable(
    "Stopped",
    nothing,
    { title: "Film" },
    {
      stands: ({ playbacks }) => !playbacks?.[0]?.running,
    },
  );
  dismissPlaybackFeedback("another-device");
  endUndo(state());
  expect(currentLine()?.text).toBe("Stopped");
  endUndo(state(true));
  expect(currentLine()).toBeUndefined();
  // A pointer holds it, but not past what Couch still remembers.
  undoable("Removed from Up next", nothing, undefined, { until: Date.now() + 10_000 });
  hold("pointer", true);
  jest.advanceTimersByTime(9_000);
  expect(currentLine()?.text).toBe("Removed from Up next");
  jest.advanceTimersByTime(1_100);
  expect(currentLine()).toBeUndefined();
  hold("pointer", false);
});
