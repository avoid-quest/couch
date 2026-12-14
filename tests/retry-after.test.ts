import { expect, test } from "bun:test";
import { retryAfter } from "../src/server/providers/http";

test("retryAfter keeps the delays the guide and radio-metadata code used to compute", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const cases: [string | null, number | undefined][] = [
    [null, undefined],
    ["soon", undefined],
    ["0", 30_000],
    ["45", 45_000],
    ["1e3", undefined],
    ["0x10", undefined],
    ["99999999999999999999", 900_000],
    ["Sun, 14 Dec 2026 12:05:00 GMT", 300_000],
  ];
  expect(cases.map(([header]) => retryAfter(header, now))).toEqual(cases.map(([, ms]) => ms));
});
