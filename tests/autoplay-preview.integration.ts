import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { createSession } from "../src/server/session";
import { openStore } from "../src/server/store";
import type { SessionState } from "../src/shared/protocol";
import { authorityFixture, resultOk } from "./hub-authority.fixture";
import { bodyOf, present } from "./values.fixture";

const flush = () => nextTurn();
const entry = (id: string) => ({
  id,
  title: id,
  source: `web:https://media.example/${id}.mp4`,
});

void test("playing an Autoplay pick keeps queued items and continues after the chosen pick", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("autoplay");
  const loads: string[] = [];
  const session = createSession(
    { ...store, ...playback },
    (command) => {
      if (command.type === "load") loads.push(command.source);
    },
    () => {},
    {
      resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }),
      resolveContinuation: () => ({
        title: "Series",
        entries: [entry("one"), entry("two"), entry("three")],
      }),
    }
  );
  try {
    void session.command({
      type: "enqueue",
      entry: entry("pilot"),
      playNow: true,
    });
    await flush();
    void session.command({ type: "enqueue", entry: entry("manually-queued") });
    const before = session.state;
    assert.throws(
      () =>
        session.command({ type: "play", entryId: "two" }, () => {
          throw new Error("Not authorized");
        }),
      /Not authorized/u
    );
    assert.deepEqual(session.state, before);
    void session.command({
      type: "preferences",
      profileId: session.state.activeProfile.id,
      preferences: { autoplay: false },
    });
    assert.throws(
      () => session.command({ type: "play", entryId: "two" }),
      /no longer in Up next/u
    );
    void session.command({
      type: "preferences",
      profileId: session.state.activeProfile.id,
      preferences: { autoplay: true },
    });
    void session.command({ type: "play", entryId: "two" });
    assert.equal(session.state.currentEntryId, "two");
    assert.deepEqual(
      session.state.queue.map((item) => item.id),
      ["pilot", "two", "manually-queued"]
    );
    assert.deepEqual(
      session.state.autoplay?.upcoming.map((item) => item.id),
      ["three"]
    );
    assert.deepEqual(
      playback.playbackContinuation()?.entries.map((item) => item.id),
      ["three"]
    );
    assert.equal(loads.at(-1), "https://media.example/two.mp4");

    void session.command({
      type: "next",
      playbackId: present(session.state.player.playbackId),
    });
    assert.equal(session.state.currentEntryId, "manually-queued");
    void session.command({
      type: "next",
      playbackId: present(session.state.player.playbackId),
    });
    assert.equal(session.state.currentEntryId, "three");
    assert.equal(loads.at(-1), "https://media.example/three.mp4");
    assert.equal(
      session.state.queue.filter((item) => item.id === "two").length,
      1
    );
    assert.throws(
      () => session.command({ type: "play", entryId: "one" }),
      /no longer in Up next/u
    );
  } finally {
    session.close();
    store.close();
  }
});

void test("playing an Autoplay pick cannot evict a waiting entry from a full queue", async () => {
  const store = openStore(":memory:");
  const session = createSession(
    { ...store, ...store.playback("autoplay") },
    () => {},
    () => {},
    {
      resolveSource: (item) => ({ source: item.source }),
      resolveContinuation: () => ({
        title: "Series",
        entries: [entry("suggestion")],
      }),
    }
  );
  try {
    void session.command({
      type: "enqueue",
      entry: entry("pilot"),
      playNow: true,
    });
    await flush();
    session.loadQueue(
      Array.from({ length: 499 }, (_, index) => entry(`waiting-${index}`)),
      "append"
    );
    const before = session.state;
    assert.throws(
      () => session.command({ type: "play", entryId: "suggestion" }),
      /Up next is full/u
    );
    assert.deepEqual(session.state, before);
  } finally {
    session.close();
    store.close();
  }
});

void test("playing an Autoplay pick makes room in a full queue by retiring only played history", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("autoplay");
  const session = createSession(
    { ...store, ...playback },
    () => {},
    () => {},
    {
      resolveSource: (item) => ({ source: item.source }),
      resolveContinuation: () => ({
        title: "Series",
        entries: [entry("suggestion"), entry("following")],
      }),
    }
  );
  try {
    session.loadQueue(
      Array.from({ length: 500 }, (_, index) => entry(`episode-${index}`)),
      "replace"
    );
    const queue = session.state.queue;
    void session.command({ type: "play", entryId: present(queue[0]).id });
    void session.command({
      type: "next",
      playbackId: present(session.state.player.playbackId),
    });
    await flush();
    void session.command({ type: "play", entryId: "suggestion" });
    assert.equal(session.state.currentEntryId, "suggestion");
    assert.equal(session.state.queue.length, 500);
    assert.deepEqual(
      session.state.queue.map((item) => item.id),
      [
        present(queue[1]).id,
        "suggestion",
        ...queue.slice(2).map((item) => item.id),
      ]
    );
    assert.deepEqual(
      store.playback("autoplay").queue.map((item) => item.id),
      session.state.queue.map((item) => item.id)
    );
    assert.deepEqual(
      session.state.autoplay?.upcoming.map((item) => item.id),
      ["following"]
    );
  } finally {
    session.close();
    store.close();
  }
});

