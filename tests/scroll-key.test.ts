import { expect, test } from "bun:test";

import { createMemoryHistory } from "@tanstack/react-router";

import { scrollKey } from "../src/client/detail-navigation";

test("a page keeps the key of its scroll when it keeps what was opened from it, however often", () => {
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const keep = () => {
    const { href, state } = history.location;
    history.replace(href, { ...state, scrollKey: scrollKey(history.location) });
  };
  const first = scrollKey(history.location);
  keep();
  keep();
  expect(history.location.state.__TSR_key).not.toBe(first);
  expect(scrollKey(history.location)).toBe(first);
  history.push("/");
  expect(scrollKey(history.location)).not.toBe(first);
});
