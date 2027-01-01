import { expect, test } from "bun:test";

import { choiceTabIndex } from "../src/client/components/ChoiceGroup";

const options = [
  { value: "off" },
  { value: "original" },
  { value: "italian", disabled: true },
];
const stops = (chosen: string) =>
  options.map((option) => choiceTabIndex(options, chosen, option.value));

test("a remote enters a group at its chosen option", () => {
  expect(stops("original")).toEqual([-1, 0, -1]);
});

test("a group whose choice can't have the focus keeps its first option as the way in", () => {
  expect(stops("german")).toEqual([undefined, undefined, undefined]);
  expect(stops("italian")).toEqual([undefined, undefined, undefined]);
});
