import { expect, test } from "bun:test";
import { formatDay } from "../src/client/time-format";

test("a day a source sends that doesn't exist stands as it came, instead of breaking the page", () => {
  expect(formatDay("2026-10-22")).toBe("22 Oct 2026");
  expect(formatDay("2026-13-01")).toBe("2026-13-01");
});
