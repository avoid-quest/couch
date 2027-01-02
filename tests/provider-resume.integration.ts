import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { createCatalog, type Viewing } from "../src/server/catalog";
import { createContinuationResolver } from "../src/server/continuation";
import { createContinue } from "../src/server/continue";
import { ControllerError } from "../src/server/devices";
import { playbackMediaId } from "../src/server/progress";
import { createSession } from "../src/server/session";
import { openStore } from "../src/server/store";
import type {
  PlaybackCommand,
  PlayerState,
  QueueEntry,
} from "../src/shared/protocol";
import type { HistoryItem } from "../src/shared/viewing";
import { present, statusOf, bodyOf, standIn } from "./values.fixture";

async function readHistory(response: Response) {
  const { items } = await bodyOf<{ items: HistoryItem[] }>(response);
  return items;
}

const url = "https://www.youtube.com/watch?v=abcdefghijk";
const collection = {
  title: "Selected list",
  url: "https://www.youtube.com/playlist?list=PLselected123",
  index: 2,
};

for (const source of [
  url,
  "https://youtu.be/abcdefghijk",
  "https://www.youtube.com/shorts/abcdefghijk",
])
  for (const [does, from, startPosition] of [
    ["resumes", {}, 45],
    ["restarts", { fromStart: true }, 0],
    ["plays from a second", { fromStart: false, position: 72 }, 72],
  ] as const)
    void test(`history ${source} ${does} in a new occurrence`, async () => {
      const store = openStore(":memory:"),
        commands: PlaybackCommand[] = [];
      const previous: QueueEntry = {
        id: "previous",
        source: `web:${source}`,
        title: "Video",
        quality: "480p",
        collection: { ...collection, index: 0 },
      };
      const mediaId = present(playbackMediaId(previous));
      store.saveProgress(
        store.activeProfile().id,
        {
          mediaId,
          title: previous.title,
          position: 45,
          duration: 100,
          watched: false,
          lastPlayedAt: 1,
        },
        previous
      );
      store.playback("history").saveQueue([previous]);
      const session = createSession(
        { ...store, ...store.playback("history") },
        (command) => commands.push(command),
        () => {},
        {
          resolveSource: (entry) => ({ source: entry.source.slice(4) }),
        }
      );
      const catalog = createCatalog({
        radio: standIn<Parameters<typeof createCatalog>[0]["radio"]>({}),
        viewing: {
          store,
          session: standIn<Viewing>(session),
          continuing: createContinue({ store }),
        },
      });
      try {
        const response = await catalog.handle(
          new Request("http://couch.local/api/progress/history"),
          false
        );
        const [first] = await readHistory(response);
        const history = present(first);
        assert.equal(history.url, url);
        assert.equal(history.mediaId, mediaId);
        assert.ok(!("source" in history));
        const played = await catalog.handle(
          new Request(
            `http://couch.local/api/progress/${encodeURIComponent(history.mediaId)}/play`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                profileId: store.activeProfile().id,
                ...from,
                selection: { collection, quality: "720p" },
              }),
            }
          ),
          false
        );
        assert.equal(played.status, 200, JSON.stringify(await played.json()));
        await nextTurn();
        const load = commands.find((command) => command.type === "load");
        assert.ok(load, "Session must issue a player load");
        assert.equal(load.startPosition ?? 0, startPosition);
        const current = present(
          session.state.queue.find(
            (entry) => entry.id === session.state.currentEntryId
          )
        );
        assert.equal(current.source, previous.source);
        assert.equal(playbackMediaId(current), mediaId);
        assert.deepEqual(current.collection, collection);
        assert.equal(current.quality, "720p");
        assert.notEqual(current.id, previous.id);
        assert.deepEqual(
          session.state.queue.find((entry) => entry.id === previous.id),
          previous,
          "A selected occurrence must not rewrite its earlier queue occurrence"
        );
        assert.deepEqual(
          store.historySource(mediaId),
          previous,
          "Playback must not rewrite saved history before a player report"
        );
        session.observe({
          ...session.state.player,
          status: "paused",
          position: 52,
          duration: 100,
          seekable: true,
        });
        assert.equal(
          store.sharedProgress(mediaId)?.position,
          52,
          "Reports must continue saving against the historical media ID"
        );
        assert.equal(
          store.sharedHistory().length,
          1,
          "Resume must not split history into an alias and canonical row"
        );
      } finally {
        session.close();
        store.close();
      }
    });

