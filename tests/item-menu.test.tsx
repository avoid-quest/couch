import { expect, test, afterEach, beforeEach, jest } from "bun:test";

import { startHold } from "../src/client/hold";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("a press released before the hold acts once on release; one held opens the menu once and doesn't act", () => {
  let held = 0;
  const short = startHold(() => held++, 40);
  jest.advanceTimersByTime(39);
  expect(short.release()).toBe(true);
  jest.advanceTimersByTime(40);
  expect(held).toBe(0);
  const long = startHold(() => held++, 40);
  jest.advanceTimersByTime(39);
  expect(held).toBe(0);
  jest.advanceTimersByTime(1);
  expect(held).toBe(1);
  expect(long.release()).toBe(false);
  jest.advanceTimersByTime(40);
  expect(held).toBe(1);
});
