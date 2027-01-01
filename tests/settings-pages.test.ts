import { expect, test } from "bun:test";

import {
  homeEditorAliases,
  settingsAliases,
  settingsPageForPath,
  settingsPagePath,
} from "../src/shared/settings-pages";

test("an earlier Settings address opens the page that holds its rows now", () => {
  const opens = (path: string) =>
    settingsPagePath(settingsAliases[path] ?? null);
  expect(opens("/settings/couch/sound")).toBe("/settings/couch/tv");
  expect(opens("/settings/bluetooth")).toBe("/settings/couch/tv");
  expect(opens("/settings/device/updates")).toBe("/settings/couch/updates");
  expect(opens("/settings/connection")).toBe("/settings/couch/devices");
  for (const path of homeEditorAliases) {
    expect(settingsAliases[path]).toBeUndefined();
    expect(settingsPageForPath(path)).toBeNull();
  }
  for (const path of Object.keys(settingsAliases))
    expect(settingsPageForPath(path)).toBeNull();
});