void test("alias history continues after the selected duplicate in its canonical playlist", async () => {
  const items = [
    url,
    "https://www.youtube.com/watch?v=other000001",
    url,
    "https://www.youtube.com/watch?v=other000002",
  ].map((address, index) => ({
    id: String(index),
    provider: "youtube" as const,
    kind: "media" as const,
    title: `Occurrence ${index}`,
    url: address,
  }));
  const resolve = createContinuationResolver(() =>
    Promise.resolve({
      title: collection.title,
      items,
    })
  );
  for (const source of [
    url,
    "https://youtu.be/abcdefghijk",
    "https://www.youtube.com/shorts/abcdefghijk",
  ]) {
    const next = await resolve(
      { id: "selected", source: `web:${source}`, title: "Video", collection },
      new AbortController().signal
    );
    assert.deepEqual(
      next?.entries.map((entry) => entry.source),
      [`web:${present(items[3]).url}`],
      source
    );
    assert.equal(next?.entries[0]?.collection?.index, 3);
  }
});

void test("history selection validates context and preserves profile, authorization and queue guards", async () => {
  const store = openStore(":memory:"),
    commands: PlaybackCommand[] = [];
  const previous: QueueEntry = {
    id: "previous",
    source: "web:https://youtu.be/abcdefghijk",
    title: "Video",
    collection: { ...collection, index: 0 },
  };
  const mediaId = present(playbackMediaId(previous));
  store.saveProgress(
    store.activeProfile().id,
    {
      mediaId,
      title: previous.title,
      position: 45,
      duration: 100,
      watched: false,
      lastPlayedAt: 1,
    },
    previous
  );
  const queue: QueueEntry[] = [
    previous,
    ...Array.from({ length: 499 }, (_, index) => ({
      id: `waiting-${index}`,
      source: `https://example.com/${index}.mp4`,
      title: `Waiting ${index}`,
    })),
  ];
  store.playback("guards").saveQueue(queue);
  const session = createSession(
    { ...store, ...store.playback("guards") },
    (command) => commands.push(command),
    () => {},
    {
      resolveSource: (entry) => ({ source: entry.source.slice(4) }),
    }
  );
  const catalog = createCatalog({
    radio: standIn<Parameters<typeof createCatalog>[0]["radio"]>({}),
    viewing: {
      store,
      session: standIn<Viewing>(session),
      continuing: createContinue({ store }),
    },
  });
  const request = (changes: Record<string, unknown>, authorize?: () => void) =>
    catalog.handle(
      new Request(
        `http://couch.local/api/progress/${encodeURIComponent(mediaId)}/play`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            profileId: store.activeProfile().id,
            ...changes,
          }).replace('"endless"', "1e400"),
        }
      ),
      false,
      authorize
    );
  try {
    for (const position of [-1, "45", "endless"]) {
      const { status } = await request({ position });
      assert.equal(status, 400, `a position of ${position} is refused`);
    }
    for (const selection of [
      null,
      [],
      {},
      { collection: { ...collection, index: -1 } },
      { collection: { ...collection, index: 2.5 } },
      { collection: { ...collection, index: 5000 } },
      { collection: { ...collection, title: "" } },
      {
        collection: { ...collection, url: "https://soundcloud.com/artist/set" },
      },
      {
        collection: {
          ...collection,
          parent: {
            title: "Other source",
            url: "https://soundcloud.com/artist",
          },
        },
      },
      { collection, quality: "invalid" },
      { collection, source: url },
    ]) {
      assert.equal(
        await statusOf(request({ selection })),
        400,
        JSON.stringify(selection)
      );
    }
    assert.equal(
      await statusOf(
        request({ selection: { collection }, profileId: "old-profile" })
      ),
      409
    );
    let checks = 0;
    const denied = await request({ selection: { collection } }, () => {
      checks++;
      throw new ControllerError("Controller no longer available", 403);
    });
    assert.equal(denied.status, 403);
    assert.equal(checks, 1);
    assert.equal(
      await statusOf(request({ selection: { collection } })),
      409,
      "A new occurrence still needs queue capacity"
    );
    assert.deepEqual(
      session.state.queue,
      queue,
      "Rejected context must leave existing occurrences and waiting entries intact"
    );
    assert.equal(commands.length, 0);
    assert.equal(
      await statusOf(request({})),
      200,
      "Ordinary history may reuse its existing occurrence in a full queue"
    );
    await nextTurn();
    assert.equal(session.state.currentEntryId, previous.id);
    assert.equal(session.state.queue.length, 500);
    assert.deepEqual(session.state.queue[0]?.collection, previous.collection);
    assert.equal(
      commands.find((command) => command.type === "load")?.startPosition,
      45
    );
  } finally {
    session.close();
    store.close();
  }
});