void test("Up next pages through the whole Autoplay list, and any of it plays", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("whole");
  const session = createSession(
    { ...store, ...playback },
    () => {},
    () => {},
    {
      resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }),
      resolveContinuation: () => ({
        title: "Playlist",
        entries: Array.from({ length: 60 }, (_, index) =>
          entry(`track-${index}`)
        ),
      }),
    }
  );
  try {
    void session.command({
      type: "enqueue",
      entry: entry("opening"),
      playNow: true,
    });
    await flush();
    assert.equal(session.state.autoplay?.upcoming.length, 10);
    assert.equal(session.state.autoplay?.total, 60);
    const page = session.autoplayPage(50);
    assert.deepEqual(
      page.entries.map((item) => item.id),
      Array.from({ length: 10 }, (_, index) => `track-${50 + index}`)
    );
    assert.equal(page.total, 60);
    void session.command({ type: "play", entryId: "track-55" });
    assert.equal(session.state.currentEntryId, "track-55");
    assert.equal(session.state.autoplay?.total, 4);
  } finally {
    session.close();
    store.close();
  }
});

void test("an item that breaks off before its end goes on to Autoplay's next one only if that is ready", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("broken");
  let isReady = false;
  const session = createSession(
    { ...store, ...playback },
    () => {},
    () => {},
    {
      resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }),
      resolveContinuation: () => ({
        title: "Playlist",
        entries: [entry("following"), entry("last")],
      }),
      comesNext: ({ source }) => {
        if (isReady) session.prepared("following", { source });
      },
    }
  );
  const breaksOff = async (id: string) => {
    if (id !== session.state.currentEntryId)
      void session.command({
        type: "enqueue",
        entry: entry(id),
        playNow: true,
      });
    await flush();
    session.observe({
      ...session.state.player,
      status: "playing",
      position: 85,
      duration: 100,
    });
    session.observe({
      ...session.state.player,
      status: "ended",
      position: 90,
      duration: 100,
    });
  };
  try {
    await breaksOff("first");
    assert.equal(session.state.currentEntryId, "first");
    isReady = true;
    await breaksOff("second");
    assert.equal(session.state.currentEntryId, "following");
    isReady = false;
    await breaksOff("following");
    assert.equal(session.state.currentEntryId, "following");
  } finally {
    session.close();
    store.close();
  }
});

void test("a Play waiting for its list outlasts Autoplay moving on, and Stop or Next cancels it", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("reserved");
  const states: SessionState[] = [];
  const state = () => present(states.at(-1));
  const session = createSession(
    { ...store, ...playback },
    () => {},
    (next) => states.push(next),
    {
      resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }),
      resolveContinuation: () => ({
        title: "Collection",
        entries: [entry("following")],
      }),
    }
  );
  const ended = () =>
    session.observe({
      ...state().player,
      status: "ended",
      position: 100,
      duration: 100,
    });
  try {
    void session.command({
      type: "enqueue",
      entry: entry("playing"),
      playNow: true,
    });
    await flush();
    const intent = session.reservePlay();
    ended();
    assert.equal(state().currentEntryId, "following");
    session.playNewEntries([entry("wishlist")], { intent });
    assert.equal(state().currentEntryId, "wishlist");

    const stopped = session.reservePlay();
    void session.command({ type: "stop" });
    assert.throws(
      () => session.playNewEntries([entry("late")], { intent: stopped }),
      /something else started/u
    );
    const reset = session.reservePlay();
    session.viewing(state().activeProfile, present(state().preferences), true);
    assert.throws(
      () => session.playNewEntries([entry("late")], { intent: reset }),
      /something else started/u
    );
    void session.command({
      type: "enqueue",
      entry: entry("again"),
      playNow: true,
    });
    const skipped = session.reservePlay();
    void session.command({
      type: "next",
      playbackId: present(state().player.playbackId),
    });
    assert.throws(
      () => session.playNewEntries([entry("late")], { intent: skipped }),
      /something else started/u
    );
  } finally {
    session.close();
    store.close();
  }
});

