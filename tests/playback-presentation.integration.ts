import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { createSession, type MediaSource } from "../src/server/session";
import { openStore } from "../src/server/store";
import { createSubtitles } from "../src/server/subtitles";
import type { WebMediaSource } from "../src/server/web-media";
import type { PlaybackCommand, SessionState } from "../src/shared/protocol";
import { present, statusOf } from "./values.fixture";

void test("only explicit starts request a new picture presentation", async () => {
  const store = openStore(":memory:");
  let state: SessionState | undefined;
  const now = () => present(state);
  const session = createSession(
    { ...store, ...store.playback("screen") },
    () => {},
    (next) => {
      state = structuredClone(next);
    },
    {
      resolveSource: (entry) => ({
        source: entry.source.replace(/^web:/u, ""),
      }),
    }
  );
  const actor = { deviceId: "phone", name: "Phone" };
  const entry = (id: string) => ({
    id,
    title: id,
    source: `web:https://media.example/${id}.mp4`,
  });
  try {
    void session.command(
      { type: "enqueue", entry: entry("one"), playNow: true },
      undefined,
      actor
    );
    const first = now().presentationId;
    assert.ok(first);
    void session.command(
      { type: "enqueue", entry: entry("two"), playNow: false },
      undefined,
      actor
    );
    void session.command(
      { type: "next", playbackId: present(now().player.playbackId) },
      undefined,
      actor
    );
    assert.equal(now().currentEntryId, "two");
    assert.equal(
      now().presentationId,
      null,
      "Next must not pull a screen out of browsing"
    );
    void session.command({ type: "play", entryId: "one" }, undefined, actor);
    assert.ok(now().presentationId);
    assert.notEqual(
      now().presentationId,
      first,
      "explicit replay opens its picture again"
    );
    void session.command(
      { type: "enqueue", entry: entry("three"), playNow: false },
      undefined,
      actor
    );
    session.observe({
      ...now().player,
      status: "playing",
      position: 0,
      duration: 100,
      seekable: true,
    });
    const explicit = now().presentationId;
    await session.command(
      {
        type: "videoQuality",
        playbackId: present(now().player.playbackId),
        quality: "720p",
      },
      undefined,
      actor
    );
    assert.equal(
      now().presentationId,
      explicit,
      "quality reload keeps the same presentation"
    );
    session.observe({
      ...now().player,
      status: "ended",
      position: 100,
      duration: 100,
      seekable: true,
    });
    assert.equal(now().currentEntryId, "three");
    assert.equal(
      now().presentationId,
      null,
      "automatic advance must not pull a screen out of browsing"
    );
  } finally {
    session.close();
    store.close();
  }
});

const flush = () => nextTurn();
const replacement: WebMediaSource = {
  source: "https://media.example/fresh.mp3?token=private",
  audioSource: "https://media.example/audio.mp3?token=private",
  publicNetwork: true,
  headers: { authorization: "private" },
  metadata: { title: "Replacement metadata", duration: 240 },
  expiry: { at: Date.now() + 60_000, recover: () => Promise.resolve(null) },
};

