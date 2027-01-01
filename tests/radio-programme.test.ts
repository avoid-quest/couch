import { expect, jest, spyOn, test } from "bun:test";

import { Session } from "@avoid.quest/sources";
import { QueryClientProvider } from "@tanstack/react-query";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { act, createElement } from "react";

import {
  radioFavoritesListQuery,
  radioProgrammesQuery,
  radioSearchQuery,
} from "../src/client/api/radio";
import { useRadioBoundaryClock } from "../src/client/radio-clock";
import { useOnAir } from "../src/client/sections/home/on-air";
import type { ShellValue } from "../src/client/sections/shell/AppShell";
import { ShellContext } from "../src/client/sections/shell/shell-context";
import { SessionGateContext } from "../src/client/session/gate-context";
import { createQueries } from "../src/client/session/queries";
import type { SessionGateValue } from "../src/client/session/session-context";
import { createRadioProgramme } from "../src/server/radio-programme";
import type { RadioProgramme, SessionState } from "../src/shared/protocol";
import type { RadioProgrammeDetails, RadioStation } from "../src/shared/radio";
import { renderHook } from "./hook.fixture";
import { present, standIn } from "./values.fixture";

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
      get: async (id, _url, signal) => {
        const { promise, resolve } = Promise.withResolvers<{
          programme: RadioProgrammeDetails | null;
          retryAt: number;
        }>();
        requests.push({ id, signal, resolve });
        return promise;
      },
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
    present(requests[1]).resolve(result("two"));
    await flush();
    load("living-room", "p3", "three");
    await flush();
    expect(present(requests[0]).signal?.aborted).toBe(true);
    expect(present(requests[1]).signal?.aborted).toBe(false);
    present(requests[0]).resolve(result("old"));
    present(requests[2]).resolve(result("three"));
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
    present(requests.findLast(({ id }) => id === "three")).resolve({
      programme: null,
      retryAt: 9000,
    });
    await flush();
    expect(updates.at(-1)).toEqual(["p3", null]);
    tracker.remove("bedroom");
    expect(updates.at(-1)).toEqual(["p2", null]);
    present(requests.findLast(({ id }) => id === "two")).resolve(
      result("late-two")
    );
    await flush();
    expect(updates.some(([, show]) => show?.title === "late-two")).toBe(false);
  } finally {
    tracker.close();
    await run.dispose();
  }
});

const day = 24 * 60 * 60_000;
const shows = (starts: number[], length = 60_000) =>
  starts.map((start) => ({
    id: String(start),
    title: `At ${start}`,
    start,
    end: start + length,
  }));

function computerClock() {
  let time = 0;
  jest.useFakeTimers();
  const clock = spyOn(Date, "now").mockImplementation(() => time);
  return {
    pass(ms: number, to: number) {
      time = to;
      act(() => {
        jest.advanceTimersByTime(ms);
      });
    },
    set: (to: number) => {
      time = to;
    },
    [Symbol.dispose]() {
      clock.mockRestore();
      jest.useRealTimers();
    },
  };
}

test("the show after next comes up too when a timer runs a moment early", () => {
  using clock = computerClock();
  const guide = { programmes: shows([0, 60_000, 120_000]), live: null };
  let now = 0;
  const page = renderHook(() => {
    now = useRadioBoundaryClock([guide]);
  }, undefined);
  clock.pass(60_000, 59_990);
  expect(now).toBe(0);
  clock.pass(10, 60_000);
  expect(now).toBe(60_000);
  clock.pass(60_000, 120_005);
  expect(now).toBe(120_005);
  page.end();
});

test("a show that is weeks away leaves today's as they are", () => {
  using clock = computerClock();
  const guide = { programmes: shows([30 * day]), live: null };
  let now = 0;
  const page = renderHook(() => {
    now = useRadioBoundaryClock([guide]);
  }, undefined);
  clock.pass(60_000, 60_000);
  expect(now).toBeLessThanOrEqual(60_000);
  page.end();
});

test("the radio finds back once the computer's clock is set right", () => {
  using clock = computerClock();
  clock.set(5 * day);
  const guide = { programmes: shows([day], day), live: null };
  let now = 0;
  const page = renderHook(() => {
    now = useRadioBoundaryClock([guide]);
  }, undefined);
  expect(now).toBe(5 * day);
  clock.pass(60_000, day + 60_000);
  expect(now).toBe(day + 60_000);
  page.end();
});

test("Home shows what is on now, also when a timer runs a moment early", () => {
  using clock = computerClock();
  const credentials = { origin: "", token: "" };
  const client = createQueries();
  client.setQueryData(radioFavoritesListQuery(credentials).queryKey, {
    favorites: [standIn<RadioStation>({ id: "one", name: "One" })],
    places: {},
  });
  client.setQueryData(
    radioSearchQuery(credentials, "avoid radio", "").queryKey,
    { stations: [] }
  );
  client.setQueryData(radioProgrammesQuery(credentials).queryKey, {
    one: { programmes: shows([0, 30_000], 30_000), live: null },
  });
  let title: string | undefined;
  const page = renderHook(
    () => {
      title = useOnAir().show("one")?.title;
    },
    undefined,
    (hook) =>
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          SessionGateContext,
          { value: standIn<SessionGateValue>({ connected: true }) },
          createElement(
            ShellContext,
            { value: standIn<ShellValue>({ credentials }) },
            hook
          )
        )
      )
  );
  expect(title).toBe("At 0");
  clock.pass(30_000, 29_995);
  clock.pass(5, 30_000);
  expect(title).toBe("At 30000");
  page.end();
  client.clear();
});
