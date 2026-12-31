import { expect, test } from "bun:test";
import {
  homeEditorAliases,
  settingsAliases,
  settingsPageForPath,
  settingsPagePath,
} from "../src/shared/settings-pages";

test("an earlier Settings address opens the page that holds its rows now", () => {
  const opens = (path: string) => settingsPagePath(settingsAliases[path] ?? null);
  expect(opens("/settings/couch/sound")).toBe("/settings/couch/tv");
  expect(opens("/settings/bluetooth")).toBe("/settings/couch/tv");
  expect(opens("/settings/device/updates")).toBe("/settings/couch/updates");
  expect(opens("/settings/connection")).toBe("/settings/couch/devices");
  // Home's rows are arranged on Home, whatever address one kept.
  for (const path of homeEditorAliases) {
    expect(settingsAliases[path]).toBeUndefined();
    expect(settingsPageForPath(path)).toBeNull();
  }
  // A page of its own again: an alias would never be asked, but would say something else.
  for (const path of Object.keys(settingsAliases)) expect(settingsPageForPath(path)).toBeNull();
});