function recoveringSession(
  prepareRecoveredSource: (
    media: WebMediaSource,
    playbackId: string,
    signal: AbortSignal
  ) => Promise<MediaSource>,
  beforeFailure?: (session: ReturnType<typeof createSession>) => void
) {
  const store = openStore(":memory:");
  const recovery = Promise.withResolvers<WebMediaSource | null>();
  const commands: PlaybackCommand[] = [];
  let state: SessionState | undefined, recoverySignal: AbortSignal | undefined;
  const now = () => present(state);
  const session = createSession(
    { ...store, ...store.playback("recovery") },
    (command) => commands.push(structuredClone(command)),
    (next) => {
      state = structuredClone(next);
    },
    {
      resolveSource: () => ({
        source: "http://127.0.0.1:3800/api/relay/original",
        expiry: {
          at: 0,
          recover: (signal) => {
            recoverySignal = signal;
            return recovery.promise;
          },
        },
      }),
      prepareRecoveredSource,
    }
  );
  void session.command({
    type: "enqueue",
    entry: {
      id: "track",
      title: "Track",
      source: "web:https://artist.bandcamp.com/track/example",
    },
    playNow: true,
  });
  session.observe({
    ...now().player,
    status: "paused",
    position: 37,
    duration: 240,
    seekable: true,
    speed: 1.25,
  });
  const originalId = present(now().player.playbackId),
    presentation = now().presentationId;
  beforeFailure?.(session);
  session.observe({ ...now().player, status: "error", error: "HTTP 410" });
  return {
    session,
    recovery,
    commands,
    originalId,
    presentation,
    get state() {
      return present(state);
    },
    get recoverySignal() {
      return recoverySignal;
    },
    close() {
      session.close();
      store.close();
    },
  };
}

void test("expiry recovery prepares public media for the new transport and sends only its protected sources", async () => {
  let prepared:
    | { media: WebMediaSource; playbackId: string; signal: AbortSignal }
    | undefined;
  const f = recoveringSession((media, playbackId, signal) =>
    Promise.try(() => {
      prepared = { media, playbackId, signal };
      return {
        ...media,
        source: `http://127.0.0.1:3800/api/relay/${playbackId}/video`,
        audioSource: `http://127.0.0.1:3800/api/relay/${playbackId}/audio`,
      };
    })
  );
  try {
    f.recovery.resolve(replacement);
    await flush();
    assert.ok(prepared);
    assert.equal(prepared.media, replacement);
    assert.equal(prepared.media.publicNetwork, true);
    assert.notEqual(prepared.playbackId, f.originalId);
    assert.equal(prepared.playbackId, f.state.player.playbackId);
    assert.equal(prepared.signal, f.recoverySignal);
    assert.equal(prepared.signal.aborted, false);
    const loads = f.commands.filter((command) => command.type === "load");
    assert.equal(loads.length, 2);
    const loaded = present(loads[1]);
    assert.equal(
      loaded.source,
      `http://127.0.0.1:3800/api/relay/${prepared.playbackId}/video`
    );
    assert.equal(
      loaded.audioSource,
      `http://127.0.0.1:3800/api/relay/${prepared.playbackId}/audio`
    );
    assert.equal(loaded.playbackId, prepared.playbackId);
    assert.equal(loaded.startPosition, 37);
    assert.equal(loaded.paused, true);
    assert.equal(loaded.preferences?.speed, 1.25);
    for (const field of ["headers", "metadata", "expiry", "publicNetwork"])
      assert.equal(field in loaded, false);
    assert.equal(f.state.presentationId, f.presentation);
  } finally {
    f.close();
  }
});

void test("a quality change while buffering retains the latest seek, pause and audio choice", async () => {
  const store = openStore(":memory:");
  const fresh = Promise.withResolvers<MediaSource>();
  const commands: PlaybackCommand[] = [];
  let resolves = 0;
  const session = createSession(
    { ...store, ...store.playback("buffered-quality") },
    (command) => commands.push(structuredClone(command)),
    () => {},
    {
      resolveSource: () =>
        resolves++ === 0
          ? { source: "https://media.example/original.mp4" }
          : fresh.promise,
    }
  );
  try {
    void session.command({
      type: "enqueue",
      entry: {
        id: "film",
        title: "Film",
        source: "web:https://media.example/film",
      },
      playNow: true,
    });
    session.observe({
      ...session.state.player,
      status: "loading",
      buffering: true,
      seekable: true,
      position: 30,
      duration: 120,
      tracks: [
        {
          id: "picture",
          kind: "video",
          index: 0,
          label: "Picture",
          language: "",
          selected: true,
        },
        {
          id: "english",
          kind: "audio",
          index: 0,
          label: "English",
          language: "en",
          selected: true,
        },
        {
          id: "italian",
          kind: "audio",
          index: 1,
          label: "Italian",
          language: "it",
          selected: false,
        },
      ],
    });
    const playbackId = present(session.state.player.playbackId);
    const changing = session.command({
      type: "videoQuality",
      playbackId,
      quality: "480p",
    });
    void session.command({ type: "seek", playbackId, position: 70 });
    void session.command({ type: "pause", playbackId, paused: true });
    void session.command({
      type: "track",
      playbackId,
      kind: "audio",
      index: 1,
    });
    session.observe({ ...session.state.player, position: 31 });
    fresh.resolve({ source: "https://media.example/lower-quality.mp4" });
    await changing;
    const load = present(
      commands.findLast((command) => command.type === "load")
    );
    assert.equal(load.source, "https://media.example/lower-quality.mp4");
    assert.equal(load.startPosition, 70);
    assert.equal(load.paused, true);
    assert.equal(load.audioTrack, 1);
    assert.notEqual(load.playbackId, playbackId);
  } finally {
    session.close();
    store.close();
  }
});