for (const reloads of [false, true])
  void test(`a load that plays on after its error${reloads ? ", loading again," : ""} keeps its place for Continue`, async () => {
    const store = openStore(":memory:");
    const entry = {
      id: "film",
      title: "Film",
      source: `web:${url}`,
    };
    const session = createSession(
      { ...store, ...store.playback("recovery") },
      () => {},
      () => {},
      { resolveSource: (item) => ({ source: item.source.slice(4) }) }
    );
    try {
      void session.command({ type: "enqueue", entry, playNow: true });
      await nextTurn();
      const report = { ...session.state.player, duration: 600, seekable: true };
      session.observe({ ...report, status: "playing", position: 5 });
      session.observe({
        ...report,
        status: "error",
        error: "This media couldn't load.",
      });
      if (reloads)
        session.observe({
          ...report,
          status: "loading",
          position: 0,
          error: null,
        });
      session.observe({
        ...report,
        status: "playing",
        position: 30,
        error: null,
      });
      session.observe({
        ...report,
        status: "paused",
        position: 42,
        error: null,
      });
      const current = present(
        session.state.queue.find(
          (item) => item.id === session.state.currentEntryId
        )
      );
      assert.equal(
        store.sharedProgress(present(playbackMediaId(current)))?.position,
        42
      );
    } finally {
      session.close();
      store.close();
    }
  });

for (const [when, startsAt, reported] of [
  ["where it started", 62, 62],
  ["on the way to its start", 62, 0],
  ["on the way to where someone sought", 0, 0],
] as const)
  void test(`an item whose decoder broke ${when} starts a little earlier the next time`, () => {
    const store = openStore(":memory:"),
      commands: PlaybackCommand[] = [];
    const entry = {
      id: "film",
      title: "Film",
      source: "https://media.example/film.mp4",
    };
    const mediaId = present(playbackMediaId(entry));
    const session = createSession(
      { ...store, ...store.playback("broken") },
      (command) => commands.push(command),
      () => {}
    );
    const start = () =>
      commands.findLast((command) => command.type === "load")?.startPosition;
    const report = (changes: Partial<PlayerState>) =>
      session.observe({
        ...session.state.player,
        duration: 600,
        seekable: true,
        ...changes,
      });
    const play = () => void session.command({ type: "play", entryId: "film" });
    try {
      void session.command({ type: "enqueue", entry });
      store.saveProgress(
        store.activeProfile().id,
        {
          mediaId,
          title: "Film",
          position: startsAt,
          duration: 600,
          watched: false,
          lastPlayedAt: 1,
        },
        entry
      );
      play();
      if (!startsAt) {
        report({ status: "playing", position: 5 });
        void session.command({
          type: "seek",
          playbackId: present(session.state.player.playbackId),
          position: 62,
        });
      }
      report({
        status: "error",
        position: reported,
        error: "Can't play",
        broken: true,
      });
      play();
      assert.equal(start(), 52);
      assert.equal(store.sharedProgress(mediaId)?.duration, 600);
      report({ status: "error", position: reported, error: "Can't play" });
      play();
      assert.equal(start(), 52);
    } finally {
      session.close();
      store.close();
    }
  });

