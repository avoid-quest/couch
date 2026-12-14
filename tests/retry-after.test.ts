import { expect, test } from "bun:test";
import { retryAfter } from "../src/server/providers/http";

test("retryAfter reads delay-seconds digits or a GMT HTTP-date, held between 30 s and 15 min", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const cases: [string | null, number | undefined][] = [
    [null, undefined],
    ["soon", undefined],
    ["0", 30_000],
    ["45", 45_000],
    ["1e3", undefined],
    ["0x10", undefined],
    ["4.5", undefined],
    ["99999999999999999999", undefined],
    ["Sun, 14 Dec 2026 12:05:00 GMT", 300_000],
    ["Sun, 14 Dec 2026 11:00:00 GMT", 30_000],
    ["2026-12-14T12:05:00Z", undefined],
    ["Sun, 14 Dec 2026 13:05:00 +0100", undefined],
  ];
  expect(cases.map(([header]) => retryAfter(header, now))).toEqual(cases.map(([, ms]) => ms));
});