for (const newerSeek of ["none", "absolute", "relative"] as const)
  void test(`expiry recovery retains seek and tracks with ${newerSeek} seeking during resolution`, async () => {
    const subtitle = {
      source: "https://media.example/custom.vtt",
      title: "Custom captions",
    };
    const f = recoveringSession(
      (media) => Promise.resolve(media),
      (session) => {
        session.observe({
          ...session.state.player,
          subtitleDelay: 2,
          tracks: [
            {
              id: "english",
              kind: "audio",
              index: 0,
              label: "English",
              language: "en",
              selected: true,
            },
            {
              id: "italian",
              kind: "audio",
              index: 1,
              label: "Italian",
              language: "it",
              selected: false,
            },
            {
              id: "captions",
              kind: "subtitle",
              index: 2,
              label: "Custom captions",
              language: "",
              selected: true,
            },
          ],
        });
        const playbackId = present(session.state.player.playbackId);
        session.addSubtitle(playbackId, subtitle);
        void session.command({ type: "seek", playbackId, position: 70 });
        void session.command({
          type: "track",
          playbackId,
          kind: "audio",
          index: 1,
        });
      }
    );
    try {
      if (newerSeek !== "none") {
        void f.session.command({
          type: "seek",
          playbackId: present(f.state.player.playbackId),
          position: newerSeek === "relative" ? 10 : 80,
          relative: newerSeek === "relative",
        });
        void f.session.command({
          type: "pause",
          playbackId: present(f.state.player.playbackId),
          paused: false,
        });
      }
      f.recovery.resolve(replacement);
      await flush();
      const load = present(
        f.commands.findLast((command) => command.type === "load")
      );
      assert.equal(load.startPosition, newerSeek !== "none" ? 80 : 70);
      assert.equal(load.paused, newerSeek === "none");
      assert.equal(load.audioTrack, 1);
      assert.equal(load.subtitleTrack, 2);
      assert.equal(load.subtitleDelay, 2);
      assert.deepEqual(load.subtitles, [subtitle]);
    } finally {
      f.close();
    }
  });

