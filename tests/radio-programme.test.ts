import { expect, jest, mock, spyOn, test } from "bun:test";

import { Session } from "@avoid.quest/sources";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { act } from "react";

import { useRadioBoundaryClock } from "../src/client/radio-clock";
import { createRadioProgramme } from "../src/server/radio-programme";
import type { RadioProgramme, SessionState } from "../src/shared/protocol";
import type { RadioProgrammeDetails } from "../src/shared/radio";
import { renderHook } from "./hook.fixture";
import { standIn } from "./values.fixture";

const state = (playbackId: string, station: string) =>
  standIn<SessionState>({
    queue: [{ id: "entry", source: `radio:${station}` }],
    currentEntryId: "entry",
    player: { playbackId, status: "playing" },
  });

test("independent playbacks survive other station switches, discard late results, and clear metadata at expiry", async () => {
  const run = ManagedRuntime.make(
    Layer.mergeAll(TestClock.layer(), FetchHttpClient.layer, Session.layer)
  );
  const pass = (ms: number) => run.runPromise(TestClock.adjust(ms));
  const flush = async () => {
    await Bun.sleep(1);
    await pass(0);
  };
  const requests: {
    id: string;
    signal?: AbortSignal;
    resolve: (value: {
      programme: RadioProgrammeDetails | null;
      retryAt: number;
    }) => void;
  }[] = [];
  const updates: [string, RadioProgramme | null][] = [];
  const tracker = createRadioProgramme({
    run,
    station: (source) => ({
      id: source.slice(6),
      streamUrl: `https://audio.example/${source.slice(6)}`,
    }),
    publish: (id, show) => updates.push([id, show]),
    metadata: {
      get: async (id, _url, signal) =>
        new Promise((resolve) => requests.push({ id, signal, resolve })),
    },
  });
  const load = (target: string, id: string, station: string) => {
    tracker.load(
      id,
      `radio:${station}`,
      `https://audio.example/${station}`,
      target
    );
    tracker.observe(state(id, station), target);
  };
  const result = (title: string) => ({
    programme: {
      title,
      stationId: title,
      provider: "xmltv",
      sampledAt: 0,
      expiresAt: 1000,
    } as RadioProgrammeDetails,
    retryAt: 1000,
  });
  try {
    load("living-room", "p1", "one");
    load("bedroom", "p2", "two");
    await flush();
    requests[1]!.resolve(result("two"));
    await flush();
    load("living-room", "p3", "three");
    await flush();
    expect(requests[0]!.signal?.aborted).toBe(true);
    expect(requests[1]!.signal?.aborted).toBe(false);
    requests[0]!.resolve(result("old"));
    requests[2]!.resolve(result("three"));
    await flush();
    expect(updates.filter(([, show]) => show?.title === "old")).toEqual([]);
    expect(
      updates.some(([id, show]) => id === "p2" && show?.title === "two")
    ).toBe(true);
    expect(
      updates.some(([id, show]) => id === "p3" && show?.title === "three")
    ).toBe(true);
    expect(requests).toHaveLength(3);
    await pass(999);
    expect(requests).toHaveLength(3);
    await pass(1);
    await flush();
    expect(
      requests
        .map(({ id }) => id)
        .slice(3)
        .sort()
    ).toEqual(["three", "two"]);
    requests
      .findLast(({ id }) => id === "three")!
      .resolve({ programme: null, retryAt: 9000 });
    await flush();
    expect(updates.at(-1)).toEqual(["p3", null]);
    tracker.remove("bedroom");
    expect(updates.at(-1)).toEqual(["p2", null]);
    requests.findLast(({ id }) => id === "two")!.resolve(result("late-two"));
    await flush();
    expect(updates.some(([, show]) => show?.title === "late-two")).toBe(false);
  } finally {
    tracker.close();
    await run.dispose();
  }
});

test("the show after next comes up too when a timer runs a moment early", () => {
  jest.useFakeTimers();
  let time = 0;
  spyOn(Date, "now").mockImplementation(() => time);
  const seen: number[] = [];
  const programmes = [0, 60_000, 120_000].map((start) => ({
    id: String(start),
    title: "",
    start,
    end: start + 60_000,
  }));
  const page = renderHook(() => {
    seen.push(useRadioBoundaryClock([{ programmes, live: null }]));
  }, undefined);
  for (const early of [59_990, 120_005]) {
    time = early;
    act(() => {
      jest.advanceTimersByTime(61_000);
    });
  }
  expect(seen.at(-1)).toBeGreaterThanOrEqual(120_000);
  page.end();
  mock.restore();
  jest.useRealTimers();
});
