import { expect, test } from "bun:test";

import { isToldAt } from "../src/client/sections/settings/couch/device-change";

test("what is left of several duplicates still tells that forgetting them failed", () => {
  const changed = ["a", "b", "c"];
  expect(isToldAt(["b", "c"], changed, ["b", "c"])).toBe(true);
  expect(isToldAt(["b"], changed, ["b", "c"])).toBe(false);
  expect(isToldAt(["c"], changed, ["c"])).toBe(true);
  expect(isToldAt(["other"], changed, ["c"])).toBe(false);
  expect(isToldAt(["b", "c"], ["b"], ["b", "c"])).toBe(false);
  expect(isToldAt(["b"], ["b"], ["b", "c"])).toBe(true);
});