void test("uploaded subtitles survive the retired Stop acknowledgement during expiry recovery", async () => {
  const store = openStore(":memory:");
  const commands: PlaybackCommand[] = [];
  const recovery = Promise.withResolvers<WebMediaSource | null>();
  let session: ReturnType<typeof createSession>;
  const subtitles = createSubtitles(
    (id) =>
      session.state.player.playbackId === id ? session.state.player : undefined,
    (id, subtitle) => session.addSubtitle(id, subtitle)
  );
  session = createSession(
    { ...store, ...store.playback("subtitle-recovery") },
    (command) => commands.push(structuredClone(command)),
    () => {},
    {
      resolveSource: () => ({
        source: "https://media.example/original.mp4",
        expiry: { at: 0, recover: () => recovery.promise },
      }),
      prepareRecoveredSource: (media) => Promise.resolve(media),
      observe: (player) => subtitles.observe(player),
      stopped: (id) => subtitles.stopped(id),
      moved: (from, to) => subtitles.moved(from, to),
    }
  );
  try {
    void session.command({
      type: "enqueue",
      entry: {
        id: "film",
        title: "Film",
        source: "web:https://media.example/film",
      },
      playNow: true,
    });
    session.observe({
      ...session.state.player,
      status: "playing",
      position: 30,
      duration: 120,
      seekable: true,
    });
    const uploaded = await subtitles.handle(
      new Request(
        `http://couch/api/subtitles?playbackId=${session.state.player.playbackId}&name=custom.vtt`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nCaption\n",
        }
      )
    );
    assert.equal(uploaded.status, 200);
    const added = present(
      commands.findLast((command) => command.type === "addSubtitle")
    );
    const url = new URL(added.source, "http://couch");
    assert.equal(await statusOf(subtitles.serve(url)), 200);
    session.observe({
      ...session.state.player,
      status: "error",
      error: "HTTP 410",
    });
    session.observe({
      ...session.state.player,
      playbackId: null,
      status: "idle",
    });
    assert.equal(await statusOf(subtitles.serve(url)), 200);
    recovery.resolve(replacement);
    await flush();
    assert.equal(await statusOf(subtitles.serve(url)), 200);
    const load = present(
      commands.findLast((command) => command.type === "load")
    );
    assert.deepEqual(load.subtitles, [
      { source: added.source, title: "custom.vtt" },
    ]);
  } finally {
    session.close();
    subtitles.close();
    store.close();
  }
});

void test("Core sends a new position anchor only when where it plays or how it moves changes", () => {
  const store = openStore(":memory:");
  let now = 1_000_000;
  const clocks: { position: number; at: number; rate: number }[] = [];
  const session = createSession(
    { ...store, ...store.playback("anchor") },
    () => {},
    (_state, clock) => {
      if (clock) clocks.push(clock);
    },
    {
      resolveSource: (entry) => ({
        source: entry.source.replace(/^web:/u, ""),
      }),
      now: () => now,
    }
  );
  const entry = {
    id: "film",
    title: "Film",
    source: "web:https://media.example/film.mp4",
  };
  try {
    void session.command({ type: "enqueue", entry, playNow: true });
    const playing = {
      ...session.state.player,
      status: "playing" as const,
      duration: 100,
    };
    session.observe({ ...playing, position: 10 });
    clocks.length = 0;
    now += 1000;
    session.observe({ ...playing, position: 11.1 });
    assert.deepEqual(clocks, []);
    now += 1000;
    session.observe({ ...playing, position: 40 });
    assert.deepEqual(clocks.at(-1), {
      playbackId: playing.playbackId,
      position: 40,
      duration: 100,
      at: now,
      rate: 1,
    });
  } finally {
    session.close();
    store.close();
  }
});

void test("a change or a repeated report keeps the position anchor, so it doesn't move back", () => {
  const store = openStore(":memory:");
  let now = 1_000_000;
  const clocks: { position: number; at: number; rate: number }[] = [];
  const session = createSession(
    { ...store, ...store.playback("anchor-kept") },
    () => {},
    (_state, clock) => {
      if (clock) clocks.push(clock);
    },
    {
      resolveSource: (entry) => ({
        source: entry.source.replace(/^web:/u, ""),
      }),
      now: () => now,
    }
  );
  const entry = {
    id: "film",
    title: "Film",
    source: "web:https://media.example/film.mp4",
  };
  try {
    void session.command({ type: "enqueue", entry, playNow: true });
    const playing = {
      ...session.state.player,
      status: "playing" as const,
      duration: 100,
    };
    session.observe({ ...playing, position: 10 });
    const anchor = session.clock;
    now += 900;
    session.observe({ ...playing, position: 10.9 });
    now += 900;
    void session.command({ type: "enqueue", entry: { ...entry, id: "next" } });
    assert.deepEqual(session.clock, anchor);
    clocks.length = 0;
    now += 200;
    session.observe({ ...playing, position: 12 });
    now += 500;
    session.observe({ ...playing, position: 12 });
    assert.deepEqual(clocks, []);
  } finally {
    session.close();
    store.close();
  }
});

