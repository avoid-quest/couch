import { expect, test } from "bun:test";
import { holdOf } from "../src/client/session/media-session";

test("Android keeps the page from song to song; elsewhere the player's own element is enough", () => {
  const playing = { ownElement: true, playing: true, loading: false };
  const nextLoads = { ownElement: true, playing: false, loading: true };
  const paused = { ownElement: true, playing: false, loading: false };
  // undefined: it goes on as it was, so an item that loads paused doesn't take the sound from another app.
  const android = [playing, nextLoads, paused].map((now) => holdOf(now, true));
  expect(android).toEqual(["playing", undefined, "paused"]);
  const elsewhere = [playing, nextLoads, paused].map((now) => holdOf(now, false));
  expect(elsewhere).toEqual([null, null, null]);
  // Synced sound has no element of its own.
  expect(holdOf({ ...playing, ownElement: false }, false)).toBe("playing");
});
