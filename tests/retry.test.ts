import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { createRetry } from "../src/client/session/retry";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test("Try again brings a waiting try forward, and leaves one on its way or a working connection alone", () => {
  let tries = 0;
  const retry = createRetry(() => tries++);
  retry.now();
  retry.waiting();
  expect(tries).toBe(0);
  retry.later();
  expect(retry.isFirst).toBe(false);
  retry.now();
  // On its way now: pressed again, it doesn't start over.
  retry.now();
  jest.advanceTimersByTime(60_000);
  expect(tries).toBe(1);
  retry.later();
  jest.advanceTimersByTime(999);
  expect(tries).toBe(1);
  jest.advanceTimersByTime(1);
  expect(tries).toBe(2);
  retry.worked();
  expect(retry.isFirst).toBe(true);
});

test("Try again gives up a connection that went silent, once, and tries a new one", () => {
  let tries = 0,
    given = 0;
  const retry = createRetry(() => tries++);
  retry.silent(() => given++);
  // The page that comes back into sight leaves it: the network may return to it.
  retry.waiting();
  expect([given, tries]).toEqual([0, 0]);
  retry.now();
  expect([given, tries]).toEqual([1, 1]);
  // The page stays: it reconnects, it doesn't connect for the first time.
  expect(retry.isFirst).toBe(false);
  retry.now();
  expect([given, tries]).toEqual([1, 1]);

  retry.silent(() => given++);
  retry.back();
  retry.now();
  expect([given, tries]).toEqual([1, 1]);
});
