import { expect, test } from "bun:test";
import { createSessionParts } from "../src/shared/session-parts";
import type { ServerMessage } from "../src/shared/protocol";

test("a part after a clock message carries the clock's anchor, not the older one", () => {
  const parts = createSessionParts();
  const playback = {
    currentEntryId: null,
    queueCursorEntryId: null,
    player: { playbackId: "p", status: "playing", position: 10, duration: 100 },
    positionAt: 1_000,
  } as unknown as Extract<ServerMessage, { type: "playback" }>["playback"];
  parts({ type: "couch", couch: {} as Extract<ServerMessage, { type: "couch" }>["couch"] });
  parts({ type: "playback", playback });
  parts({ type: "outputs", outputs: [] });
  expect(
    parts({ type: "clock", playbackId: "p", position: 40, duration: 100, at: 5_000, rate: 1 }),
  ).toBeNull();
  const whole = parts({ type: "outputs", outputs: [] })!;
  expect([whole.player.position, whole.positionAt]).toEqual([40, 5_000]);
});

test("a queue waits for the Playback that follows it, and stays until another comes", () => {
  type Playback = Extract<ServerMessage, { type: "playback" }>["playback"];
  const at = (currentEntryId: string) => ({ currentEntryId, player: {} }) as unknown as Playback;
  const queue = (...ids: string[]) => ids.map((id) => ({ id, title: id, source: id }));
  const seen = (state: ReturnType<ReturnType<typeof createSessionParts>>) =>
    state && [state.currentEntryId, state.queue.map((entry) => entry.id).join()];
  const parts = createSessionParts();
  parts({ type: "couch", couch: {} as Extract<ServerMessage, { type: "couch" }>["couch"] });
  parts({ type: "outputs", outputs: [] });
  expect(parts({ type: "queue", queue: queue("a", "b") })).toBeNull();
  expect(seen(parts({ type: "playback", playback: at("a") }))).toEqual(["a", "a,b"]);
  expect(seen(parts({ type: "playback", playback: at("b") }))).toEqual(["b", "a,b"]);
  expect(parts({ type: "queue", queue: queue("c") })).toBeNull();
  expect(seen(parts({ type: "outputs", outputs: [] }))).toEqual(["b", "a,b"]);
  expect(seen(parts({ type: "playback", playback: at("c") }))).toEqual(["c", "c"]);
});