const series = "https://www.animeunity.so/anime/12-one-piece";
const episode = (number: number): QueueEntry => ({
  id: `episode-${number}`,
  title: `Episode ${number}`,
  source: `web:${series}/${number}`,
  duration: 1500,
  collection: { title: "One Piece", url: series, index: number - 1 },
});
function seriesCouch(entries: (after: QueueEntry) => QueueEntry[]) {
  let time = 0;
  const store = openStore(":memory:");
  store.saveProfilePreferences(store.activeProfile().id, {
    audioLanguage: "",
    subtitleLanguage: "",
    subtitles: "auto",
    speed: 1,
    autoplay: false,
  });
  const session = createSession(
    { ...store, ...store.playback("series") },
    () => {},
    () => {},
    {
      resolveSource: (item) => ({ source: item.source.slice(4) }),
      resolveContinuation: (entry) =>
        Promise.try(() => ({
          title: "One Piece",
          entries: entries(entry),
        })),
      now: () => (time += 1000),
    }
  );
  const catalog = createCatalog({
    radio: standIn<Parameters<typeof createCatalog>[0]["radio"]>({}),
    viewing: {
      store,
      session: standIn<Viewing>(session),
      continuing: createContinue({ store }),
    },
  });
  const ask = async (path: string) => {
    const response = await catalog.handle(
      new Request(`http://couch.local/api/progress/${path}`),
      false
    );
    assert.equal(response.status, 200);
    return response;
  };
  return {
    session,
    ask,
    remove: (entry: QueueEntry) => {
      const mediaId = present(playbackMediaId(entry));
      const rows = store.sharedProgressRows(mediaId);
      store.clearResume(mediaId);
      const left = store.sharedProgressRows(mediaId);
      return () => store.restoreSharedProgress(rows, left);
    },
    play: async (
      entry: QueueEntry,
      position: number,
      end: "ended" | "stop"
    ) => {
      void session.command({ type: "enqueue", entry, playNow: true });
      await nextTurn();
      const report = {
        ...session.state.player,
        duration: 1500,
        seekable: true,
      };
      session.observe({ ...report, status: "playing", position });
      if (end === "ended")
        session.observe({ ...report, status: "ended", position: 1500 });
      else void session.command({ type: "stop" });
    },
    held: async () => {
      const all = await readHistory(await ask("history?unfinished"));
      return all.map(({ title, position }) => [title, position]);
    },
    close: () => {
      session.close();
      store.close();
    },
  };
}
const following = (after: QueueEntry) =>
  [1, 2, 3, 4, 5]
    .filter((number) => number > present(present(after.collection).index) + 1)
    .map(episode);

for (const [how, position, end] of [
  ["ended", 1400, "ended"],
  ["was stopped in its credits", 1450, "stop"],
] as const)
  void test(`the next episode stands in Continue once one ${how}`, async () => {
    const couch = seriesCouch(following);
    try {
      await couch.play(episode(1), position, end);
      assert.deepEqual(await couch.held(), [["Episode 2", 0]]);
      await couch.play(episode(2), 20, "stop");
      assert.deepEqual(await couch.held(), [["Episode 2", 20]]);
      await couch.play(episode(4), 700, "stop");
      assert.deepEqual(await couch.held(), [["Episode 4", 700]]);
    } finally {
      couch.close();
    }
  });

void test("an episode that never gets past its first moment leaves its series where it was", async () => {
  const couch = seriesCouch(following);
  try {
    await couch.play(episode(4), 700, "stop");
    void couch.session.command({
      type: "enqueue",
      entry: episode(5),
      playNow: true,
    });
    await nextTurn();
    const report = {
      ...couch.session.state.player,
      duration: 1500,
      seekable: true,
      position: 0,
    };
    couch.session.observe({ ...report, status: "playing" });
    assert.deepEqual(await couch.held(), [["Episode 4", 700]]);
    void couch.session.command({ type: "stop" });
    assert.deepEqual(await couch.held(), [["Episode 4", 700]]);
    const all = await readHistory(await couch.ask("history"));
    assert.deepEqual(
      all.map(({ title }: { title: string }) => title),
      ["Episode 4"]
    );
  } finally {
    couch.close();
  }
});

void test("the next episode leaves Continue at Remove, and Undo brings it back", async () => {
  const couch = seriesCouch(following);
  try {
    await couch.play(episode(1), 1400, "ended");
    const next = encodeURIComponent(present(playbackMediaId(episode(2))));
    const response = await couch.ask(next);
    const { item } = await bodyOf<{ item: HistoryItem }>(response);
    assert.equal(item.title, "Episode 2");
    const undo = couch.remove(episode(2));
    assert.deepEqual(await couch.held(), []);
    undo();
    assert.deepEqual(await couch.held(), [["Episode 2", 0]]);
  } finally {
    couch.close();
  }
});

