import { expect, test } from "bun:test";

import {
  findSettings,
  settings,
} from "../src/client/sections/settings/settings-list";
import { settingsPages } from "../src/shared/settings-pages";

const find = (text: string) =>
  findSettings(settings, text, (page) =>
    page === "home" ? "Home" : settingsPages[page].label
  ).map(({ label }) => label);

test("Settings finds a row by its name, its section and the words people use for it", () => {
  expect(find("bluetooth")).toEqual(["Bluetooth"]);
  expect(find("captions")).toEqual(["Subtitles"]);
  expect(find("wifi")).toEqual(["Share on network"]);
  expect(find("rows")).toEqual(["Edit Home"]);
  expect(find("QR")).toEqual(["Pair a device"]);
  expect(find("lang aud")).toEqual(["Audio language"]);
  expect(find("ridge")).toEqual([]);
  expect(find("Wi-Fi")).toEqual(["Share on network"]);
  expect(find("wi fi")).toContain("Share on network");
  expect(find("air play")).toEqual(["Receive AirPlay"]);
  expect(find("air play code")).toEqual(["Receive AirPlay"]);
  expect(find("full screen")).toEqual(["TV mode"]);
  expect(find("textsize")).toEqual(["Text size", "Text size on TVs"]);
  expect(find("languages")).toEqual(["Audio language", "Subtitles"]);
  expect(find("screens")).toContain("Screen");
  expect(find("s")).not.toContain("Name");
  expect(find("make admin")).toEqual(["All devices"]);
  expect(find("speed")[0]).toBe("Speed");
  expect(find("screen")[0]).toContain("creen");
  expect(find("  ")).toEqual([]);
});

test("Settings finds a row with a letter wrong, but never for a short word that is right as it is", () => {
  expect(find("blutooth")).toEqual(["Bluetooth"]);
  expect(find("subtitels")).toEqual(["Subtitles"]);
  for (const word of ["love", "black", "clash"]) expect(find(word)).toEqual([]);
});
