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
    play(entry: QueueEntry, position: number, watched = false) {
      const mediaId = playbackMediaId(entry) ?? "";
      const progress = { position, duration: 3000, watched, lastPlayedAt: ++time };
      store.saveProgress("household", { mediaId, title: entry.title, ...progress }, entry);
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