void test("the next song of an album doesn't stand in Continue", async () => {
  const album = {
    title: "Album",
    url: "https://artist.bandcamp.com/album/album",
    index: 0,
  };
  const song = (name: string): QueueEntry => ({
    id: name,
    title: name,
    source: `web:https://artist.bandcamp.com/track/${name}`,
    collection: album,
  });
  const couch = seriesCouch(() => [song("two")]);
  try {
    await couch.play(song("one"), 1400, "ended");
    assert.deepEqual(await couch.held(), []);
  } finally {
    couch.close();
  }
});

void test("a series that was stopped for something queued stays where it was left, whatever ends meanwhile", async () => {
  const couch = seriesCouch(following);
  const other: QueueEntry = {
    id: "other",
    title: "Another series",
    source: "web:https://www.animeunity.so/anime/7-another/70",
    collection: {
      title: "Another",
      url: "https://www.animeunity.so/anime/7-another",
      index: 3,
    },
  };
  try {
    const { session } = couch;
    void session.command({ type: "enqueue", entry: episode(1), playNow: true });
    await nextTurn();
    session.observe({
      ...session.state.player,
      status: "playing",
      position: 700,
      duration: 1500,
      seekable: true,
    });
    void session.command({ type: "enqueue", entry: other, playNow: false });
    void session.command({
      type: "next",
      playbackId: present(session.state.player.playbackId),
    });
    await nextTurn();
    const report = { ...session.state.player, duration: 1500, seekable: true };
    session.observe({ ...report, status: "playing", position: 1400 });
    session.observe({ ...report, status: "ended", position: 1500 });
    assert.deepEqual(await couch.held(), [["Episode 1", 700]]);
  } finally {
    couch.close();
  }
});

void test("a series that was finished, or taken out further on, leaves no earlier episode behind", async () => {
  const couch = seriesCouch(following);
  try {
    await couch.play(episode(1), 1400, "ended");
    await couch.play(episode(5), 1400, "ended");
    assert.deepEqual(await couch.held(), []);
    await couch.play({ ...episode(1), id: "again" }, 1400, "ended");
    await couch.play(episode(4), 700, "stop");
    const undo = couch.remove(episode(4));
    assert.deepEqual(await couch.held(), []);
    undo();
    assert.deepEqual(await couch.held(), [["Episode 4", 700]]);
  } finally {
    couch.close();
  }
});

for (const [kind, titles, next] of [
  ["daily", ["30/12/2026", "29/12/2026", "28/12/2026"], ["30/12/2026"]],
  ["daily soap", ["S11E74", "S11E73", "S11E72"], ["S11E74"]],
  ["series", ["S1E1", "S1E2", "S1E3"], ["S1E3"]],
  [
    "long series",
    ["S2E1", "S2E2", "S2E3", "S1E1", "S1E2"],
    ["S2E3", "S1E1", "S1E2"],
  ],
] as const)
  void test(`after an episode of a RaiPlay ${kind} comes the one that aired after it`, async () => {
    const address = "https://www.raiplay.it/programmi/show/ContentSet-1.json";
    const items = titles.map((title, index) => ({
      id: title,
      provider: "raiplay" as const,
      kind: "media" as const,
      title: `Show - Puntata del ${title}`,
      url: `https://www.raiplay.it/video/2026/12/show-${index}.html`,
    }));
    const resolve = createContinuationResolver(() =>
      Promise.resolve({
        title: "Show",
        items,
      })
    );
    const list = await resolve(
      {
        id: "playing",
        title: present(items[1]).title,
        source: `web:${present(items[1]).url}`,
        collection: { title: "Show", url: address, index: 1 },
      },
      new AbortController().signal
    );
    assert.deepEqual(
      list?.entries.map((entry) => entry.title),
      next.map((title) => `Show - Puntata del ${title}`)
    );
    const place = list?.entries[0]?.collection?.index;
    assert.equal(items[place ?? -1]?.title, list?.entries[0]?.title);
  });
