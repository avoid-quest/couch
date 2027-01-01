import { expect, test } from "bun:test";

import type { ServerMessage } from "../src/shared/protocol";
import {
  applyEdit,
  createMessageReader,
  createSessionParts,
  editOf,
} from "../src/shared/session-parts";
import { present } from "./values.fixture";

test("a part after a clock message carries the clock's anchor, not the older one", () => {
  const parts = createSessionParts();
  const playback = {
    currentEntryId: null,
    queueCursorEntryId: null,
    player: { playbackId: "p", status: "playing", position: 10, duration: 100 },
    positionAt: 1_000,
  } as unknown as Extract<ServerMessage, { type: "playback" }>["playback"];
  parts({
    type: "couch",
    couch: {} as Extract<ServerMessage, { type: "couch" }>["couch"],
  });
  parts({ type: "playback", playback });
  parts({ type: "outputs", outputs: [] });
  expect(
    parts({
      type: "clock",
      playbackId: "p",
      position: 40,
      duration: 100,
      at: 5_000,
      rate: 1,
    })
  ).toBeNull();
  const whole = present(parts({ type: "outputs", outputs: [] }));
  expect([whole.player.position, whole.positionAt]).toEqual([40, 5_000]);
});

test("a queue waits for the Playback that follows it, and stays until another comes", () => {
  type Playback = Extract<ServerMessage, { type: "playback" }>["playback"];
  const at = (currentEntryId: string) =>
    ({ currentEntryId, player: {} }) as unknown as Playback;
  const queue = (...ids: string[]) =>
    ids.map((id) => ({ id, title: id, source: id }));
  const seen = (state: ReturnType<ReturnType<typeof createSessionParts>>) =>
    state && [
      state.currentEntryId,
      state.queue.map((entry) => entry.id).join(),
    ];
  const parts = createSessionParts();
  parts({
    type: "couch",
    couch: {} as Extract<ServerMessage, { type: "couch" }>["couch"],
  });
  parts({ type: "outputs", outputs: [] });
  expect(parts({ type: "queue", queue: queue("a", "b") })).toBeNull();
  expect(seen(parts({ type: "playback", playback: at("a") }))).toEqual([
    "a",
    "a,b",
  ]);
  expect(seen(parts({ type: "playback", playback: at("b") }))).toEqual([
    "b",
    "a,b",
  ]);
  expect(parts({ type: "queue", queue: queue("c") })).toBeNull();
  expect(seen(parts({ type: "outputs", outputs: [] }))).toEqual(["b", "a,b"]);
  expect(seen(parts({ type: "playback", playback: at("c") }))).toEqual([
    "c",
    "c",
  ]);
});

test("an edit gives exactly the new text, whatever moved, and only what changed is in it", () => {
  const list = (...names: string[]) =>
    JSON.stringify({
      type: "outputs",
      outputs: names.map((deviceId) => ({ deviceId })),
    });
  const before = list("a", "b", "c", "b", "d");
  for (const after of [
    before,
    list(),
    list("a"),
    list("b", "a", "d", "c"),
    list("a", "b", "x", "c", "b", "y", "d"),
    list("a", "b", "},{", "d", "d"),
  ]) {
    expect(applyEdit(before, editOf(before, after))).toBe(after);
    expect(applyEdit(after, editOf(after, before))).toBe(before);
  }
  expect(editOf(before, list("a", "b", "x", "c", "b", "d"))).toEqual([
    [0, 2],
    '{"deviceId":"x"',
    [2, 3],
  ]);
});

test("a window reads an edit as the whole part, and the next one on top of it", () => {
  const read = createMessageReader();
  const part = (...names: string[]) =>
    ({
      type: "outputs",
      outputs: names.map((deviceId) => ({ deviceId })),
    }) as unknown as Extract<ServerMessage, { type: "outputs" }>;
  const change = (from: ServerMessage, to: ServerMessage) =>
    JSON.stringify({
      type: "edit",
      part: "outputs",
      edit: editOf(JSON.stringify(from), JSON.stringify(to)),
    });
  const [one, two, three] = [
    part("a", "b"),
    part("a", "c", "b"),
    part("c", "b"),
  ];
  expect(read(JSON.stringify(one))).toEqual(present(one));
  expect(read(JSON.stringify({ type: "alive" }))).toEqual({ type: "alive" });
  expect(read(change(present(one), present(two)))).toEqual(present(two));
  expect(read(change(present(two), present(three)))).toEqual(present(three));
});
