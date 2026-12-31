import { expect, test } from "bun:test";
import { ApiError } from "../src/client/api/client";
import {
  aboutAction,
  canRepeat,
  sameItem,
  Unanswered,
  wasAnswered,
} from "../src/client/session/what-failed";
import type { Action, QueueEntry, SessionState } from "../src/shared/protocol";

const entry = (id: string): QueueEntry => ({ id, title: id, source: `https://example.com/${id}` });
const state = (playbackId: string, current = "film") =>
  ({
    queue: [entry("film"), entry("song")],
    currentEntryId: current,
    playback: "room",
    playbacks: [{ id: "room" }],
    player: { playbackId },
  }) as unknown as SessionState;
const refused = new Error("Kitchen is offline.");
const silent = new Unanswered("Couch didn't answer.");
const list: Action = {
  type: "enqueueProvider",
  provider: "youtube",
  url: "https://example.com/list",
  shape: "playlist",
  title: "A list",
};

test("Try again stands only where a second time is right, or harmless when the first happened after all", () => {
  // Core said no: nothing happened.
  expect(canRepeat(list, refused, state("a"))).toBe(true);
  // Nobody knows: a list has no id of its own, so it would come twice.
  expect(canRepeat(list, silent, state("a"))).toBe(false);
  expect(canRepeat({ type: "clearUpNext" }, silent, state("a"))).toBe(false);
  expect(canRepeat({ type: "enqueue", entry: entry("new") }, silent, state("a"))).toBe(true);
  expect(canRepeat({ type: "seek", playbackId: "a", position: 5 }, silent, state("a"))).toBe(true);
  expect(
    canRepeat({ type: "seek", playbackId: "a", position: 5, relative: true }, silent, state("a")),
  ).toBe(false);
});

test("Try again never reaches what plays by now instead of what was meant", () => {
  for (const action of [
    { type: "stop", playbackId: "a" },
    { type: "pause", playbackId: "a", paused: true },
    { type: "next", playbackId: "a" },
  ] satisfies Action[]) {
    expect(canRepeat(action, refused, state("a"))).toBe(true);
    expect(canRepeat(action, refused, state("another"))).toBe(false);
    expect(canRepeat(action, silent, state("another"))).toBe(false);
  }
  expect(canRepeat({ type: "stop", playbackId: "room" }, silent, state("another"))).toBe(true);
});

test("Try again on another device's Pause means its song, and goes once the next one plays there", () => {
  const kitchen = (playing: string) =>
    ({ ...state("a"), playbacks: [{ id: "kitchen", playing }] }) as unknown as SessionState;
  for (const action of [
    { type: "pause", playbackId: "kitchen", paused: true },
    { type: "next", playbackId: "kitchen" },
    { type: "stop", playbackId: "kitchen" },
  ] satisfies Action[]) {
    const again = sameItem(action, kitchen("song"));
    expect(again).toEqual({ ...action, playbackId: "song" });
    expect(canRepeat(again, refused, kitchen("song"))).toBe(true);
    expect(canRepeat(again, refused, kitchen("next song"))).toBe(false);
  }
});

test("a request without an answer may have happened, one Core refused didn't", () => {
  expect(wasAnswered(new ApiError("Up next is full (500).", 409))).toBe(true);
  expect(wasAnswered(refused)).toBe(true);
  expect(wasAnswered(silent)).toBe(false);
  expect(wasAnswered(new TypeError("Failed to fetch"))).toBe(false);
  expect(wasAnswered(new DOMException("timed out", "TimeoutError"))).toBe(false);
});

test("a failure shows its own item, never one that only happens to play", () => {
  const playing = state("a");
  expect(aboutAction({ type: "remove", entryId: "song" }, playing)?.title).toBe("song");
  expect(aboutAction({ type: "enqueue", entry: entry("new") }, playing)?.title).toBe("new");
  expect(aboutAction(list, playing)?.title).toBe("A list");
  expect(aboutAction({ type: "pause", playbackId: "a", paused: true }, playing)?.title).toBe(
    "film",
  );
  expect(aboutAction({ type: "output", deviceId: "tv", picture: true }, playing)).toBeUndefined();
  expect(aboutAction({ type: "stop", playbackId: "gone" }, playing)).toBeUndefined();
});
