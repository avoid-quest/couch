import { expect, test } from "bun:test";
import { arrangeHome, keptOrder } from "../src/client/sections/home/home-rows";

const ids = (items: { id: string }[]) => items.map((item) => item.id);
const order = ["nts-1", "nts-2", "lyl", "sygma"];

test("a station that starts playing keeps its place in the row Home opened with", () => {
  // Recents put the station that just played first; Home keeps the order it opened with.
  const playing = [{ id: "nts-2" }, { id: "nts-1" }, { id: "lyl" }, { id: "sygma" }];
  expect(ids(keptOrder(order, playing, (item) => item.id))).toEqual(order);
});

test("items Home hasn't shown yet follow the ones it has, in their own order", () => {
  const changed = [
    { id: "new-b" },
    { id: "lyl" },
    { id: "new-a" },
    { id: "nts-1" },
    { id: "sygma" },
  ];
  expect(ids(keptOrder(order, changed, (item) => item.id))).toEqual([
    "nts-1",
    "lyl",
    "sygma",
    "new-b",
    "new-a",
  ]);
});

test("the first row that has something leads Home, and one that isn't known yet keeps the place", () => {
  const rows = (["continue", "new", "radio"] as const).map((id) => ({ id, shown: true }));
  const lead = (filled: Record<string, boolean | undefined>, isFirstVisit = false) =>
    arrangeHome(rows, (id) => filled[id], isFirstVisit).lead;
  expect(lead({ continue: true, new: true, radio: true })).toBe("continue");
  expect(lead({ continue: false, new: true, radio: true })).toBe("new");
  // Else the page would jump once Core says what was left halfway.
  expect(lead({ continue: undefined, new: true, radio: true })).toBe("continue");
  expect(lead({ continue: false, new: false, radio: false })).toBeUndefined();
});

test("on a first visit something to play leads, and what one follows comes under it", () => {
  const rows = (["continue", "later", "new", "radio"] as const).map((id) => ({ id, shown: true }));
  const home = arrangeHome(rows, () => undefined, true);
  expect(home.lead).toBe("radio");
  expect(ids(home.rows)).toEqual(["radio", "new", "continue", "later"]);
});