void test("a list read in parts extends the Autoplay it started, and nothing that replaced it", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("parts");
  const session = createSession(
    { ...store, ...playback },
    () => {},
    () => {},
    { resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }) }
  );
  try {
    session.playNewEntries([entry("first")], {
      continuation: { title: "Collection", entries: [entry("second")] },
    });
    assert.equal(
      await session.extendContinuation(
        "second",
        Promise.resolve([entry("third")])
      ),
      true
    );
    assert.deepEqual(
      playback.playbackContinuation()?.entries.map((item) => item.id),
      ["second", "third"]
    );
    session.playNewEntries([entry("other")], {
      continuation: { title: "Other", entries: [entry("after")] },
    });
    assert.equal(
      await session.extendContinuation(
        "third",
        Promise.resolve([entry("late")])
      ),
      false
    );
    assert.deepEqual(
      session.state.autoplay?.upcoming.map((item) => item.id),
      ["after"]
    );
  } finally {
    session.close();
    store.close();
  }
});

const part = () => {
  const { promise, resolve } =
    Promise.withResolvers<ReturnType<typeof entry>[]>();
  return { later: promise, deliver: resolve };
};
void test("a list whose first part ends, or is skipped past, before its later part comes plays on with it", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("late-part");
  const states: SessionState[] = [];
  const state = () => present(states.at(-1));
  const session = createSession(
    { ...store, ...playback },
    () => {},
    (next) => states.push(next),
    { resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }) }
  );
  const ended = () =>
    session.observe({
      ...state().player,
      status: "ended",
      position: 100,
      duration: 100,
    });
  try {
    session.playNewEntries([entry("first")], {
      continuation: { title: "Collection", entries: [entry("second")] },
    });
    await flush();
    const rest = part();
    const extended = session.extendContinuation("second", rest.later);
    ended();
    assert.equal(state().currentEntryId, "second");
    ended();
    assert.equal(state().player.status, "ended");
    assert.equal(state().autoplay?.pending, true);
    rest.deliver([entry("third"), entry("fourth")]);
    assert.equal(await extended, true);
    assert.equal(state().currentEntryId, "third");

    const more = part();
    const skipped = session.extendContinuation("fourth", more.later);
    void session.command({
      type: "next",
      playbackId: present(state().player.playbackId),
    });
    void session.command({
      type: "next",
      playbackId: present(state().player.playbackId),
    });
    assert.equal(state().currentEntryId, "fourth");
    more.deliver([entry("fifth")]);
    assert.equal(await skipped, true);
    assert.equal(state().currentEntryId, "fifth");
  } finally {
    session.close();
    store.close();
  }
});

void test("a queued item played after a list's last loaded item keeps the list's later part", async () => {
  const store = openStore(":memory:");
  const playback = store.playback("queued-part");
  const states: SessionState[] = [];
  const state = () => present(states.at(-1));
  const session = createSession(
    { ...store, ...playback },
    () => {},
    (next) => states.push(next),
    { resolveSource: (item) => ({ source: item.source.replace(/^web:/u, "") }) }
  );
  const ended = () =>
    session.observe({
      ...state().player,
      status: "ended",
      position: 100,
      duration: 100,
    });
  try {
    session.playNewEntries([entry("first")], {
      continuation: { title: "Collection", entries: [entry("second")] },
    });
    await flush();
    const { promise: later, resolve: deliver } =
      Promise.withResolvers<ReturnType<typeof entry>[]>();
    const extended = session.extendContinuation("second", later);
    ended();
    assert.equal(state().currentEntryId, "second");
    void session.command({ type: "enqueue", entry: entry("queued") });
    ended();
    assert.equal(state().currentEntryId, "queued");
    deliver([entry("third")]);
    assert.equal(await extended, true);
    assert.deepEqual(
      state().autoplay?.upcoming.map((item) => item.id),
      ["third"]
    );
    ended();
    assert.equal(state().currentEntryId, "third");
  } finally {
    session.close();
    store.close();
  }
});

