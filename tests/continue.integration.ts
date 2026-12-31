import assert from "node:assert/strict";
import { test } from "node:test";
import { nextEpisode } from "../src/server/continuation";
import { createContinue } from "../src/server/continue";
import { playbackMediaId } from "../src/server/progress";
import { ProviderError } from "../src/server/providers/http";
import { openStore } from "../src/server/store";
import type { QueueEntry } from "../src/shared/protocol";
import type { ProviderItem } from "../src/shared/providers";

const site = "https://streamingcommunityz.rip";
const episode = (title: number, number: number, origin = site): QueueEntry => ({
  id: `${title}-${number}`,
  title: `S01E0${number}`,
  source: `web:${origin}/it/watch/${title}?e=${title}0${number}`,
});
const film = (name: string): QueueEntry => ({
  id: name,
  title: name,
  source: `web:https://www.raiplay.it/video/2026/09/${name}.html`,
});

/** A Couch's Continue, whose sites say with `next` what follows an episode. */
function house(next?: (finished: QueueEntry) => QueueEntry | undefined) {
  const store = openStore(":memory:");
  const asked: string[] = [];
  let time = 0;
  /** Continue as Core has it from its start. */
  const start = () => {
    const continuing = createContinue({
      store,
      nextEpisode:
        next &&
        (async (finished) => {
          asked.push(finished.id);
          return next(finished);
        }),
    });
    return async () => (await continuing.unfinished(40)).map(({ title }) => title);
  };
  return {
    asked,
    start,
    store,
    play(entry: QueueEntry, position: number, watched = false, next?: QueueEntry) {
      const mediaId = playbackMediaId(entry) ?? "";
      const progress = { position, duration: 3000, watched, lastPlayedAt: ++time };
      store.saveProgress("household", { mediaId, title: entry.title, ...progress }, entry, next);
    },
    takeOut: (entry: QueueEntry) => store.clearResume(playbackMediaId(entry) ?? ""),
    close: () => store.close(),
  };
}

test("a series has one place in Continue, where it was left last", async () => {
  const { start, play, takeOut, close } = house();
  const held = start();
  try {
    play(film("Film"), 700);
    play(episode(1, 2), 700);
    // The site moved since.
    play(episode(1, 4, "https://streamingcommunity.example"), 700);
    play(episode(2, 1), 700);
    assert.deepEqual(await held(), ["S01E01", "S01E04", "Film"]);
    // Who only looks into another one is still at the fourth.
    play(episode(1, 5), 20);
    assert.deepEqual(await held(), ["S01E01", "S01E04", "Film"]);
    takeOut(episode(2, 1));
    // The last one was seen: what was left of others before doesn't come up.
    play(episode(1, 6), 0, true);
    assert.deepEqual(await held(), ["Film"]);
  } finally {
    close();
  }
});

test("films from one RaiPlay collection each have their place, episodes of one programme share one", async () => {
  const { start, play, close } = house();
  const of = (name: string, url: string): QueueEntry => ({
    ...film(name),
    collection: { title: "Any", url: `https://www.raiplay.it${url}` },
  });
  try {
    play(of("One", "/collezioni/films"), 700);
    play(of("Two", "/collezioni/films"), 700);
    play(of("Monday", "/programmi/daily/ContentSet-1.json"), 700);
    play(of("Tuesday", "/programmi/daily"), 700);
    assert.deepEqual(await start()(), ["Tuesday", "Two", "One"]);
  } finally {
    close();
  }
});

test("an older episode doesn't come up when the one in Continue is taken out", async () => {
  const { start, play, takeOut, close } = house();
  const held = start();
  try {
    play(episode(1, 2), 700);
    play(episode(1, 4), 700);
    takeOut(episode(1, 4));
    assert.deepEqual(await held(), []);
  } finally {
    close();
  }
});

test("what one series left behind takes no place from the others", async () => {
  const { start, play, close } = house();
  try {
    play(film("Film"), 700);
    for (let number = 1; number <= 90; number++) play(episode(1, number), 700);
    assert.deepEqual(await start()(), ["S01E090", "Film"]);
  } finally {
    close();
  }
});

test("a series stands once though two of its episodes wait", async () => {
  const { start, play, store, close } = house();
  try {
    play(episode(1, 1), 0, true, episode(1, 2));
    play(episode(1, 4), 0, true, episode(1, 5));
    // Somebody took the fourth out of Played, which said that the second's turn was over.
    store.takeSharedProgress(playbackMediaId(episode(1, 4)) ?? "");
    assert.deepEqual(await start()(), ["S01E05"]);
  } finally {
    close();
  }
});

/** Asks until Core has filled Continue in the background. */
async function filled(held: () => Promise<string[]>) {
  await held();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return held();
}

test("the next episode of what was finished before stands in Continue, and sites are asked once", async () => {
  const { asked, start, play, takeOut, close } = house((finished) =>
    finished.id === "2-3" ? undefined : episode(Number(finished.id[0]), 9),
  );
  try {
    play(episode(1, 2), 0, true);
    play(episode(1, 3), 0, true);
    // This one had its last, and in this one somebody is in the middle.
    play(episode(2, 3), 0, true);
    play(episode(3, 1), 0, true);
    play(episode(3, 2), 700);
    play(film("Film"), 0, true);
    assert.deepEqual(await filled(start()), ["S01E02", "S01E09"]);
    assert.deepEqual(asked, ["2-3", "1-3"]);
    takeOut(episode(1, 9));
    assert.deepEqual(await filled(start()), ["S01E02"]);
    assert.equal(asked.length, 2);
  } finally {
    close();
  }
});

