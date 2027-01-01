import { expect, test } from "bun:test";

import { formatDay, formatSeen } from "../src/client/time-format";

test("a day a source sends that doesn't exist stands as it came, instead of breaking the page", () => {
  expect(formatDay("2026-10-22")).toBe("22 Oct 2026");
  expect(formatDay("2026-13-01")).toBe("2026-13-01");
});

test("how long ago something was is said in English, whatever the browser speaks", () => {
  const now = new Date("2026-12-31T16:00").getTime();
  expect(formatSeen(new Date("2026-12-29T10:00").getTime(), now)).toBe(
    "Tuesday"
  );
  expect(formatSeen(new Date("2026-10-03T10:00").getTime(), now)).toBe("3 Oct");
  expect(formatSeen(new Date("2025-10-03T10:00").getTime(), now)).toBe(
    "3 Oct 2025"
  );
});
