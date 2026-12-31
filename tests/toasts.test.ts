import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import {
  close,
  currentLine,
  dismiss,
  dismissAll,
  failed,
  hold,
  loading,
  queued,
  undoable,
  waitingForTap,
} from "../src/client/toasts";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  dismissAll();
  jest.useRealTimers();
});
const nothing = () => {};

test("a new line replaces the last, and a list that loads is back once it is gone", () => {
  loading("A list");
  queued({ title: "Film" }, nothing);
  undoable("Removed from Saved", nothing, { title: "Show" });
  expect(currentLine()).toMatchObject({ text: "Removed from Saved", detail: "Show" });
  jest.advanceTimersByTime(6_000);
  expect(currentLine()?.kind).toBe("loading");
  jest.advanceTimersByTime(60_000);
  expect(currentLine()?.kind).toBe("loading");
  dismiss("loading");
  expect(currentLine()).toBeUndefined();
});

test("nothing covers, replaces or closes Tap to hear: without the tap this device stays silent", () => {
  waitingForTap(nothing);
  failed("The sound didn't start.", new Error("audio context closed"));
  loading("A list");
  expect(currentLine()?.kind).toBe("tap-to-hear");
  dismiss("loading");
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
