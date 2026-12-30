import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { connectAlive } from "../src/client/session/alive";

const page = { hidden: false };
let hearsLive = false;
let happened: string[] = [];
let alive: ReturnType<typeof connectAlive>;
beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(globalThis, { document: page });
  page.hidden = false;
  hearsLive = false;
  happened = [];
  alive = connectAlive({
    ask: () => happened.push("ask"),
    silent: () => happened.push("silent"),
    back: () => happened.push("back"),
    hearsLive: () => hearsLive,
  });
});
afterEach(() => {
  alive.close();
  jest.useRealTimers();
});

test("a Core that stops answering is noticed within 10 s, and again when it answers", () => {
  jest.advanceTimersByTime(5_000);
  alive.heard();
  expect(happened).toEqual(["ask"]);
  jest.advanceTimersByTime(10_000);
  expect(happened).toEqual(["ask", "ask", "silent"]);
  // One question is on its way already; more would only wait behind it.
  jest.advanceTimersByTime(60_000);
  expect(happened).toEqual(["ask", "ask", "silent"]);
  alive.heard();
  expect(happened.at(-1)).toBe("back");
});

test("a page out of sight asks nothing, and asks anew before it calls Core silent", () => {
  page.hidden = true;
  jest.advanceTimersByTime(600_000);
  expect(happened).toEqual([]);
  page.hidden = false;
  jest.advanceTimersByTime(5_000);
  page.hidden = true;
  jest.advanceTimersByTime(600_000);
  page.hidden = false;
  jest.advanceTimersByTime(5_000);
  expect(happened).toEqual(["ask", "ask"]);
});

test("a page that hears Live out of sight notices that Core is gone, so that the phone can sleep", () => {
  page.hidden = true;
  hearsLive = true;
  jest.advanceTimersByTime(10_000);
  expect(happened).toEqual(["ask", "silent"]);
});
