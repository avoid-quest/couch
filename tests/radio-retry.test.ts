import { expect, jest, test } from "bun:test";
import { createRadioRetry } from "../src/server/radio-retry";
import { createSession } from "../src/server/session";
import { openStore } from "../src/server/store";
import type { PlayerState } from "../src/shared/protocol";

const playing: PlayerState = {
  playbackId: "station",
  status: "playing",
  position: 5,
  duration: null,
  volume: 100,
  seekable: false,
  error: null,
};
/** How long it waits before each try, until it gives up. */
const waits = (retry: ReturnType<typeof createRadioRetry>) => {
  const all: number[] = [];
  for (;;) {
    const { maximum, retryAt } = retry.schedule(() => {});
    if (retryAt === null) {
      expect(maximum).toBe(all.length);
      return all;
    }
    all.push(retryAt);
  }
};

test("a station that has played is tried for a minute, one that never did for seven seconds", () => {
  const retry = createRadioRetry(() => 0);
  expect(waits(retry)).toEqual([1000, 2000, 4000]);

  retry.cancel();
  retry.observe(playing);
  // It stopped, and says so.
  retry.observe({ ...playing, status: "error" });
  const all = waits(retry);
  expect(all.reduce((sum, wait) => sum + wait)).toBeGreaterThan(60_000);
  // Nobody waits long once the connection is back.
  expect(Math.max(...all)).toBe(4000);

  // The next station has to play first.
  retry.cancel();
  expect(waits(retry)).toHaveLength(3);
});

/** A Playback whose station played and broke off, and how often it's tried until Core gives up. */
const broken = async (tried: (session: ReturnType<typeof createSession>) => Promise<void>) => {
  jest.useFakeTimers();
  const store = openStore(":memory:");
  let loads = 0;
  const session = createSession(
    { ...store, ...store.playback("one") },
    (command) => {
      if (command.type === "load") loads++;
    },
    () => {},
    { resolveSource: () => ({ source: "https://radio.example/live", radio: true }) },
  );
  const tell = (status: PlayerState["status"]) =>
    session.observe({ ...session.state.player, status, position: 1, error: "gone" });
  try {
    await session.command(enqueue("a"));
    tell("playing");
    tell("error");
    await tried(session);
    loads = 0;
    // Each try is refused at once.
    while (session.state.player.status !== "error" && loads < 50) {
      const retry = session.state.radioRetry;
      if (retry?.retryAt == null) tell("error");
      else jest.advanceTimersByTime(retry.retryAt - Date.now());
    }
    return loads;
  } finally {
    session.close();
    store.close();
    jest.useRealTimers();
  }
};
const enqueue = (id: string) =>
  ({
    type: "enqueue",
    playNow: true,
    entry: { id, title: id, source: `radio:${id}`, kind: "radio", endless: true },
  }) as const;

test("each try knows that the station has played", async () => {
  expect(await broken(async () => {})).toBe(17);
});

test("Try again goes on for as long, and another station has to play first", async () => {
  const tryAgain = broken(async (session) => {
    await session.command({ type: "play", entryId: "a" });
  });
  expect(await tryAgain).toBe(17);
  const another = broken(async (session) => {
    await session.command(enqueue("b"));
  });
  expect(await another).toBe(3);
});