void test("starting an async source from idle skips stop, while replacing active or errored playback still stops it", async () => {
  const store = openStore(":memory:");
  const commands: PlaybackCommand[] = [];
  const pending: Array<() => void> = [];
  const session = createSession(
    { ...store, ...store.playback("idle-stop") },
    (command) => commands.push(command),
    () => {},
    {
      resolveSource: (entry) => {
        const { promise, resolve } = Promise.withResolvers<{
          source: string;
        }>();
        pending.push(() =>
          resolve({ source: entry.source.replace(/^web:/u, "") })
        );
        return promise;
      },
    }
  );
  const entry = (id: string) => ({
    id,
    title: id,
    source: `web:https://media.example/${id}.mp4`,
  });
  try {
    void session.command({
      type: "enqueue",
      entry: entry("one"),
      playNow: true,
    });
    assert.deepEqual(
      [...commands],
      [],
      "no redundant stop while starting from idle"
    );
    present(pending.shift())();
    await Promise.resolve();
    assert.deepEqual(
      commands.map((command) => command.type),
      ["load"]
    );
    session.observe({
      ...session.state.player,
      status: "playing",
      position: 1,
      duration: 100,
      seekable: true,
    });
    commands.length = 0;
    void session.command({
      type: "enqueue",
      entry: entry("two"),
      playNow: true,
    });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["stop"],
      "replacing an active playback still stops the previous media while resolving"
    );
    present(pending.shift())();
    await Promise.resolve();
    assert.deepEqual(
      commands.map((command) => command.type),
      ["stop", "load"]
    );
    session.observe({
      ...session.state.player,
      status: "error",
      error: "Stream failed.",
    });
    commands.length = 0;
    void session.command({
      type: "enqueue",
      entry: entry("three"),
      playNow: true,
    });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["stop"],
      "starting after an error still stops any active peers or players while resolving"
    );
    present(pending.shift())();
    await Promise.resolve();
    assert.deepEqual(
      commands.map((command) => command.type),
      ["stop", "load"]
    );
  } finally {
    session.close();
    store.close();
  }
});

void test("a load begins where the film is by now, also when the system's clock was set", () => {
  const store = openStore(":memory:");
  let now = 1_000_000;
  const starts: (number | undefined)[] = [];
  const session = createSession(
    { ...store, ...store.playback("place") },
    (command) => {
      if (command.type === "load") starts.push(command.startPosition);
    },
    () => {},
    {
      resolveSource: (entry) => ({
        source: entry.source.replace(/^web:/u, ""),
      }),
      now: () => now,
    }
  );
  const entry = {
    id: "film",
    title: "Film",
    source: "web:https://media.example/film.mp4",
  };
  const loadedAfter = (ms: number) => {
    now += ms;
    session.reload();
    return starts.at(-1);
  };
  try {
    void session.command({ type: "enqueue", entry, playNow: true });
    const player = { ...session.state.player, duration: 100, speed: 1.5 };
    session.observe({ ...player, status: "loading", position: 10 });
    now += 2000;
    session.observe({ ...player, status: "playing", position: 10 });
    assert.equal(loadedAfter(600), 10.9);
    for (const jump of [120_000, -120_000]) {
      session.observe({
        ...player,
        status: "playing",
        position: 20 + jump / 60_000,
      });
      assert.equal(loadedAfter(jump), 20 + jump / 60_000);
    }
  } finally {
    session.close();
    store.close();
  }
});
