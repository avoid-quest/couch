import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";

import { createSession, type MediaSource } from "../src/server/session";
import { openStore } from "../src/server/store";
import type { PlaybackCommand } from "../src/shared/protocol";
import { present } from "./values.fixture";

const chapters = [
  { startSec: 0, title: "Intro" },
  { startSec: 90, endSec: 180, title: "The song" },
];

function fixture(t: TestContext, resolve: () => MediaSource["chapters"]) {
  const store = openStore(":memory:");
  const commands: PlaybackCommand[] = [];
  const session = createSession(
    { ...store, ...store.playback("chapters") },
    (command) => {
      commands.push(command);
    },
    () => {},
    {
      resolveSource: (entry) =>
        Promise.try(() => ({
          source: `https://media.example/${entry.id}-${entry.quality}.m3u8`,
          chapters: resolve(),
        })),
    }
  );
  t.after(() => {
    session.close();
    store.close();
  });
  return {
    session,
    commands,
    play: async (id: string, duration?: number) => {
      void session.command({
        type: "enqueue",
        entry: {
          id,
          title: id,
          duration,
          source: `web:https://www.youtube.com/watch?v=${id}`,
        },
        playNow: true,
      });
      await setImmediate();
    },
    report: () => {
      const { chapters: _chapters, ...player } = session.state.player;
      session.observe({
        ...player,
        status: "playing",
        duration: 300,
        seekable: true,
        tracks: [
          {
            id: "v0",
            index: 0,
            kind: "video",
            label: "Video",
            language: "",
            selected: true,
          },
        ],
      });
    },
  };
}

void test("an item keeps its chapters through reports and another quality", async (t) => {
  let resolved: MediaSource["chapters"] = chapters;
  const f = fixture(t, () => resolved);
  await f.play("abcdefghijk");
  resolved = undefined;
  assert.deepEqual(f.session.state.player.chapters, chapters);
  f.report();
  assert.deepEqual(f.session.state.player.chapters, chapters);

  const { playbackId } = f.session.state.player;
  await f.session.command({
    type: "videoQuality",
    playbackId: present(playbackId),
    quality: "720p",
  });
  assert.notEqual(f.session.state.player.playbackId, playbackId);
  assert.deepEqual(f.session.state.player.chapters, chapters);
  f.report();
  assert.deepEqual(f.session.state.player.chapters, chapters);
  assert.ok(f.commands.every((command) => !("chapters" in command)));

  void f.session.command({ type: "stop" });
  assert.deepEqual(f.session.state.player.chapters, []);
});

void test("an item starts before its chapters are there, and only it gets them", async (t) => {
  const answers: ((found: typeof chapters) => void)[] = [];
  const f = fixture(t, () => () => {
    const { promise, resolve } = Promise.withResolvers<typeof chapters>();
    answers.push(resolve);
    return promise;
  });
  await f.play("abcdefghijk");
  assert.equal(f.commands.at(-1)?.type, "load");
  f.report();
  assert.deepEqual(f.session.state.player.chapters, []);

  await f.play("bcdefghijkl");
  f.report();
  present(answers[0])(chapters);
  await setImmediate();
  assert.deepEqual(f.session.state.player.chapters, []);
  present(answers[1])(chapters);
  await setImmediate();
  assert.deepEqual(f.session.state.player.chapters, chapters);
});

void test("a chapter past the item's end is left out", async (t) => {
  const f = fixture(t, () => chapters);
  await f.play("abcdefghijk", 90);
  assert.deepEqual(f.session.state.player.chapters, [chapters[0]]);
});

void test("an item whose chapters can't be read plays on", async (t) => {
  const f = fixture(
    t,
    () => () => Promise.reject(new Error("YouTube did not answer"))
  );
  await f.play("abcdefghijk");
  f.report();
  assert.equal(f.session.state.player.status, "playing");
  assert.deepEqual(f.session.state.player.chapters, []);
});
