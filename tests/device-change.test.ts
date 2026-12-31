import { expect, test } from "bun:test";
import { isToldAt } from "../src/client/sections/settings/couch/device-change";

test("what is left of several duplicates still tells that forgetting them failed", () => {
  const changed = ["a", "b", "c"];
  // The first is gone, the others stay together.
  expect(isToldAt(["b", "c"], changed, ["b", "c"])).toBe(true);
  expect(isToldAt(["b"], changed, ["b", "c"])).toBe(false);
  // One is left, without a row for several.
  expect(isToldAt(["c"], changed, ["c"])).toBe(true);
  expect(isToldAt(["other"], changed, ["c"])).toBe(false);
  // One device's own change is told at that device alone.
  expect(isToldAt(["b", "c"], ["b"], ["b", "c"])).toBe(false);
  expect(isToldAt(["b"], ["b"], ["b", "c"])).toBe(true);
});