test("the fill asks for as many series as Continue shows, the latest ones", async () => {
  const { asked, start, play, close } = house(() => undefined);
  try {
    for (let series = 1; series <= 20; series++) play(episode(series, 1), 0, true);
    await filled(start());
    assert.deepEqual(
      asked,
      Array.from({ length: 13 }, (_, index) => `${20 - index}-1`),
    );
  } finally {
    close();
  }
});

test("an episode finished once more has the one after it waiting again", async () => {
  const { store, play, takeOut, close } = house();
  const continuing = createContinue({ store, nextEpisode: async () => episode(1, 2) });
  const held = async () => (await continuing.unfinished(40)).map(({ title }) => title);
  try {
    for (const at of [1, 2]) {
      play(episode(1, 1), 0, true);
      await continuing.follow(episode(1, 1), at);
      assert.deepEqual(await held(), ["S01E02"]);
    }
    takeOut(episode(1, 2));
    play(episode(1, 1), 0, true);
    await continuing.follow(episode(1, 1), 3);
    assert.deepEqual(await held(), ["S01E02"]);
  } finally {
    close();
  }
});

test("a long Played is read a little at a time, and what is known not again", async () => {
  const { store, play, close } = house();
  let reads = 0,
    most = 0;
  const count =
    <A extends unknown[], R>(read: (...given: A) => R) =>
    (...given: A) => {
      most = Math.max(most, ++reads);
      return read(...given);
    };
  const filled = Promise.withResolvers<void>();
  const continuing = createContinue({
    store: {
      ...store,
      historySource: count(store.historySource),
      sharedProgress: count(store.sharedProgress),
      saveContinueFilled: () => filled.resolve(),
    },
    nextEpisode: async () => undefined,
  });
  let isOver = false;
  const breathe = () => {
    reads = 0;
    if (!isOver) setImmediate(breathe);
  };
  try {
    for (let series = 1; series <= 500; series++) {
      play(episode(series, 1), 0, true, episode(series, 2));
      play(episode(series, 3), 700);
      play(film(`film-${series}`), 0, true);
    }
    breathe();
    await continuing.unfinished(40);
    await filled.promise;
    // A pause can fall between two parts that each read a hundred.
    assert.ok(most <= 200, `${most} at once`);
    isOver = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
    reads = most = 0;
    await continuing.unfinished(40);
    assert.equal(most, 0);
  } finally {
    isOver = true;
    close();
  }
});

test("a site that doesn't answer is asked again after Core's next start", async () => {
  let isUp = false;
  const { asked, start, play, takeOut, close } = house((finished) => {
    if (finished.id === "1-1") return episode(1, 2);
    if (finished.id === "3-1") throw new ProviderError("Gone.", 404);
    if (!isUp) throw new ProviderError("Not now.");
    return episode(2, 5);
  });
  try {
    for (const series of [1, 2, 3]) play(episode(series, 1), 0, true);
    const held = start();
    assert.deepEqual(await filled(held), ["S01E02"]);
    assert.deepEqual(await filled(held), ["S01E02"]);
    assert.equal(asked.length, 3);
    // Taken out meanwhile, it stays out.
    takeOut(episode(1, 2));
    isUp = true;
    assert.deepEqual(await filled(start()), ["S01E05"]);
    const { length } = asked;
    await filled(start());
    assert.equal(asked.length, length);
  } finally {
    close();
  }
});

test("StreamingCommunity is asked for an episode's season, and for the next one only after its last", async () => {
  const series = `${site}/it/titles/7-show`;
  const asked: string[] = [];
  const row = (season: number, number: number): ProviderItem => ({
    id: `${season}-${number}`,
    provider: "streamingcommunity",
    kind: "media",
    title: `S0${season}E0${number} · Name`,
    subtitle: "Show",
    url: `${site}/it/watch/7?e=${season}0${number}`,
  });
  const after = async (season: number, number: number) => {
    asked.length = 0;
    const { title, url } = row(season, number);
    const collection = { title: `Season ${season}`, url: `${series}/season-${season}` };
    const finished = { id: "finished", title, source: `web:${url}`, collection };
    const next = await nextEpisode(finished, AbortSignal.timeout(1000), async (_, page) => {
      asked.push(page.slice(series.length));
      const of = Number(page.at(-1));
      // Past its last season the site shows the first.
      const shown = of > 2 ? 1 : of;
      return { title: `Season ${shown}`, items: [row(shown, 1), row(shown, 2)] };
    });
    return next?.title;
  };
  assert.equal(await after(1, 1), "S01E02 · Name");
  assert.deepEqual(asked, ["/season-1"]);
  assert.equal(await after(1, 2), "S02E01 · Name");
  assert.deepEqual(asked, ["/season-1", "/season-2"]);
  assert.equal(await after(2, 2), undefined);
});
