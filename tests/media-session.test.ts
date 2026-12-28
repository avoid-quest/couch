import { expect, test } from "bun:test";
import { holdOf } from "../src/client/session/media-session";

test("Android keeps the page from song to song; elsewhere the player's own element is enough while it plays", () => {
  const playing = { ownElement: true, playing: true, loading: false };
  const nextLoads = { ownElement: true, playing: false, loading: true };
  const paused = { ownElement: true, playing: false, loading: false };
  // undefined: it goes on as it was, so an item that loads paused doesn't take the sound from another app.
  const android = [playing, nextLoads, paused].map((now) => holdOf(now, true));
  expect(android).toEqual(["playing", undefined, "paused"]);
  const elsewhere = [playing, nextLoads, paused].map((now) => holdOf(now, false));
  // Chromium lists that one only once it has played.
  expect(elsewhere).toEqual([null, "paused", "paused"]);
  // Synced sound has no element of its own.
  expect(holdOf({ ...playing, ownElement: false }, false)).toBe("playing");
});
