import { expect, test } from "bun:test";

import { orAborted } from "../src/server/or-aborted";

test("who gives up gets their reason at once, also when the work is done just then", async () => {
  const caller = new AbortController();
  const work = Promise.withResolvers<string>();
  const waiting = orAborted(work.promise, caller.signal);
  caller.abort(new Error("left"));
  await expect(waiting).rejects.toThrow("left");
  work.reject(new Error("nobody waits for this any more"));
  await expect(
    orAborted(Promise.resolve("done"), caller.signal)
  ).rejects.toThrow("left");
});

test("work that ends before anybody gives up gives its answer or its error", async () => {
  const { signal } = new AbortController();
  expect(await orAborted(Promise.resolve("done"), signal)).toBe("done");
  await expect(
    orAborted(Promise.reject(new Error("failed")), signal)
  ).rejects.toThrow("failed");
});
