import { expect, test } from "bun:test";
import { findSettings, settings } from "../src/client/sections/settings/settings-list";
import { settingsPages } from "../src/shared/settings-pages";

const find = (text: string) =>
  findSettings(settings, text, (page) => settingsPages[page].label).map(({ label }) => label);

test("Settings finds a row by its name, its section and the words people use for it", () => {
  expect(find("bluetooth")).toEqual(["Bluetooth"]);
  expect(find("captions")).toEqual(["Subtitles"]);
  expect(find("wifi")).toEqual(["Share on network"]);
  expect(find("QR")).toEqual(["Pair a device"]);
  // Every word counts, each from its beginning, in any order.
  expect(find("lang aud")).toEqual(["Audio language"]);
  expect(find("ridge")).toEqual([]);
  // A row called that comes before one that others call that.
  expect(find("speed")[0]).toBe("Speed");
  expect(find("screen")[0]).toContain("creen");
  expect(find("  ")).toEqual([]);
});
