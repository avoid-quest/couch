import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession } from "../src/server/session";
import { playbackMediaId } from "../src/server/progress";
import { openStore } from "../src/server/store";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

// A browser refused the direct source and Core relayed it: the load reports an error, then plays on as the same item.
test("a load that plays on after its error keeps its place for Continue", async () => {
  const store = openStore(":memory:");
  const entry = {
    id: "film",
    title: "Film",
    source: "web:https://www.youtube.com/watch?v=abcdefghijk",
  };
  const session = createSession(
    { ...store, ...store.playback("recovery") },
    () => {},
    () => {},
    { resolveSource: (item) => ({ source: item.source.slice(4) }) },
  );
  try {
    session.command({ type: "enqueue", entry, playNow: true });
    await flush();
    const report = { ...session.state.player, duration: 600, seekable: true };
    session.observe({ ...report, status: "playing", position: 5 });
    session.observe({ ...report, status: "error", error: "This media couldn't load." });
    session.observe({ ...report, status: "playing", position: 30, error: null });
    session.observe({ ...report, status: "paused", position: 42, error: null });
    const current = session.state.queue.find((item) => item.id === session.state.currentEntryId)!;
    assert.equal(store.sharedProgress(playbackMediaId(current)!)?.position, 42);
  } finally {
    session.close();
    store.close();
  }
});