void test("Pause and Play pressed while the next item is resolved hold for it", async () => {
  const store = openStore(":memory:");
  const loads: string[] = [],
    resolving = new Map<string, () => void>();
  const session = createSession(
    { ...store, ...store.playback("between") },
    (command) => {
      if (command.type === "load")
        loads.push(`${command.source}${command.paused ? " paused" : ""}`);
    },
    () => {},
    {
      resolveSource: ({ id }) => {
        const { promise, resolve } = Promise.withResolvers<{
          source: string;
        }>();
        resolving.set(id, () => resolve({ source: id }));
        return promise;
      },
    }
  );
  const press = (paused: boolean) =>
    void session.command({
      type: "pause",
      playbackId: present(session.state.player.playbackId),
      paused,
    });
  const playOut = async () => {
    present(resolving.get(present(session.state.currentEntryId)))();
    await flush();
    const player = { ...session.state.player, duration: 100 };
    session.observe({ ...player, status: "playing", position: 99 });
    session.observe({ ...player, status: "ended", position: 100 });
  };
  try {
    void session.command({
      type: "enqueue",
      entry: entry("one"),
      playNow: true,
    });
    for (const id of ["two", "three", "four", "five", "six"])
      void session.command({ type: "enqueue", entry: entry(id) });
    await playOut();
    press(true);
    await playOut();
    press(true);
    press(false);
    await playOut();
    press(true);
    for (let i = 0; i < 2; i++)
      void session.command({
        type: "next",
        playbackId: present(session.state.player.playbackId),
      });
    present(resolving.get("four"))();
    present(resolving.get("five"))();
    await playOut();
    assert.deepEqual(loads, ["one", "two paused", "three", "six"]);
    void session.command({
      type: "enqueue",
      entry: entry("seven"),
      playNow: true,
    });
    void session.command({ type: "stop" });
    present(resolving.get("seven"))();
    await flush();
    assert.equal(loads.length, 4, "nothing plays after Stop");
  } finally {
    session.close();
    store.close();
  }
});

void test("what is told to come next, in an item's last seconds, is what plays after it", async () => {
  const store = openStore(":memory:");
  const told: string[] = [];
  const session = createSession(
    { ...store, ...store.playback("next") },
    () => {},
    () => {},
    {
      resolveSource: ({ source }) => ({
        source,
        metadata: { endless: source.includes("live") },
      }),
      resolveContinuation: ({ id }) =>
        id === "one"
          ? { title: "Album", entries: [entry("pick"), entry("last")] }
          : null,
      comesNext: ({ id }) => told.push(id),
    }
  );
  const plays = (position: number, duration: number | null = 100) => {
    session.observe({
      ...session.state.player,
      status: "playing",
      position,
      duration,
    });
    return told.splice(0).join();
  };
  const ends = () =>
    session.observe({
      ...session.state.player,
      status: "ended",
      position: 100,
      duration: 100,
    });
  try {
    void session.command({
      type: "enqueue",
      entry: entry("one"),
      playNow: true,
    });
    await flush();
    void session.command({ type: "enqueue", entry: entry("queued") });
    assert.equal(plays(79), "");
    assert.equal(plays(500, null), "", "how long it lasts isn't known");
    assert.equal(plays(81), "queued");
    ends();
    assert.equal(session.state.currentEntryId, "queued");
    assert.equal(plays(81), "pick");
    ends();
    assert.equal(session.state.currentEntryId, "pick");
    assert.equal(plays(81), "last");
    ends();
    assert.equal(plays(81), "", "nothing follows");
    void session.command({
      type: "enqueue",
      entry: entry("live"),
      playNow: true,
    });
    await flush();
    void session.command({ type: "enqueue", entry: entry("after") });
    assert.equal(plays(81), "", "a broadcast has no last seconds");
  } finally {
    session.close();
    store.close();
  }
});

void test("Core says why it can't tell what Autoplay has next", async (t) => {
  const couch = await authorityFixture(t);
  t.after(couch.close);
  const [, phone, tv] = couch.devices.map(present);
  const screen = await couch.connect(tv);
  const own = { audio: false, video: false };
  resultOk(await screen.command({ type: "sharing", sharing: own }));
  resultOk(
    await screen.command({
      type: "enqueue",
      entry: entry("film"),
      playNow: true,
      deviceId: screen.id,
    })
  );
  const ask = async (query: string, asking = tv) => {
    const answer = await couch.api(`/api/autoplay?${query}`, asking?.token);
    return [answer.status, await bodyOf(answer)];
  };
  const here = `playback=${present(screen.state.playback)}`;
  assert.deepEqual(await ask(here), [200, { entries: [], total: 0 }]);
  assert.deepEqual(await ask("playback=ended"), [
    404,
    { error: "Playback changed." },
  ]);
  assert.deepEqual(await ask(here, phone), [
    403,
    { error: "Others can't control what plays there." },
  ]);
  assert.deepEqual(await ask(`${here}&offset=-1`), [
    400,
    { error: "Invalid offset." },
  ]);
});
